// Updates through the Cloudflare API ("Cloudflare key" method). Needs no GitHub.
//
// The maintainer publishes update/worker.js (the bundled single-module Worker, built
// by `npm run release:bundle`) with its sha256 in update/version.json. On "Update now"
// the bot downloads it, checks the hash, and uploads it over itself with
// PUT /accounts/{account_id}/workers/scripts/{script_name} (multipart: a `metadata`
// JSON part + the module). Every existing binding (KV, secrets, variables) is carried
// forward with {"type":"inherit","name":...,"version_id":"latest"} so nothing the
// owner set up is lost. Cron triggers are read before the upload and put back if the
// upload cleared them.
//
// The token lives in KV under CF_KEY (or the CF_API_TOKEN secret). It is never
// logged, echoed or exported.

import { VERSION } from "../version";
import { fetchLatestVersion, isNewer, sha256Hex, upstreamOf, VersionInfo, UpdateEnv, WORKER_PATH } from "./update";

export const CF_KEY = "secret:cloudflare_connection";
export const CF_CHOICES_KEY = "update:cf_choices";
const CF_API = "https://api.cloudflare.com/client/v4";
const GITHUB_RAW = "https://raw.githubusercontent.com";
const USER_AGENT = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
const ACCOUNT_RE = /^[0-9a-f]{32}$/;
const SCRIPT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export interface CfEnv extends UpdateEnv {
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_SCRIPT_NAME?: string;
}

export interface CfConnection {
  token: string;
  accountId: string;
  scriptName: string;
  source: "kv" | "env";
}

/** Only checked while the bot is waiting for a Cloudflare token. */
export function looksLikeCloudflareToken(text: string): boolean {
  return /^[A-Za-z0-9_-]{30,120}$/.test(String(text || "").trim());
}

/**
 * User-token template link (Cloudflare docs: "API token template URLs"). The page opens
 * with the permissions ticked; the user scrolls down, taps Continue to summary, then
 * Create Token.
 *  - Workers Scripts: Edit   — upload the Worker, set its bindings/secrets and crons
 *  - Account Settings: Read  — list the account, so the bot can find its own Worker
 *  - Workers KV Storage: Edit (install only) — create the bot's storage
 */
export function cloudflareTokenUrl(kind: "update" | "install" = "update"): string {
  const keys: Array<{ key: string; type: string }> = [{ key: "workers_scripts", type: "edit" }];
  if (kind === "install") keys.push({ key: "workers_kv_storage", type: "edit" });
  keys.push({ key: "account_settings", type: "read" });
  const perms = encodeURIComponent(JSON.stringify(keys));
  return `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${perms}&accountId=%2A&zoneId=all&name=${encodeURIComponent("Paperboy")}`;
}

/** First label of <script>.<subdomain>.workers.dev; null for custom domains. */
export function scriptNameFromOrigin(origin: string | null | undefined): string | null {
  try {
    const host = new URL(String(origin || "")).hostname.toLowerCase();
    const parts = host.split(".");
    if (parts.length === 4 && parts[2] === "workers" && parts[3] === "dev" && SCRIPT_RE.test(parts[0])) return parts[0];
  } catch {
    // fall through
  }
  return null;
}

export async function loadCfConnection(env: CfEnv): Promise<CfConnection | null> {
  const t = String(env.CF_API_TOKEN || "").trim();
  const a = String(env.CF_ACCOUNT_ID || "").trim();
  const s = String(env.CF_SCRIPT_NAME || "").trim();
  if (t && ACCOUNT_RE.test(a) && SCRIPT_RE.test(s)) return { token: t, accountId: a, scriptName: s, source: "env" };
  const raw = await env.PAPER_KV.get(CF_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && ACCOUNT_RE.test(c.accountId) && SCRIPT_RE.test(c.scriptName)) {
      return { token: c.token, accountId: c.accountId, scriptName: c.scriptName, source: "kv" };
    }
  } catch {
    // fall through
  }
  return null;
}

export async function saveCfConnection(env: CfEnv, c: { token: string; accountId: string; scriptName: string }): Promise<void> {
  await env.PAPER_KV.put(CF_KEY, JSON.stringify({ ...c, connectedAt: new Date().toISOString() }));
}

export async function deleteCfConnection(env: CfEnv): Promise<void> {
  await env.PAPER_KV.delete(CF_KEY);
  await env.PAPER_KV.delete(CF_CHOICES_KEY);
}

/**
 * "No, just notify me": forget the Cloudflare token. A token stored in KV is simply
 * deleted. A token living in the CF_API_TOKEN secret (the setup form puts it there)
 * is removed with Cloudflare's secrets API, using the token itself one last time.
 * Cloudflare still lists the token until the owner deletes it under My Profile → API Tokens.
 */
export async function forgetCfToken(env: CfEnv): Promise<{ secret: "none" | "deleted" | "failed" }> {
  const conn = await loadCfConnection(env);
  await deleteCfConnection(env);
  if (!conn || conn.source !== "env") return { secret: "none" };
  const r = await cf(conn.token, "DELETE", `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/secrets/CF_API_TOKEN`);
  return { secret: r.status === 200 || r.status === 404 ? "deleted" : "failed" };
}

export interface CfResponse {
  status: number;
  data: any;
}

export async function cf(token: string, method: string, path: string, body?: BodyInit | null, contentType?: string): Promise<CfResponse> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT };
  if (contentType) headers["Content-Type"] = contentType;
  try {
    const res = await fetch(`${CF_API}${path}`, { method, headers, body: body ?? undefined });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}

export type CfFailCode = "bad_token" | "no_access" | "not_found" | "rate_limited" | "error";

export function failure(r: CfResponse): CfFailCode {
  if (r.status === 401) return "bad_token";
  if (r.status === 403) return "no_access";
  if (r.status === 404) return "not_found";
  if (r.status === 429) return "rate_limited";
  return "error";
}

export type CfDiscovery =
  | { ok: true; accountId: string; scriptName: string }
  | { ok: true; choose: Array<{ accountId: string; scriptName: string; label: string }> }
  | { ok: false; code: CfFailCode | "none_found" };

/**
 * Find which account and Worker this bot is. Tries the Worker name from its own
 * workers.dev address first; a Worker counts as "this bot" only if it has the
 * PAPER_KV binding. ≤ 1 + accounts×(1..2) subrequests (accounts capped at 5).
 */
export async function discoverCfTarget(token: string, origin: string | null): Promise<CfDiscovery> {
  const accounts = await cf(token, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return { ok: false, code: failure(accounts) };
  const list = (accounts.data.result as any[])
    .filter(a => typeof a?.id === "string" && ACCOUNT_RE.test(a.id))
    .slice(0, 5);
  if (list.length === 0) return { ok: false, code: "none_found" };

  const guess = scriptNameFromOrigin(origin);
  const found: Array<{ accountId: string; scriptName: string; label: string }> = [];
  for (const a of list) {
    if (guess) {
      const s = await cf(token, "GET", `/accounts/${a.id}/workers/scripts/${guess}/settings`);
      if (s.status === 200 && hasPaperKv(s.data?.result)) {
        found.push({ accountId: a.id, scriptName: guess, label: `${guess} (${String(a.name || a.id).slice(0, 30)})` });
        continue;
      }
      if (s.status === 401) return { ok: false, code: "bad_token" };
    }
    // Custom domain or renamed: list the account's Workers and offer them.
    const scripts = await cf(token, "GET", `/accounts/${a.id}/workers/scripts`);
    if (scripts.status === 200 && Array.isArray(scripts.data?.result)) {
      for (const sc of scripts.data.result.slice(0, 10)) {
        const name = String(sc?.id || "");
        if (SCRIPT_RE.test(name) && name !== guess) found.push({ accountId: a.id, scriptName: name, label: `${name} (${String(a.name || a.id).slice(0, 30)})` });
      }
    }
  }
  const exact = found.filter(f => f.scriptName === guess);
  if (exact.length === 1) return { ok: true, accountId: exact[0].accountId, scriptName: exact[0].scriptName };
  if (found.length === 0) return { ok: false, code: "none_found" };
  return { ok: true, choose: found.slice(0, 8) };
}

export function hasPaperKv(settings: any): boolean {
  return Array.isArray(settings?.bindings) && settings.bindings.some((b: any) => b?.name === "PAPER_KV");
}

/** The metadata part for the upload. Pure, for tests. */
export function buildUploadMetadata(info: VersionInfo, currentSettings: any): Record<string, unknown> {
  const bindings = (Array.isArray(currentSettings?.bindings) ? currentSettings.bindings : [])
    .filter((b: any) => typeof b?.name === "string" && b.name)
    .map((b: any) => ({ type: "inherit", name: b.name, version_id: "latest" }));
  // Workers AI binding for the AI rescue layer, added on update when the bot
  // predates it (the stored Cloudflare token already authorises this upload;
  // the owner re-enters nothing). Absent binding = layer off, never an error.
  if (!bindings.some((b: any) => b.name === "AI")) bindings.push({ type: "ai", name: "AI" });
  const meta: Record<string, unknown> = {
    main_module: info.main_module || "worker.js",
    bindings,
    compatibility_date: info.compatibility_date || currentSettings?.compatibility_date,
    compatibility_flags: info.compatibility_flags ?? currentSettings?.compatibility_flags ?? [],
    annotations: { "workers/message": `Paperboy ${info.version} (in-bot update)` },
  };
  // Carry over Worker-level settings the owner may have changed in the dashboard.
  for (const k of ["observability", "placement"]) {
    const v = currentSettings?.[k];
    if (v && typeof v === "object" && Object.keys(v).length) meta[k] = v;
  }
  if (Array.isArray(currentSettings?.tail_consumers) && currentSettings.tail_consumers.length) meta.tail_consumers = currentSettings.tail_consumers;
  if (typeof currentSettings?.logpush === "boolean") meta.logpush = currentSettings.logpush;
  return meta;
}

export type CfUpdateResult =
  | { ok: true; version: string; restoredCrons: boolean; previousVersionId?: string }
  | { ok: false; code: CfFailCode | "up_to_date" | "upstream" | "hash_mismatch" | "not_this_bot"; detail?: string };

/** Download, verify and upload the latest Worker (≈ 7–8 subrequests). */
export async function applyCloudflareUpdate(env: CfEnv, conn: CfConnection): Promise<CfUpdateResult> {
  // 1. version.json; its sha256 pins worker.js (no GitHub API call, no token needed).
  const info = await fetchLatestVersion(env);
  if (!info) return { ok: false, code: "upstream", detail: "no valid update/version.json" };
  if (!isNewer(info.version)) return { ok: false, code: "up_to_date" };
  if (info.worker !== WORKER_PATH || !info.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };

  // 2. worker.js, passed through as bytes (no parsing: cheap on CPU).
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return dl;
  const bytes = dl.bytes;

  // 3. Current settings (bindings to carry forward) and cron triggers.
  const base = `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}`;
  const settings = await cf(conn.token, "GET", `${base}/settings`);
  if (settings.status !== 200) return { ok: false, code: failure(settings) };
  if (!hasPaperKv(settings.data?.result)) return { ok: false, code: "not_this_bot" };
  const before = await cf(conn.token, "GET", `${base}/schedules`);
  const crons: Array<{ cron: string }> =
    before.status === 200 && Array.isArray(before.data?.result?.schedules)
      ? before.data.result.schedules.filter((s: any) => typeof s?.cron === "string").map((s: any) => ({ cron: s.cron }))
      : [];

  // 3b. Which Worker version is live now, so "Undo update" can go back to it.
  //     GET /workers/scripts/{name}/deployments (Workers Scripts read/edit). Not fatal.
  const deps = await cf(conn.token, "GET", `${base}/deployments`);
  const previousVersionId = deps.status === 200 ? liveVersionId(deps.data) : undefined;

  // 4. Upload.
  const form = new FormData();
  const meta = buildUploadMetadata(info, settings.data.result);
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule = String(meta.main_module);
  form.append(mainModule, new File([bytes], mainModule, { type: "application/javascript+module" }));
  const put = await cf(conn.token, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const code = failure(put);
    const msg = Array.isArray(put.data?.errors) && put.data.errors[0]?.message ? String(put.data.errors[0].message).slice(0, 160) : undefined;
    return { ok: false, code, detail: msg };
  }

  // 5. Put the cron triggers back if the upload dropped them.
  let restoredCrons = false;
  if (crons.length) {
    const after = await cf(conn.token, "GET", `${base}/schedules`);
    const now = after.status === 200 && Array.isArray(after.data?.result?.schedules) ? after.data.result.schedules : null;
    if (now !== null && now.length === 0) {
      await cf(conn.token, "PUT", `${base}/schedules`, JSON.stringify(crons), "application/json");
      restoredCrons = true;
    }
  }
  return { ok: true, version: info.version, restoredCrons, previousVersionId };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The version serving 100% of traffic in the newest deployment, from a deployments list. Pure. */
export function liveVersionId(data: any): string | undefined {
  const list: any[] = Array.isArray(data?.result?.deployments) ? data.result.deployments : [];
  if (!list.length) return undefined;
  const newest = [...list].sort((a, b) => String(b?.created_on || "").localeCompare(String(a?.created_on || "")))[0];
  const versions: any[] = Array.isArray(newest?.versions) ? newest.versions : [];
  const full = versions.find(v => Number(v?.percentage) === 100 && UUID_RE.test(String(v?.version_id || "")));
  return full ? String(full.version_id) : undefined;
}

export type CfRollbackResult = { ok: true } | { ok: false; code: CfFailCode | "secret_changed"; detail?: string };

/**
 * "Undo update": deploy an earlier Worker version at 100%.
 * POST /accounts/{account_id}/workers/scripts/{script_name}/deployments
 *   {"strategy":"percentage","versions":[{"version_id":…,"percentage":100}]}
 * Needs Workers Scripts: Edit (Cloudflare lists "Workers Scripts Write"). Storage,
 * settings and cron triggers aren't part of a version, so they stay as they are.
 * Cloudflare blocks a rollback when a secret changed since that version; we don't force it.
 */
export async function rollbackCloudflare(conn: CfConnection, versionId: string, message = "Paperboy: undo update"): Promise<CfRollbackResult> {
  if (!UUID_RE.test(versionId)) return { ok: false, code: "error", detail: "no earlier version recorded" };
  const r = await cf(
    conn.token,
    "POST",
    `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/deployments`,
    JSON.stringify({ strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], annotations: { "workers/message": message } }),
    "application/json"
  );
  if (r.status === 200 && r.data?.success !== false) return { ok: true };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : undefined;
  if (r.status === 400 && msg && /secret/i.test(msg)) return { ok: false, code: "secret_changed", detail: msg };
  return { ok: false, code: failure(r), detail: msg };
}

/** Download update/worker.js and check it against version.json's sha256 (1 subrequest). */
export async function downloadWorker(
  env: UpdateEnv,
  info: VersionInfo
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: "upstream" | "hash_mismatch"; detail?: string }> {
  if (info.worker !== WORKER_PATH || !info.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };
  const { repo, branch } = upstreamOf(env);
  let bytes: Uint8Array;
  try {
    const res = await fetch(`${GITHUB_RAW}/${repo}/${branch}/${WORKER_PATH}`, { headers: { "User-Agent": USER_AGENT, "Cache-Control": "no-cache" } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `worker download failed (${res.status})` };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return { ok: false, code: "upstream", detail: "worker download failed" };
  }
  if ((await sha256Hex(bytes)) !== info.worker_sha256) return { ok: false, code: "hash_mismatch" };
  return { ok: true, bytes };
}

/** Raw link to the prebuilt Worker for the manual "paste into the dashboard" route. */
export function manualWorkerUrl(env: UpdateEnv): string {
  const { repo, branch } = upstreamOf(env);
  return `https://github.com/${repo}/blob/${branch}/${WORKER_PATH}`;
}

export { VERSION };
