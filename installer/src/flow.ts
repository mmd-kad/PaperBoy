// The installer's work: put a complete Paperboy bot into the visitor's OWN Cloudflare
// account with their own tokens, then connect it to Telegram. Stateless: nothing is
// stored, nothing is logged; the tokens live only in this request and are sent only to
// api.telegram.org and api.cloudflare.com.
//
//   1. check the bot token (getMe) and the Cloudflare token (tokens/verify)
//   2. pick the account (several → the page shows a picker)
//   3. the account's workers.dev subdomain (none yet → ask the user to open Workers once)
//   4. is the Worker name free? An existing Paperboy can be repaired/updated; anything
//      else with that name is refused
//   5. storage: the existing PAPER_KV binding, else the namespace "paperboy-<name>",
//      else a new one
//   6. update/version.json + update/worker.js from the pinned upstream, sha256-checked
//   7. one upload with the code, the KV binding, the secrets and plain settings
//   8. enable <name>.<subdomain>.workers.dev, set the every-minute cron
//   9. Telegram: setWebhook (derived secret, same as the bot computes it; retried while
//      the new address propagates) and setMyCommands
//  10. a few KV keys so the bot's own /setup sees the webhook as done
//
// Every step is safe to repeat. Worst case ≈ 20 subrequests (limit 50).

import { cf, CfResponse, downloadWorker, hasPaperKv } from "../../src/services/cf_update";
import { buildInstallMetadata, INSTALL_CRON, SCHEDULE_MARKER_KEY } from "../../src/services/cf_install";
import { fetchLatestVersion, UpdateEnv } from "../../src/services/update";
import { callTelegram } from "../../src/services/telegram_api";
import { deriveWebhookSecret } from "../../src/utils/helpers";
import { ALLOWED_UPDATES, BOT_COMMANDS, WEBHOOK_MARKER_KEY, webhookMarker } from "../../src/bot_wiring";
import { ORIGIN_KEY, CLAIM_KEY, CLAIM_TTL_SECONDS, randomClaimCode } from "../../src/services/settings";

const ACCOUNT_RE = /^[0-9a-f]{32}$/;
const KV_ID_RE = /^[0-9a-f]{32}$/;
/** A workers.dev label: lowercase letters, digits and dashes, not starting/ending with a dash. */
export const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const DEFAULT_NAME = "paperboy";

export interface InstallerInput {
  botToken: string;
  cfToken: string;
  ownerId: string;
  name: string;
  accountId?: string;
  repair: boolean;
}

export type InstallerFail =
  | "bad_input_bot"
  | "bad_input_cf"
  | "bad_input_owner"
  | "bad_input_name"
  | "bad_bot_token"
  | "bad_cf_token"
  | "no_accounts"
  | "bad_account"
  | "no_subdomain"
  | "name_taken"
  | "no_scripts_access"
  | "no_kv_access"
  | "upstream"
  | "hash_mismatch"
  | "upload_failed"
  | "rate_limited"
  | "cf_error";

export type InstallerResult =
  | {
      kind: "done";
      botUsername: string;
      workerUrl: string;
      version: string;
      repaired: boolean;
      warnings: string[];
      /** No Telegram ID given: the one-time claim code written into the bot's storage. */
      claimCode?: string;
      /** No Telegram ID and no claim code (repair, or the KV write failed): get one at /setup. */
      claimViaSetup?: boolean;
    }
  | { kind: "pick_account"; accounts: Array<{ id: string; name: string }> }
  | { kind: "exists"; name: string; workerUrl: string }
  | { kind: "error"; code: InstallerFail; step: string; afterUpload: boolean; detail?: string };

/** Form values → trimmed input, or which field is wrong. Pure. */
export function parseInstallerForm(form: { get(name: string): unknown }): { ok: true; input: InstallerInput } | { ok: false; code: InstallerFail } {
  const val = (k: string) => String(form.get(k) ?? "").trim();
  const botToken = val("bot_token");
  const cfToken = val("cf_token");
  const ownerId = val("owner_id");
  const name = (val("name") || DEFAULT_NAME).toLowerCase();
  const accountId = val("account_id");
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(botToken)) return { ok: false, code: "bad_input_bot" };
  // Optional: empty → the bot gets a one-time claim link instead of an OWNER_ID lock.
  if (ownerId && !/^\d{3,15}$/.test(ownerId)) return { ok: false, code: "bad_input_owner" };
  if (!/^[A-Za-z0-9_-]{30,120}$/.test(cfToken)) return { ok: false, code: "bad_input_cf" };
  if (!NAME_RE.test(name)) return { ok: false, code: "bad_input_name" };
  if (accountId && !ACCOUNT_RE.test(accountId)) return { ok: false, code: "bad_account" };
  return { ok: true, input: { botToken, cfToken, ownerId, name, accountId: accountId || undefined, repair: val("repair") === "1" } };
}

function cfFail(r: CfResponse, step: string, forbidden: InstallerFail, afterUpload = false): InstallerResult {
  if (r.status === 401) return { kind: "error", code: "bad_cf_token", step, afterUpload };
  if (r.status === 403) return { kind: "error", code: forbidden, step, afterUpload };
  if (r.status === 429) return { kind: "error", code: "rate_limited", step, afterUpload };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : undefined;
  return { kind: "error", code: "cf_error", step, afterUpload, detail: msg };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export interface InstallerOptions {
  /** Upstream repo/branch (defaults: mmd-kad/Paper-Boy, main). */
  upstream?: { UPSTREAM_REPO?: string; UPSTREAM_BRANCH?: string };
  /** Waits between webhook attempts; tests pass 0. */
  retryDelayMs?: number;
}

export async function runInstaller(input: InstallerInput, opts: InstallerOptions = {}): Promise<InstallerResult> {
  // Only the upstream repo/branch is read from this; the installer has no storage.
  const env = (opts.upstream ?? {}) as UpdateEnv;
  const delay = opts.retryDelayMs ?? 2000;
  const t = input.cfToken;

  // 1. Tokens.
  const me = await callTelegram(input.botToken, "getMe");
  if (!me?.ok || !me.result?.username) return { kind: "error", code: "bad_bot_token", step: "Checking the bot token", afterUpload: false };
  const botUsername: string = me.result.username;
  const verify = await cf(t, "GET", "/user/tokens/verify");
  if (verify.status !== 200 || verify.data?.result?.status !== "active") {
    if (verify.status === 429) return { kind: "error", code: "rate_limited", step: "Checking the Cloudflare token", afterUpload: false };
    return { kind: "error", code: "bad_cf_token", step: "Checking the Cloudflare token", afterUpload: false };
  }

  // 2. Account.
  const accounts = await cf(t, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return cfFail(accounts, "Finding your Cloudflare account", "no_accounts");
  const list = (accounts.data.result as any[])
    .filter(a => typeof a?.id === "string" && ACCOUNT_RE.test(a.id))
    .map(a => ({ id: a.id as string, name: String(a.name || a.id).slice(0, 80) }));
  if (list.length === 0) return { kind: "error", code: "no_accounts", step: "Finding your Cloudflare account", afterUpload: false };
  let accountId: string;
  if (input.accountId) {
    if (!list.some(a => a.id === input.accountId)) return { kind: "error", code: "bad_account", step: "Finding your Cloudflare account", afterUpload: false };
    accountId = input.accountId;
  } else if (list.length === 1) accountId = list[0].id;
  else return { kind: "pick_account", accounts: list.slice(0, 20) };
  const acct = `/accounts/${accountId}`;

  // 3. workers.dev subdomain of the account.
  const sub = await cf(t, "GET", `${acct}/workers/subdomain`);
  if (sub.status === 401 || sub.status === 403 || sub.status === 429) return cfFail(sub, "Reading your workers.dev address", "no_scripts_access");
  const subdomain = sub.status === 200 ? String(sub.data?.result?.subdomain || "") : "";
  if (!/^[a-z0-9-]{1,63}$/.test(subdomain)) return { kind: "error", code: "no_subdomain", step: "Reading your workers.dev address", afterUpload: false };
  const origin = `https://${input.name}.${subdomain}.workers.dev`;

  // 4. Is the name free?
  const base = `${acct}/workers/scripts/${input.name}`;
  const existing = await cf(t, "GET", `${base}/settings`);
  let existingBindings: any[] = [];
  let repaired = false;
  if (existing.status === 200) {
    const settings = existing.data?.result ?? {};
    if (!hasPaperKv(settings)) return { kind: "error", code: "name_taken", step: "Checking the Worker name", afterUpload: false };
    if (!input.repair) return { kind: "exists", name: input.name, workerUrl: origin };
    existingBindings = Array.isArray(settings.bindings) ? settings.bindings : [];
    repaired = true;
  } else if (existing.status !== 404) {
    // Cloudflare answers a missing script with 404 (error 10007); anything else is a real problem.
    return cfFail(existing, "Checking the Worker name", "no_scripts_access");
  }

  // 5. Storage.
  let namespaceId = "";
  const bound = existingBindings.find(b => b?.name === "PAPER_KV" && b?.type === "kv_namespace" && KV_ID_RE.test(String(b?.namespace_id || "")));
  if (bound) namespaceId = bound.namespace_id;
  if (!namespaceId) {
    const title = `paperboy-${input.name}`;
    const nsList = await cf(t, "GET", `${acct}/storage/kv/namespaces?per_page=100`);
    if (nsList.status !== 200 || !Array.isArray(nsList.data?.result)) return cfFail(nsList, "Creating storage", "no_kv_access");
    const found = (nsList.data.result as any[]).find(n => n?.title === title && KV_ID_RE.test(String(n?.id || "")));
    if (found) namespaceId = found.id;
    else {
      const created = await cf(t, "POST", `${acct}/storage/kv/namespaces`, JSON.stringify({ title }), "application/json");
      if (created.status !== 200 || !KV_ID_RE.test(String(created.data?.result?.id || ""))) return cfFail(created, "Creating storage", "no_kv_access");
      namespaceId = created.data.result.id;
    }
  }

  // 6. The code, pinned by version.json's sha256.
  const info = await fetchLatestVersion(env);
  if (!info) return { kind: "error", code: "upstream", step: "Downloading Paperboy", afterUpload: false };
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return { kind: "error", code: dl.code, step: "Downloading Paperboy", afterUpload: false, detail: dl.detail };

  // 7. One upload: code + storage + secrets.
  const meta = buildInstallMetadata({
    input: { botToken: input.botToken, cfToken: input.cfToken, ownerId: input.ownerId || undefined },
    accountId,
    scriptName: input.name,
    namespaceId,
    mainModule: info.main_module || "worker.js",
    compatibilityDate: info.compatibility_date || "2024-11-01",
    compatibilityFlags: info.compatibility_flags ?? [],
    version: info.version,
    existingBindings,
  });
  meta.annotations = { "workers/message": `Paperboy ${info.version} (${repaired ? "repaired" : "installed"} by the installer)` };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule = String(meta.main_module);
  form.append(mainModule, new File([dl.bytes], mainModule, { type: "application/javascript+module" }));
  const put = await cf(t, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const r = cfFail(put, "Installing Paperboy", "no_scripts_access");
    return r.kind === "error" && r.code === "cf_error" ? { ...r, code: "upload_failed" } : r;
  }

  // 8. Public address + schedule.
  const warnings: string[] = [];
  const en = await cf(t, "POST", `${base}/subdomain`, JSON.stringify({ enabled: true }), "application/json");
  if (en.status !== 200) return cfFail(en, "Turning on the workers.dev address", "no_scripts_access", true);
  const sched = await cf(t, "PUT", `${base}/schedules`, JSON.stringify([{ cron: INSTALL_CRON }]), "application/json");
  if (sched.status !== 200) warnings.push("schedule");

  // 9. Telegram. The new address can take a few seconds to resolve; Telegram may
  // refuse the webhook until it does, so try a few times.
  const webhookUrl = `${origin}/webhook`;
  const secret = await deriveWebhookSecret(input.botToken);
  let hooked = false;
  let lastDescription = "";
  for (let attempt = 0; attempt < 4 && !hooked; attempt++) {
    if (attempt > 0 && delay > 0) await sleep(delay * attempt);
    const set = await callTelegram(input.botToken, "setWebhook", { url: webhookUrl, secret_token: secret, allowed_updates: ALLOWED_UPDATES });
    hooked = !!set?.ok;
    if (!hooked) lastDescription = String(set?.description || "").slice(0, 160);
  }
  if (!hooked) return { kind: "error", code: "cf_error", step: "Connecting the bot to Telegram", afterUpload: true, detail: lastDescription ? `Telegram said: ${lastDescription}` : undefined };
  const cmds = await callTelegram(input.botToken, "setMyCommands", { commands: BOT_COMMANDS });
  if (!cmds?.ok) warnings.push("commands");

  // 10. Tell the bot's own /setup that this is done (it re-checks anyway). Without a
  // Telegram ID, also mint the one-time claim code here (same record the bot's /setup
  // would create), so the success page can show the claim link straight away. Not on a
  // repair: that bot may already have an owner, and its own /setup knows.
  const kv: Array<{ key: string; value: string; expiration_ttl?: number }> = [
    { key: ORIGIN_KEY, value: origin },
    { key: WEBHOOK_MARKER_KEY, value: await webhookMarker(webhookUrl, secret) },
  ];
  if (sched.status === 200) kv.push({ key: SCHEDULE_MARKER_KEY, value: INSTALL_CRON });
  let claimCode: string | undefined;
  if (!input.ownerId && !repaired) {
    claimCode = randomClaimCode();
    kv.push({
      key: CLAIM_KEY,
      value: JSON.stringify({ code: claimCode, expiresAt: Date.now() + CLAIM_TTL_SECONDS * 1000 }),
      expiration_ttl: CLAIM_TTL_SECONDS,
    });
  }
  const bulk = await cf(t, "PUT", `${acct}/storage/kv/namespaces/${namespaceId}/bulk`, JSON.stringify(kv), "application/json");
  if (bulk.status !== 200) {
    warnings.push("markers");
    claimCode = undefined;
  }
  const claimViaSetup = !input.ownerId && !claimCode;

  return { kind: "done", botUsername, workerUrl: origin, version: info.version, repaired, warnings, claimCode, claimViaSetup };
}
