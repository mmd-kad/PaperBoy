// Paperboy installer (logic; the entry point is index.ts): a tiny stateless Worker that installs a Paperboy bot into the
// visitor's own Cloudflare account. No KV, no secrets, no logging. Paste the bundled
// installer/worker.js into a new Worker (e.g. "installer") to run your own.
//
//   GET  /          the form (bot token, Telegram user ID, Cloudflare token, name)
//   POST /install   runs the install (installer/src/flow.ts) and answers JSON
//
// Tokens arrive only in the POST body and never appear in a response, a URL or a log.

import { runInstaller, parseInstallerForm, InstallerFail, InstallerResult, DEFAULT_NAME } from "./flow";
import { cloudflareTokenUrl } from "../../src/services/cf_update";
import { DEFAULT_UPSTREAM_REPO } from "../../src/services/update";

export const SOURCE_URL = `https://github.com/${DEFAULT_UPSTREAM_REPO}/tree/main/installer`;

// Per-isolate, per-IP brake against hammering. Isolates are short-lived and not shared,
// so this slows down repeated attempts; it is not a hard limit.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const attempts = new Map<string, number[]>();
export function allowAttempt(ip: string, now: number = Date.now()): boolean {
  const recent = (attempts.get(ip) || []).filter(t => now - t < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ip, recent);
    return false;
  }
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 500) attempts.clear();
  return true;
}
export function resetAttempts(): void {
  attempts.clear();
}

export const MESSAGES: Record<InstallerFail, string> = {
  bad_input_bot: "That bot token doesn't look right. Copy it again from @BotFather (it looks like <code>123456789:AA…</code>).",
  bad_input_owner: "Your Telegram user ID should be digits only: the <b>Id</b> number @userinfobot shows. Or leave it empty.",
  bad_input_cf: "That Cloudflare token doesn't look right. Copy the whole token Cloudflare showed after <b>Create Token</b>.",
  bad_input_name: "The bot name may use lowercase letters, digits and dashes only (for example <code>paperboy</code>).",
  bad_bot_token: "Telegram didn't accept the bot token. Copy it again from @BotFather.",
  bad_cf_token: "Cloudflare didn't accept that token. Create it again with the link above and copy the whole value.",
  no_accounts: "The token can't see your Cloudflare account. Create it with the link above so <b>Account Settings: Read</b> is included.",
  bad_account: "Pick one of the accounts in the list.",
  no_subdomain:
    "Your Cloudflare account has no workers.dev address yet. Open the Cloudflare dashboard → <b>Workers &amp; Pages</b> once (it asks you to pick a name), then submit again.",
  name_taken: "You already have a Worker with that name that isn't a Paperboy bot. Choose another bot name below.",
  no_scripts_access: "The token isn't allowed to edit Workers. Create it with the link above so <b>Workers Scripts: Edit</b> is included.",
  no_kv_access: "The token isn't allowed to create storage. Create it with the link above so <b>Workers KV Storage: Edit</b> is included.",
  upstream: "I couldn't download Paperboy from GitHub. Try again in a minute.",
  hash_mismatch: "The Paperboy download didn't pass its integrity check, so nothing was installed. Try again in a minute.",
  upload_failed: "Cloudflare refused the upload. Try again in a minute.",
  rate_limited: "Cloudflare is rate limiting requests right now. Wait a few minutes and try again.",
  cf_error: "Something went wrong. Try again in a minute.",
};

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** What the page script gets back. Never contains a token. */
export function toJson(r: InstallerResult): Record<string, unknown> {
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
      claimUrl: r.claimCode ? `https://t.me/${encodeURIComponent(r.botUsername)}?start=claim_${encodeURIComponent(r.claimCode)}` : undefined,
      claimCommand: r.claimCode ? `/start claim_${r.claimCode}` : undefined,
      claimViaSetup: !!r.claimViaSetup,
    };
  }
  if (r.kind === "pick_account") return { kind: "pick_account", accounts: r.accounts.map(a => ({ id: a.id, name: a.name })) };
  if (r.kind === "exists") return { kind: "exists", name: r.name, workerUrl: r.workerUrl };
  return {
    kind: "error",
    step: r.step,
    message: MESSAGES[r.code] || MESSAGES.cf_error,
    detail: r.detail ? esc(r.detail) : undefined,
    retryRepairs: r.afterUpload,
  };
}

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8" } });
}

export function pageHtml(): string {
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
You can turn off one-tap updates in the bot (it then deletes the token), and revoke it any time: Cloudflare → My Profile → API Tokens.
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
 go.disabled=true;show('Installing… this takes up to a minute. Keep this page open.','muted');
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
</script>
</body></html>`;
}

export async function handleInstall(request: Request, opts: { retryDelayMs?: number } = {}): Promise<Response> {
  const url = new URL(request.url);
  const sentOrigin = request.headers.get("Origin");
  if (sentOrigin && sentOrigin !== url.origin) return json({ kind: "error", step: "Install", message: "Open the installer page itself and submit there." }, 403);
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") return json({ kind: "error", step: "Install", message: "Open the installer page itself and submit there." }, 403);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!allowAttempt(ip)) return json({ kind: "error", step: "Install", message: "Too many attempts. Wait ten minutes and try again." }, 429);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ kind: "error", step: "Install", message: "The form didn't arrive. Try again." }, 400);
  }
  const parsed = parseInstallerForm(form);
  if (!parsed.ok) return json({ kind: "error", step: "Checking the form", message: MESSAGES[parsed.code] }, 400);
  let result: InstallerResult;
  try {
    result = await runInstaller(parsed.input, { retryDelayMs: opts.retryDelayMs });
  } catch {
    result = { kind: "error", code: "cf_error", step: "Install", afterUpload: false };
  }
  return json(toJson(result), result.kind === "error" ? 400 : 200);
}

export const installer = {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      return new Response(request.method === "HEAD" ? null : pageHtml(), { headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/install" && request.method === "POST") return handleInstall(request);
    if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });
    return new Response("Not found", { status: 404, headers: HEADERS });
  },
};
