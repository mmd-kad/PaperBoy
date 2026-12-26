// "No Git account" install: the owner pasted update/worker.js into a Hello-World Worker,
// opened its address, and submitted the setup form with two tokens. This module does the
// rest through the Cloudflare API with the owner's token:
//
//   1. verify the bot token (Telegram getMe) and the Cloudflare token (/user/tokens/verify)
//   2. find this Worker: its name is the first label of <name>.<subdomain>.workers.dev,
//      confirmed with GET /accounts/{id}/workers/scripts/{name}/settings
//   3. storage: reuse a PAPER_KV binding the Worker already has, else the namespace titled
//      "paperboy-<name>", else create it
//   4. download update/worker.js (sha256-checked against version.json) and upload it over
//      this Worker with the KV binding, the secrets (bot token, Cloudflare token, optional
//      OWNER_ID) and the right compatibility settings — one PUT, so it is all-or-nothing
//   5. set the cron trigger (every minute)
//
// Every step is safe to repeat: a retry after a half-way failure reuses the namespace and
// overwrites the upload. ≤ 18 subrequests (see installSubrequestBudget in the tests).
// Tokens are only ever sent to api.telegram.org / api.cloudflare.com; never logged or echoed.

import { cf, CfResponse, downloadWorker, hasPaperKv, looksLikeCloudflareToken, scriptNameFromOrigin } from "./cf_update";
import { fetchLatestVersion, UpdateEnv } from "./update";
import { callTelegram } from "./telegram_api";

// Every minute: scans run as small steps on the cron (see scan_job.ts); a tick with
// nothing to do is one KV read. Delivery times are decided in code (settings.ts).
export const INSTALL_CRON = "* * * * *";
/** Schedules written by earlier versions; replaced by INSTALL_CRON. */
export const OLD_INSTALL_CRONS = ["0,30 * * * *", "0 * * * *"];
const ACCOUNT_RE = /^[0-9a-f]{32}$/;
const KV_ID_RE = /^[0-9a-f]{32}$/;
/** Bindings the installer sets itself; anything else the Worker already has is inherited. */
const MANAGED = new Set(["AI", "PAPER_KV", "TELEGRAM_BOT_TOKEN", "CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_SCRIPT_NAME", "OWNER_ID", "LOG_LEVEL", "TELEGRAM_WEBHOOK_SECRET"]);

export interface InstallInput {
  botToken: string;
  cfToken: string;
  ownerId?: string;
}

export type InstallFail =
  | "bad_input_bot"
  | "bad_input_cf"
  | "bad_input_owner"
  | "bad_bot_token"
  | "bad_cf_token"
  | "not_workers_dev"
  | "no_accounts"
  | "no_scripts_access"
  | "worker_not_found"
  | "no_kv_access"
  | "kv_error"
  | "upstream"
  | "hash_mismatch"
  | "upload_failed"
  | "rate_limited"
  | "cf_error";

export type InstallResult =
  | { ok: true; botUsername: string; scriptName: string; accountId: string; namespaceId: string; scheduleSet: boolean; version: string }
  | { ok: false; code: InstallFail; step: string; detail?: string };

/** Form values → trimmed input, or which field is wrong. Pure. */
export function parseInstallForm(form: { get(name: string): unknown }): { ok: true; input: InstallInput } | { ok: false; code: InstallFail } {
  const botToken = String(form.get("bot_token") ?? "").trim();
  const cfToken = String(form.get("cf_token") ?? "").trim();
  const ownerRaw = String(form.get("owner_id") ?? "").trim();
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(botToken)) return { ok: false, code: "bad_input_bot" };
  if (!looksLikeCloudflareToken(cfToken)) return { ok: false, code: "bad_input_cf" };
  if (ownerRaw && !/^\d{3,15}$/.test(ownerRaw)) return { ok: false, code: "bad_input_owner" };
  return { ok: true, input: { botToken, cfToken, ownerId: ownerRaw || undefined } };
}

function cfFail(r: CfResponse, step: string, forbidden: InstallFail): { ok: false; code: InstallFail; step: string; detail?: string } {
  if (r.status === 401) return { ok: false, code: "bad_cf_token", step };
  if (r.status === 403) return { ok: false, code: forbidden, step };
  if (r.status === 429) return { ok: false, code: "rate_limited", step };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : undefined;
  return { ok: false, code: "cf_error", step, detail: msg };
}

/** The upload metadata for the install. Pure, for tests. */
export function buildInstallMetadata(opts: {
  input: InstallInput;
  accountId: string;
  scriptName: string;
  namespaceId: string;
  mainModule: string;
  compatibilityDate: string;
  compatibilityFlags: string[];
  version: string;
  existingBindings: any[];
}): Record<string, unknown> {
  const bindings: any[] = [
    // Workers AI for the optional AI rescue layer; no key, free tier. If the
    // binding is ever absent the bot simply runs keyword + TF-IDF only.
    { type: "ai", name: "AI" },
    { type: "kv_namespace", name: "PAPER_KV", namespace_id: opts.namespaceId },
    { type: "secret_text", name: "TELEGRAM_BOT_TOKEN", text: opts.input.botToken },
    { type: "secret_text", name: "CF_API_TOKEN", text: opts.input.cfToken },
    { type: "plain_text", name: "CF_ACCOUNT_ID", text: opts.accountId },
    { type: "plain_text", name: "CF_SCRIPT_NAME", text: opts.scriptName },
    { type: "plain_text", name: "LOG_LEVEL", text: "info" },
  ];
  if (opts.input.ownerId) bindings.push({ type: "secret_text", name: "OWNER_ID", text: opts.input.ownerId });
  // No ID typed this time (it's optional): keep a lock the bot already has.
  else if ((opts.existingBindings || []).some(b => b?.name === "OWNER_ID")) bindings.push({ type: "inherit", name: "OWNER_ID", version_id: "latest" });
  for (const b of opts.existingBindings || []) {
    if (typeof b?.name === "string" && b.name && !MANAGED.has(b.name)) bindings.push({ type: "inherit", name: b.name, version_id: "latest" });
  }
  return {
    main_module: opts.mainModule,
    bindings,
    compatibility_date: opts.compatibilityDate,
    compatibility_flags: opts.compatibilityFlags,
    observability: { enabled: true, head_sampling_rate: 1 },
    annotations: { "workers/message": `Paperboy ${opts.version} (installed from the setup page)` },
  };
}

/** Run the whole install. `origin` is the Worker's own https://<name>.<sub>.workers.dev. */
export async function runInstall(env: UpdateEnv, origin: string, input: InstallInput): Promise<InstallResult> {
  // 1. Tokens.
  const me = await callTelegram(input.botToken, "getMe");
  if (!me?.ok || !me.result?.username) return { ok: false, code: "bad_bot_token", step: "Checking the bot token" };
  const botUsername: string = me.result.username;

  const verify = await cf(input.cfToken, "GET", "/user/tokens/verify");
  if (verify.status !== 200 || verify.data?.result?.status !== "active") {
    if (verify.status === 429) return { ok: false, code: "rate_limited", step: "Checking the Cloudflare token" };
    return { ok: false, code: "bad_cf_token", step: "Checking the Cloudflare token" };
  }

  // 2. This Worker.
  const scriptName = scriptNameFromOrigin(origin);
  if (!scriptName) return { ok: false, code: "not_workers_dev", step: "Finding this Worker" };
  const accounts = await cf(input.cfToken, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return cfFail(accounts, "Finding your Cloudflare account", "no_accounts");
  const list = (accounts.data.result as any[]).filter(a => typeof a?.id === "string" && ACCOUNT_RE.test(a.id)).slice(0, 5);
  if (list.length === 0) return { ok: false, code: "no_accounts", step: "Finding your Cloudflare account" };

  let accountId = "";
  let settings: any = null;
  let sawForbidden = false;
  const matches: Array<{ id: string; settings: any }> = [];
  for (const a of list) {
    const s = await cf(input.cfToken, "GET", `/accounts/${a.id}/workers/scripts/${scriptName}/settings`);
    if (s.status === 200) matches.push({ id: a.id, settings: s.data?.result ?? {} });
    else if (s.status === 403) sawForbidden = true;
    else if (s.status === 401) return { ok: false, code: "bad_cf_token", step: "Finding this Worker" };
  }
  if (matches.length === 0) return { ok: false, code: sawForbidden ? "no_scripts_access" : "worker_not_found", step: "Finding this Worker" };
  if (matches.length === 1) {
    accountId = matches[0].id;
    settings = matches[0].settings;
  } else {
    // Same Worker name in two accounts: the workers.dev subdomain in our address decides.
    const sub = new URL(origin).hostname.split(".")[1];
    for (const m of matches) {
      const r = await cf(input.cfToken, "GET", `/accounts/${m.id}/workers/subdomain`);
      if (r.status === 200 && r.data?.result?.subdomain === sub) {
        accountId = m.id;
        settings = m.settings;
        break;
      }
    }
    if (!accountId) return { ok: false, code: "worker_not_found", step: "Finding this Worker" };
  }

  // 3. Storage.
  const existing: any[] = Array.isArray(settings?.bindings) ? settings.bindings : [];
  let namespaceId = "";
  const bound = existing.find(b => b?.name === "PAPER_KV" && b?.type === "kv_namespace" && KV_ID_RE.test(String(b?.namespace_id || "")));
  if (bound) namespaceId = bound.namespace_id;
  if (!namespaceId) {
    const title = `paperboy-${scriptName}`;
    const nsList = await cf(input.cfToken, "GET", `/accounts/${accountId}/storage/kv/namespaces?per_page=100`);
    if (nsList.status !== 200 || !Array.isArray(nsList.data?.result)) return cfFail(nsList, "Creating storage", "no_kv_access");
    const found = (nsList.data.result as any[]).find(n => n?.title === title && KV_ID_RE.test(String(n?.id || "")));
    if (found) namespaceId = found.id;
    else {
      const created = await cf(input.cfToken, "POST", `/accounts/${accountId}/storage/kv/namespaces`, JSON.stringify({ title }), "application/json");
      if (created.status !== 200 || !KV_ID_RE.test(String(created.data?.result?.id || ""))) return cfFail(created, "Creating storage", "no_kv_access");
      namespaceId = created.data.result.id;
    }
  }

  // 4. Code + bindings, in one upload.
  const info = await fetchLatestVersion(env);
  if (!info) return { ok: false, code: "upstream", step: "Downloading Paperboy" };
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return { ok: false, code: dl.code, step: "Downloading Paperboy", detail: dl.detail };
  const meta = buildInstallMetadata({
    input,
    accountId,
    scriptName,
    namespaceId,
    mainModule: info.main_module || "worker.js",
    compatibilityDate: info.compatibility_date || "2024-11-01",
    compatibilityFlags: info.compatibility_flags ?? [],
    version: info.version,
    existingBindings: existing,
  });
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule = String(meta.main_module);
  form.append(mainModule, new File([dl.bytes], mainModule, { type: "application/javascript+module" }));
  const base = `/accounts/${accountId}/workers/scripts/${scriptName}`;
  const put = await cf(input.cfToken, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const r = cfFail(put, "Installing Paperboy", "no_scripts_access");
    if (!r.ok && r.code === "cf_error") return { ...r, code: "upload_failed" };
    return r;
  }

  // 5. Cron trigger. A failure here is repaired by /setup on the new code (ensureSchedule).
  const sched = await cf(input.cfToken, "PUT", `${base}/schedules`, JSON.stringify([{ cron: INSTALL_CRON }]), "application/json");
  return { ok: true, botUsername, scriptName, accountId, namespaceId, scheduleSet: sched.status === 200, version: info.version };
}

/**
 * After install (or on any /setup visit of a Cloudflare-key bot): make sure the cron
 * trigger exists. Remembered in KV so it costs nothing after the first success.
 */
export const SCHEDULE_MARKER_KEY = "setup:schedule";
export async function ensureSchedule(
  kv: { get(k: string): Promise<string | null>; put(k: string, v: string, o?: any): Promise<void> },
  conn: { token: string; accountId: string; scriptName: string }
): Promise<"ok" | "set" | "failed"> {
  if ((await kv.get(SCHEDULE_MARKER_KEY)) === INSTALL_CRON) return "ok";
  const base = `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/schedules`;
  const now = await cf(conn.token, "GET", base);
  if (now.status !== 200) return "failed";
  const list: string[] = Array.isArray(now.data?.result?.schedules)
    ? now.data.result.schedules.map((s: any) => String(s?.cron ?? "")).filter(Boolean)
    : [];
  if (list.includes(INSTALL_CRON)) {
    await kv.put(SCHEDULE_MARKER_KEY, INSTALL_CRON);
    return "ok";
  }
  // Replace the old every-30-minutes trigger; keep any trigger the owner added.
  const keep = list.filter(c => !OLD_INSTALL_CRONS.includes(c));
  const next = [INSTALL_CRON, ...keep].slice(0, 5).map(cron => ({ cron }));
  const put = await cf(conn.token, "PUT", base, JSON.stringify(next), "application/json");
  if (put.status !== 200) return "failed";
  await kv.put(SCHEDULE_MARKER_KEY, INSTALL_CRON);
  return "set";
}

/**
 * Switch an older install to the every-minute trigger (bots updated from 1.4.0 keep
 * their old schedule, because the 1.4.0 updater restores it). Needs the Cloudflare
 * key saved at install; without it the owner changes the schedule by hand (README).
 * One KV read when already done; failures retry at most once an hour.
 */
export const SCHEDULE_RETRY_KEY = "setup:schedule_retry";
export async function ensureMinuteSchedule(
  kv: { get(k: string): Promise<string | null>; put(k: string, v: string, o?: any): Promise<void> },
  loadConn: () => Promise<{ token: string; accountId: string; scriptName: string } | null>
): Promise<"ok" | "set" | "failed" | "no_key" | "later"> {
  if ((await kv.get(SCHEDULE_MARKER_KEY)) === INSTALL_CRON) return "ok";
  if (await kv.get(SCHEDULE_RETRY_KEY)) return "later";
  const conn = await loadConn();
  if (!conn) {
    await kv.put(SCHEDULE_RETRY_KEY, "no_key", { expirationTtl: 86400 });
    return "no_key";
  }
  const r = await ensureSchedule(kv, conn).catch(() => "failed" as const);
  if (r === "failed") await kv.put(SCHEDULE_RETRY_KEY, "failed", { expirationTtl: 3600 });
  return r;
}

export { hasPaperKv };
