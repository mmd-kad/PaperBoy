// GET /setup — the self-setup page opened once after deploying.
// It points the bot's webhook at this Worker (with the derived secret), publishes
// the command menu, and — until someone owns the bot — shows a one-time
// "Open in Telegram" claim link. Safe to leave public: it can only point the bot
// at itself, it is idempotent, and it costs two Telegram calls per visit.

import { Env } from "../types";
import { Logger, expectedWebhookSecret, escapeHtml } from "../utils/helpers";
import { callTelegram } from "../services/telegram_api";
import { loadSettings, hasOwner, getOrCreateClaimCode, envOwnerId, ORIGIN_KEY } from "../services/settings";
import { BOT_NAME } from "../brand";
import { setBotCommands } from "./telegram";
import { loadCfConnection } from "../services/cf_update";
import { ensureSchedule } from "../services/cf_install";

export const WEBHOOK_MARKER_KEY = "setup:webhook";
export const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function page(title: string, body: string, status = 200, head = ""): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${head}
<title>${escapeHtml(title)} · ${BOT_NAME}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --text:#1d2430; --muted:#5b6575; --accent:#2aabee; --ok:#1a7f37; --bad:#c62828; }
  @media (prefers-color-scheme: dark) { :root { --bg:#12151a; --card:#1c2128; --text:#e6e9ee; --muted:#9aa4b2; --ok:#4ac26b; --bad:#ff6b6b; } }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); }
  main { max-width:560px; margin:6vh auto; padding:0 16px; }
  .card { background:var(--card); border-radius:16px; padding:28px; box-shadow:0 2px 14px rgba(0,0,0,.08); }
  h1 { font-size:1.4rem; margin:0 0 8px; }
  p { margin:10px 0; } .muted { color:var(--muted); font-size:.92rem; }
  .ok { color:var(--ok); } .bad { color:var(--bad); }
  .btn { display:inline-block; margin:16px 0 8px; padding:14px 22px; border-radius:12px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; }
  code { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:.9em; word-break:break-all; }
  ol { padding-left:20px; } li { margin:6px 0; }
  label { display:block; margin:14px 0 4px; font-weight:600; }
  input[type=text], input[type=password] { width:100%; padding:11px 12px; border-radius:10px; border:1px solid #8884; background:transparent; color:inherit; font:inherit; }
  button.btn { border:0; cursor:pointer; font:inherit; font-weight:600; }
  .hint { color:var(--muted); font-size:.88rem; margin:4px 0 0; }
</style></head>
<body><main><div class="card">${body}</div>
<p class="muted" style="text-align:center">${BOT_NAME} · <a href="https://github.com/mmd-kad/Paper-Boy">GitHub</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function errorPage(title: string, detail: string, status = 500): Response {
  return page(title, `<h1 class="bad">${escapeHtml(title)}</h1><p>${detail}</p>`, status);
}

/** GET / — a small status page pointing at /setup. No network calls. */
export function rootPage(): Response {
  return page(
    "Running",
    `<h1>${BOT_NAME} is running</h1>
     <p>Finish (or re-check) the setup on the <a href="/setup">setup page</a>.</p>
     <p class="muted">Health check: <a href="/health">/health</a></p>`
  );
}

export async function handleSetupPage(request: Request, env: Env, logger: Logger): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return errorPage(
      "Bot token missing",
      "Add your BotFather token as the <code>TELEGRAM_BOT_TOKEN</code> secret (Cloudflare dashboard → your Worker → Settings → Variables and Secrets), then reload this page."
    );
  }

  const origin = new URL(request.url).origin;
  if (!origin.startsWith("https://")) {
    return errorPage(
      "HTTPS address needed",
      `Telegram only delivers to HTTPS addresses, and this page was opened at <code>${escapeHtml(origin)}</code>. Open <code>/setup</code> on your deployed <code>workers.dev</code> address instead.`,
      400
    );
  }

  // 1. Is the token valid?
  const me = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getMe");
  if (!me?.ok || !me.result?.username) {
    logger.error(`setup: getMe failed: ${me?.description}`);
    return errorPage(
      "Telegram rejected the bot token",
      `Telegram said: <code>${escapeHtml(String(me?.description || "no answer"))}</code>.<br>Check <code>TELEGRAM_BOT_TOKEN</code> (copy it again from @BotFather), save, and reload this page.`,
      502
    );
  }
  const username: string = me.result.username;

  // 2. Point the webhook at this Worker — skipped when it is already exactly right.
  const webhookUrl = `${origin}/webhook`;
  const secret = await expectedWebhookSecret(env);
  const marker = (await sha256Hex(`${webhookUrl}|${secret}|${ALLOWED_UPDATES.join(",")}`)).slice(0, 32);
  const info = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getWebhookInfo");
  const storedMarker = await env.PAPER_KV.get(WEBHOOK_MARKER_KEY);
  let webhookNote = "Webhook already connected.";

  if (!(info?.ok && info.result?.url === webhookUrl && storedMarker === marker)) {
    const set = await callTelegram(env.TELEGRAM_BOT_TOKEN, "setWebhook", {
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ALLOWED_UPDATES,
    });
    if (!set?.ok) {
      logger.error(`setup: setWebhook failed: ${set?.description}`);
      return errorPage(
        "Could not connect the webhook",
        `Telegram said: <code>${escapeHtml(String(set?.description || "no answer"))}</code>. Reload this page to try again.`,
        502
      );
    }
    const commands = await setBotCommands(env.TELEGRAM_BOT_TOKEN, logger);
    if (!commands.ok) logger.warn(`setup: setMyCommands failed: ${commands.description}`);
    await env.PAPER_KV.put(WEBHOOK_MARKER_KEY, marker);
    webhookNote = "Webhook connected and command menu published.";
    logger.info(`setup: webhook set to ${webhookUrl}`);
  }

  if ((await env.PAPER_KV.get(ORIGIN_KEY)) !== origin) await env.PAPER_KV.put(ORIGIN_KEY, origin);

  // Bots installed from the setup form: make sure the cron trigger exists (one-time).
  const cfConn = await loadCfConnection(env);
  if (cfConn) {
    const sched = await ensureSchedule(env.PAPER_KV, cfConn).catch(() => "failed" as const);
    if (sched === "failed") logger.warn("setup: could not check or set the cron trigger");
  }

  // 3. Owner already claimed: nothing secret to show.
  const settings = await loadSettings(env);
  const botLink = `https://t.me/${encodeURIComponent(username)}`;
  if (envOwnerId(env) !== undefined) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 Locked to your Telegram ID</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> · ${escapeHtml(webhookNote)}</p>
       <p>Open the bot and send <b>/start</b>. It answers only the Telegram account set in <code>OWNER_ID</code>; no claim step is needed.</p>
       <a class="btn" href="${botLink}">Open in Telegram</a>`
    );
  }
  if (hasOwner(env, settings)) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 ${BOT_NAME} is set up</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> · ${escapeHtml(webhookNote)}</p>
       <p>This bot already has an owner. Change the field, delivery or daily time with <code>/settings</code> in the bot.</p>
       <a class="btn" href="${botLink}">Open @${escapeHtml(username)}</a>`
    );
  }

  // 4. No owner yet: one-time claim link (valid about an hour, single use).
  const claim = await getOrCreateClaimCode(env);
  const claimLink = `${botLink}?start=claim_${encodeURIComponent(claim.code)}`;
  const minutes = Math.max(1, Math.round((claim.expiresAt - Date.now()) / 60000));
  return page(
    "Claim your bot",
    `<h1>Almost done \u{1F389}</h1>
     <p class="ok">\u2713 Bot <b>@${escapeHtml(username)}</b> found · ${escapeHtml(webhookNote)}</p>
     <ol>
       <li>Tap the button to open the bot in Telegram, then tap <b>Start</b>. That makes you its owner.</li>
       <li>Answer three quick questions with buttons: your field, where papers go, and the daily time.</li>
     </ol>
     <a class="btn" href="${claimLink}">Open in Telegram</a>
     <p class="muted">The link works once and expires in about ${minutes} min. Whoever opens it first becomes the owner, so do it now and don't share this page.
     If the button doesn't open Telegram, send this to @${escapeHtml(username)}: <code>/start claim_${escapeHtml(claim.code)}</code></p>`
  );
}
