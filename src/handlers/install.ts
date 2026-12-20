// The setup page of a Worker that is not configured yet (no TELEGRAM_BOT_TOKEN): the
// "No Git account" install path. GET shows a form for the two tokens; POST runs the
// install through the Cloudflare API (services/cf_install.ts) and then sends the owner
// on to the normal /setup page, which the freshly uploaded code answers.
//
// Once the Worker is configured this page is never shown again and POSTs are refused.
// Before that, whoever opens the brand-new address first could submit the form — but a
// Cloudflare token only works on its own account, so a stranger cannot take over this
// Worker with theirs. Tokens travel only in the POST body, never in URLs or logs.

import { Env } from "../types";
import { Logger, escapeHtml } from "../utils/helpers";
import { page } from "./setup";
import { BOT_NAME } from "../brand";
import { cloudflareTokenUrl } from "../services/cf_update";
import { InstallFail, parseInstallForm, runInstall } from "../services/cf_install";

/** True while the Worker still needs the install form. */
export function needsInstall(env: Partial<Env>): boolean {
  return !String(env.TELEGRAM_BOT_TOKEN || "").trim();
}

// Cheap brute-force brake: per isolate, per client IP. Isolates are short-lived and
// not shared, so this only slows down repeated attempts; it is not a hard limit.
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const attempts = new Map<string, number[]>();
export function allowAttempt(ip: string, now: number = Date.now()): boolean {
  const recent = (attempts.get(ip) || []).filter(t => now - t < ATTEMPT_WINDOW_MS);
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

const MESSAGES: Record<InstallFail, string> = {
  bad_input_bot: "That bot token doesn't look right. Copy it again from @BotFather (it looks like <code>123456789:AA…</code>).",
  bad_input_cf: "That Cloudflare token doesn't look right. Copy the whole token Cloudflare showed after <b>Create Token</b>.",
  bad_input_owner: "The Telegram user ID should be digits only, the Id number @userinfobot shows (or leave it empty).",
  bad_bot_token: "Telegram rejected the bot token. Copy it again from @BotFather.",
  bad_cf_token: "Cloudflare rejected that token (wrong, expired or revoked). Create a new one with the button below.",
  not_workers_dev: "Open this page on the Worker's own <code>…workers.dev</code> address, not a custom domain.",
  no_accounts: "The token can't see your Cloudflare account. Create it with the button below so <b>Account Settings: Read</b> is included.",
  no_scripts_access: "The token isn't allowed to edit Workers. Create it with the button below so <b>Workers Scripts: Edit</b> is included.",
  worker_not_found: "The token can't find this Worker. Make sure you created the token while logged in to the same Cloudflare account.",
  no_kv_access: "The token isn't allowed to create storage. Create it with the button below so <b>Workers KV Storage: Edit</b> is included.",
  kv_error: "Cloudflare couldn't create the storage. Try again in a minute.",
  upstream: `I couldn't download ${BOT_NAME} from GitHub. Try again in a minute.`,
  hash_mismatch: `The ${BOT_NAME} download didn't pass its integrity check, so nothing was changed. Try again in a minute.`,
  upload_failed: "Cloudflare refused the upload. Try again in a minute.",
  rate_limited: "Cloudflare is rate limiting requests right now. Wait a few minutes and try again.",
  cf_error: "Cloudflare returned an error. Try again in a minute.",
};

function formPage(origin: string, error?: { message: string; step?: string }, status = 200): Response {
  const err = error
    ? `<p class="bad"><b>${escapeHtml(error.step || "Setup")} failed.</b> ${error.message}</p><p class="muted">Nothing you typed was saved. Fix it and submit again; finished steps are reused.</p>`
    : "";
  return page(
    "Install",
    `<h1>Set up ${BOT_NAME}</h1>
     ${err}
     <p>Three fields and you're done. Do this right after creating the Worker.</p>
     <form method="post" action="/setup" autocomplete="off">
       <label for="bot_token">1. Telegram bot token</label>
       <input id="bot_token" name="bot_token" type="password" required spellcheck="false" placeholder="123456789:AA...">
       <p class="hint">From @BotFather: send <code>/newbot</code>, then copy the token it gives you.</p>

       <label for="owner_id">2. Your Telegram user ID <span class="muted">(optional, recommended)</span></label>
       <input id="owner_id" name="owner_id" type="text" inputmode="numeric" spellcheck="false" placeholder="e.g. 123456789">
       <p class="hint"><b>Recommended:</b> it locks the bot to you from the first second. Without it, the bot gives you a one-time claim link and whoever opens it first becomes the owner.
       To find it: open @userinfobot in Telegram, send <code>/start</code> and copy the <b>Id</b> number.</p>

       <label for="cf_token">3. Cloudflare API token</label>
       <input id="cf_token" name="cf_token" type="password" required spellcheck="false">
       <p class="hint">This is what lets ${BOT_NAME} create its own storage, secrets and schedule in your account (no Git account needed), and install updates with one tap later.
       <a href="${cloudflareTokenUrl("install")}" target="_blank" rel="noopener noreferrer">Create the token on Cloudflare</a>
       (everything is pre-filled): scroll down → <b>Continue to summary</b> → <b>Create Token</b> → copy it here.</p>
       <p class="hint">It can edit Workers and Workers storage in your account, and see the account name; it can't touch your domains, DNS, billing or anything else.
       You can turn off one-tap updates in the bot later (it then forgets the token), and revoke it any time: Cloudflare → My Profile → API Tokens.</p>

       <button class="btn" type="submit">Install ${BOT_NAME}</button>
     </form>
     <p class="muted">Your tokens go only to Telegram and Cloudflare and are stored as secrets of this Worker in your own account.
     Revoke the Cloudflare token any time: Cloudflare → My Profile → API Tokens.</p>
     <p class="muted">This Worker: <code>${escapeHtml(origin)}</code></p>`,
    status
  );
}

export function installPage(request: Request): Response {
  return formPage(new URL(request.url).origin);
}

export async function handleInstallPost(request: Request, env: Env, logger: Logger): Promise<Response> {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!needsInstall(env)) return new Response("Already set up", { status: 403 });

  // Same-origin form posts only.
  const sentOrigin = request.headers.get("Origin");
  if (sentOrigin && sentOrigin !== origin) return new Response("Forbidden", { status: 403 });
  if (!origin.startsWith("https://")) {
    return formPage(origin, { message: "Open the Worker's https://…workers.dev address and submit there." }, 400);
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!allowAttempt(ip)) {
    return formPage(origin, { message: "Too many attempts. Wait ten minutes and try again." }, 429);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return formPage(origin, { message: "The form didn't arrive. Try again." }, 400);
  }
  const parsed = parseInstallForm(form);
  if (!parsed.ok) return formPage(origin, { message: MESSAGES[parsed.code] }, 400);

  const result = await runInstall(env, origin, parsed.input);
  if (!result.ok) {
    logger.warn(`install failed at "${result.step}": ${result.code}`);
    return formPage(origin, { message: MESSAGES[result.code] || MESSAGES.cf_error, step: result.step }, 400);
  }
  logger.info(`install done: ${BOT_NAME} ${result.version} on ${result.scriptName}`);
  return page(
    "Installing",
    `<h1 class="ok">\u2713 ${BOT_NAME} ${escapeHtml(result.version)} is installed</h1>
     <p>Bot <b>@${escapeHtml(result.botUsername)}</b> found, storage created and the daily schedule ${result.scheduleSet ? "set" : "will be set on the next page"}.</p>
     <p>Cloudflare is switching this Worker to the new code. The next page opens by itself in a few seconds and connects the bot to Telegram.</p>
     <a class="btn" href="/setup">Continue</a>
     <p class="muted">If the next page still shows this form, wait a few seconds and reload it.</p>`,
    200,
    '<meta http-equiv="refresh" content="8;url=/setup">'
  );
}
