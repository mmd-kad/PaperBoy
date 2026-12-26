var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../package.json
var package_default = {
  name: "paperboy",
  version: "1.7.2",
  description: "Self-hosted Telegram paper digest: fetches new papers, filters them with an editable relevance taxonomy, sends the relevant ones to your chat or channel. Runs on Cloudflare Workers (free plan).",
  main: "src/index.ts",
  scripts: {
    dev: "wrangler dev --test-scheduled",
    deploy: "wrangler deploy",
    "deploy:dry": "wrangler deploy --dry-run",
    tail: "wrangler tail",
    "kv:create": "wrangler kv namespace create PAPER_KV",
    "kv:create:preview": "wrangler kv namespace create PAPER_KV --preview",
    "secret:bot": "wrangler secret put TELEGRAM_BOT_TOKEN",
    test: "vitest run --passWithNoTests",
    typecheck: "tsc --noEmit",
    "release:bundle": "node scripts/release-bundle.mjs"
  },
  keywords: [
    "cloudflare-workers",
    "telegram-bot",
    "arxiv",
    "crossref",
    "semantic-scholar",
    "research-papers",
    "paper-digest"
  ],
  author: "mmd-kad",
  license: "MIT",
  private: true,
  devDependencies: {
    "@cloudflare/workers-types": "^5.20261103.1",
    typescript: "^5.6.0",
    vitest: "^2.1.0",
    wrangler: "^4.157.0"
  },
  engines: {
    node: ">=18"
  },
  cloudflare: {
    bindings: {
      PAPER_KV: {
        description: "Storage for the bot's settings, topic list, run history and votes. Created automatically."
      },
      TELEGRAM_BOT_TOKEN: {
        description: "From @BotFather: send /newbot, then copy the token it gives you."
      },
      OWNER_ID: {
        description: "Your Telegram numeric user ID. Open @userinfobot in Telegram, send /start, copy the Id number. Only this account can use the bot."
      },
      LOG_LEVEL: {
        description: "Log detail: debug, info, warn or error. Leave as info."
      }
    }
  }
};

// ../src/version.ts
var VERSION = package_default.version;

// ../src/services/update.ts
var DEFAULT_UPSTREAM_REPO = "mmd-kad/PaperBoy";
var DEFAULT_UPSTREAM_BRANCH = "main";
var VERSION_PATH = "update/version.json";
var BUNDLE_PATH = "update/bundle.json";
var PENDING_HINT_AFTER_MS = 2 * 3600 * 1e3;
var PENDING_GIVE_UP_MS = 3 * 86400 * 1e3;
var GITHUB_RAW = "https://raw.githubusercontent.com";
var USER_AGENT = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
var REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
var BRANCH_RE = /^[A-Za-z0-9_./-]+$/;
function parseVersion(v) {
  const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}
__name(parseVersion, "parseVersion");
var WORKER_PATH = "update/worker.js";
function parseVersionInfo(raw) {
  const v = raw;
  if (!v || typeof v !== "object") return null;
  if (!parseVersion(v.version)) return null;
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) return null;
  if (v.bundle !== BUNDLE_PATH) return null;
  return {
    version: v.version,
    released: typeof v.released === "string" ? v.released : void 0,
    notes: Array.isArray(v.notes) ? v.notes.filter((n) => typeof n === "string").slice(0, 15) : [],
    bundle: v.bundle,
    sha256: v.sha256,
    aiModels: Array.isArray(v.aiModels) ? v.aiModels.filter((m) => typeof m === "string" && /^@cf\/[A-Za-z0-9_.\/-]{1,80}$/.test(m)).slice(0, 5) : void 0,
    wrangler_changes: Array.isArray(v.wrangler_changes) ? v.wrangler_changes.filter((n) => typeof n === "string").slice(0, 10) : void 0,
    ...v.worker === WORKER_PATH && typeof v.worker_sha256 === "string" && /^[0-9a-f]{64}$/.test(v.worker_sha256) ? {
      worker: v.worker,
      worker_sha256: v.worker_sha256,
      main_module: typeof v.main_module === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v.main_module) ? v.main_module : "worker.js",
      compatibility_date: typeof v.compatibility_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.compatibility_date) ? v.compatibility_date : void 0,
      compatibility_flags: Array.isArray(v.compatibility_flags) ? v.compatibility_flags.filter((f) => typeof f === "string" && /^[a-z0-9_]{1,64}$/.test(f)).slice(0, 20) : void 0
    } : {}
  };
}
__name(parseVersionInfo, "parseVersionInfo");
function upstreamOf(env) {
  const repo = String(env.UPSTREAM_REPO || "").trim();
  const branch = String(env.UPSTREAM_BRANCH || "").trim();
  return {
    repo: REPO_RE.test(repo) ? repo : DEFAULT_UPSTREAM_REPO,
    branch: BRANCH_RE.test(branch) ? branch : DEFAULT_UPSTREAM_BRANCH
  };
}
__name(upstreamOf, "upstreamOf");
async function fetchLatestVersion(env, ref) {
  const { repo, branch } = upstreamOf(env);
  try {
    const res = await fetch(`${GITHUB_RAW}/${repo}/${ref || branch}/${VERSION_PATH}`, {
      headers: { "User-Agent": USER_AGENT, "Cache-Control": "no-cache" }
    });
    if (!res.ok) return null;
    return parseVersionInfo(await res.json());
  } catch {
    return null;
  }
}
__name(fetchLatestVersion, "fetchLatestVersion");
function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
async function sha256Hex(bytes) {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}
__name(sha256Hex, "sha256Hex");

// ../src/services/cf_update.ts
var CF_API = "https://api.cloudflare.com/client/v4";
var GITHUB_RAW2 = "https://raw.githubusercontent.com";
var USER_AGENT2 = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
function cloudflareTokenUrl(kind = "update") {
  const keys = [{ key: "workers_scripts", type: "edit" }];
  if (kind === "install") keys.push({ key: "workers_kv_storage", type: "edit" });
  keys.push({ key: "account_settings", type: "read" });
  const perms = encodeURIComponent(JSON.stringify(keys));
  return `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${perms}&accountId=%2A&zoneId=all&name=${encodeURIComponent("Paperboy")}`;
}
__name(cloudflareTokenUrl, "cloudflareTokenUrl");
async function cf(token, method, path, body, contentType) {
  const headers = { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT2 };
  if (contentType) headers["Content-Type"] = contentType;
  try {
    const res = await fetch(`${CF_API}${path}`, { method, headers, body: body ?? void 0 });
    let data = null;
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
__name(cf, "cf");
function hasPaperKv(settings) {
  return Array.isArray(settings?.bindings) && settings.bindings.some((b) => b?.name === "PAPER_KV");
}
__name(hasPaperKv, "hasPaperKv");
async function downloadWorker(env, info) {
  if (info.worker !== WORKER_PATH || !info.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };
  const { repo, branch } = upstreamOf(env);
  let bytes;
  try {
    const res = await fetch(`${GITHUB_RAW2}/${repo}/${branch}/${WORKER_PATH}`, { headers: { "User-Agent": USER_AGENT2, "Cache-Control": "no-cache" } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `worker download failed (${res.status})` };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return { ok: false, code: "upstream", detail: "worker download failed" };
  }
  if (await sha256Hex(bytes) !== info.worker_sha256) return { ok: false, code: "hash_mismatch" };
  return { ok: true, bytes };
}
__name(downloadWorker, "downloadWorker");

// ../src/utils/helpers.ts
var WEBHOOK_SECRET_LABEL = "papersift-webhook-secret-v1";
async function deriveWebhookSecret(botToken) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(WEBHOOK_SECRET_LABEL));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(deriveWebhookSecret, "deriveWebhookSecret");

// ../src/services/telegram_api.ts
var TELEGRAM_API_BASE = "https://api.telegram.org/bot";
async function callTelegram(token, method, body) {
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {})
    });
    return await response.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}
__name(callTelegram, "callTelegram");

// ../src/services/cf_install.ts
var INSTALL_CRON = "* * * * *";
var MANAGED = /* @__PURE__ */ new Set(["AI", "PAPER_KV", "TELEGRAM_BOT_TOKEN", "CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_SCRIPT_NAME", "OWNER_ID", "LOG_LEVEL", "TELEGRAM_WEBHOOK_SECRET"]);
function buildInstallMetadata(opts) {
  const bindings = [
    // Workers AI for the optional AI rescue layer; no key, free tier. If the
    // binding is ever absent the bot simply runs keyword + TF-IDF only.
    { type: "ai", name: "AI" },
    { type: "kv_namespace", name: "PAPER_KV", namespace_id: opts.namespaceId },
    { type: "secret_text", name: "TELEGRAM_BOT_TOKEN", text: opts.input.botToken },
    { type: "secret_text", name: "CF_API_TOKEN", text: opts.input.cfToken },
    { type: "plain_text", name: "CF_ACCOUNT_ID", text: opts.accountId },
    { type: "plain_text", name: "CF_SCRIPT_NAME", text: opts.scriptName },
    { type: "plain_text", name: "LOG_LEVEL", text: "info" }
  ];
  if (opts.input.ownerId) bindings.push({ type: "secret_text", name: "OWNER_ID", text: opts.input.ownerId });
  else if ((opts.existingBindings || []).some((b) => b?.name === "OWNER_ID")) bindings.push({ type: "inherit", name: "OWNER_ID", version_id: "latest" });
  for (const b of opts.existingBindings || []) {
    if (typeof b?.name === "string" && b.name && !MANAGED.has(b.name)) bindings.push({ type: "inherit", name: b.name, version_id: "latest" });
  }
  return {
    main_module: opts.mainModule,
    bindings,
    compatibility_date: opts.compatibilityDate,
    compatibility_flags: opts.compatibilityFlags,
    observability: { enabled: true, head_sampling_rate: 1 },
    annotations: { "workers/message": `Paperboy ${opts.version} (installed from the setup page)` }
  };
}
__name(buildInstallMetadata, "buildInstallMetadata");
var SCHEDULE_MARKER_KEY = "setup:schedule";

// ../src/bot_wiring.ts
var BOT_COMMANDS = [
  { command: "scan", description: "Run a scan now \u2014 fetch and deliver new papers immediately" },
  { command: "settings", description: "Topics, delivery, schedule, updates" },
  { command: "review", description: "Review cards for papers scored 3.0\u20135.0 (\u{1F44D} sends, \u{1F44E} keeps out)" },
  { command: "report", description: "Run history for the last N days (default 14)" },
  { command: "feedback", description: "\u{1F44D}/\u{1F44E} tallies collected from the buttons" },
  { command: "topics", description: "Show the relevance taxonomy (optionally one section)" },
  { command: "add", description: "Add a term: /add <section> <term>" },
  { command: "remove", description: "Remove a term: /remove <section> <term>" },
  { command: "config", description: "Section sizes and when the taxonomy was last edited" },
  { command: "reset", description: "Restore the default taxonomy (/reset confirm)" },
  { command: "export", description: "Send the taxonomy as a .txt file" },
  { command: "import", description: "Send a .txt taxonomy file to replace the current one" },
  { command: "recent", description: "Re-post papers from last run (default 5, max 10)" },
  { command: "stats", description: "Venue histogram and totals for the last 30 runs" },
  { command: "saved", description: "\u2B50 Bookmarked papers (tap \u2795 under a paper to save it)" },
  { command: "bib", description: "\u{1F4DA} Export bookmarked papers as a BibTeX (.bib) file" },
  { command: "status", description: "Show last run status and statistics" },
  { command: "update", description: "Check for a new Paperboy version and update in one tap" },
  { command: "version", description: "Show the running version" },
  { command: "backup", description: "Get a backup of your settings and topics (send it back to restore)" },
  { command: "help", description: "Show available commands" }
];
var WEBHOOK_MARKER_KEY = "setup:webhook";
var ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];
async function sha256Hex2(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex2, "sha256Hex");
async function webhookMarker(webhookUrl, secret) {
  return (await sha256Hex2(`${webhookUrl}|${secret}|${ALLOWED_UPDATES.join(",")}`)).slice(0, 32);
}
__name(webhookMarker, "webhookMarker");

// ../src/services/settings.ts
var CLAIM_KEY = "setup:claim";
var ORIGIN_KEY = "setup:origin";
var CLAIM_TTL_SECONDS = 3600;
function randomClaimCode() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(randomClaimCode, "randomClaimCode");
var MIN_UTC_OFFSET = -12 * 60;
var MAX_UTC_OFFSET = 14 * 60;

// src/flow.ts
var ACCOUNT_RE = /^[0-9a-f]{32}$/;
var KV_ID_RE = /^[0-9a-f]{32}$/;
var NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
var DEFAULT_NAME = "paperboy";
function parseInstallerForm(form) {
  const val = /* @__PURE__ */ __name((k) => String(form.get(k) ?? "").trim(), "val");
  const botToken = val("bot_token");
  const cfToken = val("cf_token");
  const ownerId = val("owner_id");
  const name = (val("name") || DEFAULT_NAME).toLowerCase();
  const accountId = val("account_id");
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(botToken)) return { ok: false, code: "bad_input_bot" };
  if (ownerId && !/^\d{3,15}$/.test(ownerId)) return { ok: false, code: "bad_input_owner" };
  if (!/^[A-Za-z0-9_-]{30,120}$/.test(cfToken)) return { ok: false, code: "bad_input_cf" };
  if (!NAME_RE.test(name)) return { ok: false, code: "bad_input_name" };
  if (accountId && !ACCOUNT_RE.test(accountId)) return { ok: false, code: "bad_account" };
  return { ok: true, input: { botToken, cfToken, ownerId, name, accountId: accountId || void 0, repair: val("repair") === "1" } };
}
__name(parseInstallerForm, "parseInstallerForm");
function cfFail(r, step, forbidden, afterUpload = false) {
  if (r.status === 401) return { kind: "error", code: "bad_cf_token", step, afterUpload };
  if (r.status === 403) return { kind: "error", code: forbidden, step, afterUpload };
  if (r.status === 429) return { kind: "error", code: "rate_limited", step, afterUpload };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : void 0;
  return { kind: "error", code: "cf_error", step, afterUpload, detail: msg };
}
__name(cfFail, "cfFail");
var sleep2 = /* @__PURE__ */ __name((ms) => new Promise((r) => setTimeout(r, ms)), "sleep");
async function runInstaller(input, opts = {}) {
  const env = opts.upstream ?? {};
  const delay = opts.retryDelayMs ?? 2e3;
  const t = input.cfToken;
  const me = await callTelegram(input.botToken, "getMe");
  if (!me?.ok || !me.result?.username) return { kind: "error", code: "bad_bot_token", step: "Checking the bot token", afterUpload: false };
  const botUsername = me.result.username;
  const verify = await cf(t, "GET", "/user/tokens/verify");
  if (verify.status !== 200 || verify.data?.result?.status !== "active") {
    if (verify.status === 429) return { kind: "error", code: "rate_limited", step: "Checking the Cloudflare token", afterUpload: false };
    return { kind: "error", code: "bad_cf_token", step: "Checking the Cloudflare token", afterUpload: false };
  }
  const accounts = await cf(t, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return cfFail(accounts, "Finding your Cloudflare account", "no_accounts");
  const list = accounts.data.result.filter((a) => typeof a?.id === "string" && ACCOUNT_RE.test(a.id)).map((a) => ({ id: a.id, name: String(a.name || a.id).slice(0, 80) }));
  if (list.length === 0) return { kind: "error", code: "no_accounts", step: "Finding your Cloudflare account", afterUpload: false };
  let accountId;
  if (input.accountId) {
    if (!list.some((a) => a.id === input.accountId)) return { kind: "error", code: "bad_account", step: "Finding your Cloudflare account", afterUpload: false };
    accountId = input.accountId;
  } else if (list.length === 1) accountId = list[0].id;
  else return { kind: "pick_account", accounts: list.slice(0, 20) };
  const acct = `/accounts/${accountId}`;
  const sub = await cf(t, "GET", `${acct}/workers/subdomain`);
  if (sub.status === 401 || sub.status === 403 || sub.status === 429) return cfFail(sub, "Reading your workers.dev address", "no_scripts_access");
  const subdomain = sub.status === 200 ? String(sub.data?.result?.subdomain || "") : "";
  if (!/^[a-z0-9-]{1,63}$/.test(subdomain)) return { kind: "error", code: "no_subdomain", step: "Reading your workers.dev address", afterUpload: false };
  const origin = `https://${input.name}.${subdomain}.workers.dev`;
  const base = `${acct}/workers/scripts/${input.name}`;
  const existing = await cf(t, "GET", `${base}/settings`);
  let existingBindings = [];
  let repaired = false;
  if (existing.status === 200) {
    const settings = existing.data?.result ?? {};
    if (!hasPaperKv(settings)) return { kind: "error", code: "name_taken", step: "Checking the Worker name", afterUpload: false };
    if (!input.repair) return { kind: "exists", name: input.name, workerUrl: origin };
    existingBindings = Array.isArray(settings.bindings) ? settings.bindings : [];
    repaired = true;
  } else if (existing.status !== 404) {
    return cfFail(existing, "Checking the Worker name", "no_scripts_access");
  }
  let namespaceId = "";
  const bound = existingBindings.find((b) => b?.name === "PAPER_KV" && b?.type === "kv_namespace" && KV_ID_RE.test(String(b?.namespace_id || "")));
  if (bound) namespaceId = bound.namespace_id;
  if (!namespaceId) {
    const title = `paperboy-${input.name}`;
    const nsList = await cf(t, "GET", `${acct}/storage/kv/namespaces?per_page=100`);
    if (nsList.status !== 200 || !Array.isArray(nsList.data?.result)) return cfFail(nsList, "Creating storage", "no_kv_access");
    const found = nsList.data.result.find((n) => n?.title === title && KV_ID_RE.test(String(n?.id || "")));
    if (found) namespaceId = found.id;
    else {
      const created = await cf(t, "POST", `${acct}/storage/kv/namespaces`, JSON.stringify({ title }), "application/json");
      if (created.status !== 200 || !KV_ID_RE.test(String(created.data?.result?.id || ""))) return cfFail(created, "Creating storage", "no_kv_access");
      namespaceId = created.data.result.id;
    }
  }
  const info = await fetchLatestVersion(env);
  if (!info) return { kind: "error", code: "upstream", step: "Downloading Paperboy", afterUpload: false };
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return { kind: "error", code: dl.code, step: "Downloading Paperboy", afterUpload: false, detail: dl.detail };
  const meta = buildInstallMetadata({
    input: { botToken: input.botToken, cfToken: input.cfToken, ownerId: input.ownerId || void 0 },
    accountId,
    scriptName: input.name,
    namespaceId,
    mainModule: info.main_module || "worker.js",
    compatibilityDate: info.compatibility_date || "2024-11-01",
    compatibilityFlags: info.compatibility_flags ?? [],
    version: info.version,
    existingBindings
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
  const warnings = [];
  const en = await cf(t, "POST", `${base}/subdomain`, JSON.stringify({ enabled: true }), "application/json");
  if (en.status !== 200) return cfFail(en, "Turning on the workers.dev address", "no_scripts_access", true);
  const sched = await cf(t, "PUT", `${base}/schedules`, JSON.stringify([{ cron: INSTALL_CRON }]), "application/json");
  if (sched.status !== 200) warnings.push("schedule");
  const webhookUrl = `${origin}/webhook`;
  const secret = await deriveWebhookSecret(input.botToken);
  let hooked = false;
  let lastDescription = "";
  for (let attempt = 0; attempt < 4 && !hooked; attempt++) {
    if (attempt > 0 && delay > 0) await sleep2(delay * attempt);
    const set = await callTelegram(input.botToken, "setWebhook", { url: webhookUrl, secret_token: secret, allowed_updates: ALLOWED_UPDATES });
    hooked = !!set?.ok;
    if (!hooked) lastDescription = String(set?.description || "").slice(0, 160);
  }
  if (!hooked) return { kind: "error", code: "cf_error", step: "Connecting the bot to Telegram", afterUpload: true, detail: lastDescription ? `Telegram said: ${lastDescription}` : void 0 };
  const cmds = await callTelegram(input.botToken, "setMyCommands", { commands: BOT_COMMANDS });
  if (!cmds?.ok) warnings.push("commands");
  const kv = [
    { key: ORIGIN_KEY, value: origin },
    { key: WEBHOOK_MARKER_KEY, value: await webhookMarker(webhookUrl, secret) }
  ];
  if (sched.status === 200) kv.push({ key: SCHEDULE_MARKER_KEY, value: INSTALL_CRON });
  let claimCode;
  if (!input.ownerId && !repaired) {
    claimCode = randomClaimCode();
    kv.push({
      key: CLAIM_KEY,
      value: JSON.stringify({ code: claimCode, expiresAt: Date.now() + CLAIM_TTL_SECONDS * 1e3 }),
      expiration_ttl: CLAIM_TTL_SECONDS
    });
  }
  const bulk = await cf(t, "PUT", `${acct}/storage/kv/namespaces/${namespaceId}/bulk`, JSON.stringify(kv), "application/json");
  if (bulk.status !== 200) {
    warnings.push("markers");
    claimCode = void 0;
  }
  const claimViaSetup = !input.ownerId && !claimCode;
  return { kind: "done", botUsername, workerUrl: origin, version: info.version, repaired, warnings, claimCode, claimViaSetup };
}
__name(runInstaller, "runInstaller");

// src/app.ts
var SOURCE_URL = `https://github.com/${DEFAULT_UPSTREAM_REPO}/tree/main/installer`;
var WINDOW_MS = 10 * 60 * 1e3;
var MAX_ATTEMPTS = 10;
var attempts = /* @__PURE__ */ new Map();
function allowAttempt(ip, now = Date.now()) {
  const recent = (attempts.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ip, recent);
    return false;
  }
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 500) attempts.clear();
  return true;
}
__name(allowAttempt, "allowAttempt");
var MESSAGES = {
  bad_input_bot: "That bot token doesn't look right. Copy it again from @BotFather (it looks like <code>123456789:AA\u2026</code>).",
  bad_input_owner: "Your Telegram user ID should be digits only: the <b>Id</b> number @userinfobot shows. Or leave it empty.",
  bad_input_cf: "That Cloudflare token doesn't look right. Copy the whole token Cloudflare showed after <b>Create Token</b>.",
  bad_input_name: "The bot name may use lowercase letters, digits and dashes only (for example <code>paperboy</code>).",
  bad_bot_token: "Telegram didn't accept the bot token. Copy it again from @BotFather.",
  bad_cf_token: "Cloudflare didn't accept that token. Create it again with the link above and copy the whole value.",
  no_accounts: "The token can't see your Cloudflare account. Create it with the link above so <b>Account Settings: Read</b> is included.",
  bad_account: "Pick one of the accounts in the list.",
  no_subdomain: "Your Cloudflare account has no workers.dev address yet. Open the Cloudflare dashboard \u2192 <b>Workers &amp; Pages</b> once (it asks you to pick a name), then submit again.",
  name_taken: "You already have a Worker with that name that isn't a Paperboy bot. Choose another bot name below.",
  no_scripts_access: "The token isn't allowed to edit Workers. Create it with the link above so <b>Workers Scripts: Edit</b> is included.",
  no_kv_access: "The token isn't allowed to create storage. Create it with the link above so <b>Workers KV Storage: Edit</b> is included.",
  upstream: "I couldn't download Paperboy from GitHub. Try again in a minute.",
  hash_mismatch: "The Paperboy download didn't pass its integrity check, so nothing was installed. Try again in a minute.",
  upload_failed: "Cloudflare refused the upload. Try again in a minute.",
  rate_limited: "Cloudflare is rate limiting requests right now. Wait a few minutes and try again.",
  cf_error: "Something went wrong. Try again in a minute."
};
var esc = /* @__PURE__ */ __name((s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]), "esc");
function toJson(r) {
  if (r.kind === "done") {
    return {
      kind: "done",
      bot: r.botUsername,
      botUrl: `https://t.me/${encodeURIComponent(r.botUsername)}`,
      workerUrl: r.workerUrl,
      version: r.version,
      repaired: r.repaired,
      scheduleWarning: r.warnings.includes("schedule"),
      // One-time claim link (no Telegram ID was given). Not a secret token: it's what the
      // owner must open, and it works once, for about an hour.
      claimUrl: r.claimCode ? `https://t.me/${encodeURIComponent(r.botUsername)}?start=claim_${encodeURIComponent(r.claimCode)}` : void 0,
      claimCommand: r.claimCode ? `/start claim_${r.claimCode}` : void 0,
      claimViaSetup: !!r.claimViaSetup
    };
  }
  if (r.kind === "pick_account") return { kind: "pick_account", accounts: r.accounts.map((a) => ({ id: a.id, name: a.name })) };
  if (r.kind === "exists") return { kind: "exists", name: r.name, workerUrl: r.workerUrl };
  return {
    kind: "error",
    step: r.step,
    message: MESSAGES[r.code] || MESSAGES.cf_error,
    detail: r.detail ? esc(r.detail) : void 0,
    retryRepairs: r.afterUpload
  };
}
__name(toJson, "toJson");
var HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store"
};
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8" } });
}
__name(json, "json");
function pageHtml() {
  const tokenUrl = cloudflareTokenUrl("install");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Install Paperboy</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--text:#16181d;--muted:#5d6470;--line:#d9dde3;--accent:#2b6cb0;--bad:#b42318;--ok:#067647}
@media (prefers-color-scheme:dark){:root{--bg:#111317;--card:#1a1d23;--text:#e9ebef;--muted:#a0a7b3;--line:#2e333b;--accent:#6ea8fe;--bad:#f97066;--ok:#47cd89}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:560px;margin:0 auto;padding:28px 18px 48px}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px}
h1{font-size:1.5rem;margin:0 0 4px}p{margin:.5rem 0}.muted{color:var(--muted);font-size:.92rem}label{display:block;font-weight:600;margin:18px 0 6px}
input,select{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--text);font:inherit}
input:focus,select:focus{outline:2px solid var(--accent);outline-offset:1px}.hint{color:var(--muted);font-size:.9rem;margin:6px 0 0}
ol.hint{padding-left:20px}a{color:var(--accent)}button,.btn{display:inline-block;width:100%;margin-top:22px;padding:13px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:600 1rem system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer}
button[disabled]{opacity:.6;cursor:wait}.bad{color:var(--bad)}.ok{color:var(--ok)}.note{border-top:1px solid var(--line);margin-top:22px;padding-top:14px}
#status{margin-top:16px}#pick,#exists{display:none}code{font-size:.9em}
</style></head><body><main><div class="card">
<h1>Install Paperboy</h1>
<p class="muted">Your own Telegram paper-digest bot, running free in your own Cloudflare account. About three minutes.</p>
<noscript><p class="bad">This page needs JavaScript to run the install.</p></noscript>
<form id="f" method="post" action="/install" autocomplete="off">
<label for="bot_token">1. Telegram bot token</label>
<input id="bot_token" name="bot_token" type="password" required spellcheck="false" placeholder="123456789:AA...">
<p class="hint">In Telegram open <b>@BotFather</b>, send <code>/newbot</code>, pick a name, and copy the token it gives you.</p>

<label for="owner_id">2. Your Telegram user ID <span class="muted">(optional, recommended)</span></label>
<input id="owner_id" name="owner_id" type="text" inputmode="numeric" spellcheck="false" placeholder="e.g. 123456789">
<p class="hint"><b>Recommended:</b> it locks the bot to you from the first second. Without it, the bot gives you a one-time claim link and whoever opens it first becomes the owner. To find it: open <b>@userinfobot</b> in Telegram, send <code>/start</code>, and copy the <b>Id</b> number.</p>

<label for="cf_token">3. Cloudflare token</label>
<input id="cf_token" name="cf_token" type="password" required spellcheck="false">
<ol class="hint">
<li><a href="${esc(tokenUrl)}" target="_blank" rel="noopener noreferrer">Open the pre-filled token page</a> (sign up or log in to Cloudflare first; it's free).</li>
<li>Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.</li>
<li>Copy the token and paste it here.</li>
</ol>

<label for="name">Bot address name <span class="muted">(optional)</span></label>
<input id="name" name="name" type="text" spellcheck="false" placeholder="${DEFAULT_NAME}">
<p class="hint">The name of the Worker in your account. Leave it as <code>${DEFAULT_NAME}</code> unless you run more than one.</p>

<div id="pick"><label for="account_id">Which Cloudflare account?</label><select id="account_id" name="account_id"></select></div>
<div id="exists"><p class="hint"><span id="exists_text"></span></p></div>
<input type="hidden" id="repair" name="repair" value="">
<button id="go" type="submit">Install Paperboy</button>
</form>
<div id="status" role="status" aria-live="polite"></div>
<div class="note">
<p class="muted"><b>About the Cloudflare token:</b> it is used once, right now, to create the bot in <b>your</b> Cloudflare account (its code, storage, secrets and schedule), and is then kept only inside your own bot, as a secret, so it can install updates with one tap.
This installer stores nothing and logs nothing. The token can edit Workers and Workers storage in your account and read its name; it can't touch domains, DNS or billing.
You can turn off one-tap updates in the bot (it then deletes the token), and revoke it any time: Cloudflare \u2192 My Profile \u2192 API Tokens.
<a href="${SOURCE_URL}" target="_blank" rel="noopener noreferrer">Installer source code</a>.</p>
</div>
</div></main>
<script>
(function(){
var f=document.getElementById('f'),go=document.getElementById('go'),st=document.getElementById('status');
var pick=document.getElementById('pick'),sel=document.getElementById('account_id'),ex=document.getElementById('exists'),rep=document.getElementById('repair');
function show(html,cls){st.className=cls||'';st.innerHTML=html;}
function txt(s){var d=document.createElement('div');d.textContent=String(s);return d.innerHTML;}
f.addEventListener('submit',function(e){
 e.preventDefault();
 go.disabled=true;show('Installing\u2026 this takes up to a minute. Keep this page open.','muted');
 fetch('/install',{method:'POST',body:new FormData(f),headers:{'Accept':'application/json'},credentials:'same-origin'})
 .then(function(r){return r.json();})
 .then(function(d){
  go.disabled=false;
  if(d.kind==='done'){
   f.style.display='none';
   var head='<h2 class="ok">\\u2713 @'+txt(d.bot)+' is ready</h2><p>Paperboy '+txt(d.version)+(d.repaired?' was reinstalled':' is installed')+' in your Cloudflare account.</p>';
   if(d.claimUrl){
    show(head+'<p><b>Open this now to become the owner.</b> The link works once, for about an hour, and whoever opens it first owns the bot.</p>'+
     '<a class="btn" href="'+txt(d.claimUrl)+'">Open now and become the owner</a>'+
     '<p class="muted">Then tap <b>Start</b>; the bot walks you through five short steps. If the button doesn\\'t open Telegram, send this to @'+txt(d.bot)+': <code>'+txt(d.claimCommand)+'</code>. Don\\'t share this page.</p>');
    return;
   }
   if(d.claimViaSetup){
    show(head+'<p><b>Next: claim your bot.</b> Open your bot\\'s page; it shows a one-time link that makes you the owner.</p>'+
     '<a class="btn" href="'+txt(d.workerUrl)+'/setup">Open my bot\\'s page</a>');
    return;
   }
   show(head+
    '<a class="btn" href="'+txt(d.botUrl)+'">Open @'+txt(d.bot)+' in Telegram</a>'+
    '<p class="muted">Send <b>/start</b>; the bot walks you through five short steps. Your bot\\'s own page: <a href="'+txt(d.workerUrl)+'/setup">'+txt(d.workerUrl)+'</a>.'+
    (d.scheduleWarning?' The schedule will be set the first time that page is opened.':'')+'</p>');
   return;
  }
  if(d.kind==='pick_account'){
   sel.innerHTML='';d.accounts.forEach(function(a){var o=document.createElement('option');o.value=a.id;o.textContent=a.name;sel.appendChild(o);});
   pick.style.display='block';go.textContent='Install in this account';show('Your token can see several Cloudflare accounts. Pick one and tap the button again.','muted');return;
  }
  if(d.kind==='exists'){
   ex.style.display='block';document.getElementById('exists_text').innerHTML='A Paperboy bot named <b>'+txt(d.name)+'</b> already exists in this account. Tap the button to update and repair it (its settings and topics are kept), or choose another bot address name.';
   rep.value='1';go.textContent='Update and repair it';show('','');return;
  }
  if(d.retryRepairs){rep.value='1';}
  show('<p class="bad"><b>'+txt(d.step||'Install')+' failed.</b> '+(d.message||'')+(d.detail?' <span class="muted">('+d.detail+')</span>':'')+'</p><p class="muted">Fix it and tap the button again; finished steps are reused.</p>');
 })
 .catch(function(){go.disabled=false;show('<p class="bad">The connection dropped. Tap the button again; finished steps are reused.</p>');});
});
})();
<\/script>
</body></html>`;
}
__name(pageHtml, "pageHtml");
async function handleInstall(request, opts = {}) {
  const url = new URL(request.url);
  const sentOrigin = request.headers.get("Origin");
  if (sentOrigin && sentOrigin !== url.origin) return json({ kind: "error", step: "Install", message: "Open the installer page itself and submit there." }, 403);
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") return json({ kind: "error", step: "Install", message: "Open the installer page itself and submit there." }, 403);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!allowAttempt(ip)) return json({ kind: "error", step: "Install", message: "Too many attempts. Wait ten minutes and try again." }, 429);
  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ kind: "error", step: "Install", message: "The form didn't arrive. Try again." }, 400);
  }
  const parsed = parseInstallerForm(form);
  if (!parsed.ok) return json({ kind: "error", step: "Checking the form", message: MESSAGES[parsed.code] }, 400);
  let result;
  try {
    result = await runInstaller(parsed.input, { retryDelayMs: opts.retryDelayMs });
  } catch {
    result = { kind: "error", code: "cf_error", step: "Install", afterUpload: false };
  }
  return json(toJson(result), result.kind === "error" ? 400 : 200);
}
__name(handleInstall, "handleInstall");
var installer = {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      return new Response(request.method === "HEAD" ? null : pageHtml(), { headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/install" && request.method === "POST") return handleInstall(request);
    if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });
    return new Response("Not found", { status: 404, headers: HEADERS });
  }
};

// src/index.ts
var index_default = installer;
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
