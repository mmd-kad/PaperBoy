// Telegram side of one-click updates: /update, /version, the "Check for updates"
// button, connecting GitHub by pasting a token, and the update run itself.

import { Env } from "../types";
import { Logger, escapeHtml } from "../utils/helpers";
import { sendTelegramMessage, editMessage, answerCallbackQuery, callTelegram, InlineKeyboard } from "../services/telegram_api";
import { Settings, updateSettings } from "../services/settings";
import { VERSION } from "../version";
import {
  VersionInfo,
  fetchLatestVersion,
  isNewer,
  upstreamOf,
  loadConnection,
  saveConnection,
  deleteConnection,
  discoverRepos,
  checkWriteAccess,
  applyUpdate,
  setPendingUpdate,
  loadPending,
  decidePending,
  shouldNotify,
  markNotified,
  tokenCreationUrl,
  looksLikeGitHubToken,
  redactSecrets,
  UPDATE_PENDING_KEY,
  REPO_CHOICES_KEY,
} from "../services/update";

export function updateAvailableScreen(info: VersionInfo): { text: string; keyboard: InlineKeyboard } {
  let text = `\u{1F195} <b>Paper Sift ${escapeHtml(info.version)} is available</b> (you have ${escapeHtml(VERSION)})`;
  if (info.notes.length) text += "\n\n" + info.notes.map(n => "• " + escapeHtml(n)).join("\n");
  if (info.wrangler_changes?.length) {
    text +=
      "\n\n<b>One manual step after updating</b> (Cloudflare dashboard → your Worker → Settings):\n" +
      info.wrangler_changes.map(n => "• " + escapeHtml(n)).join("\n");
  }
  return {
    text,
    keyboard: {
      inline_keyboard: [
        [{ text: "\u2B06\uFE0F Update now", callback_data: "u|go" }],
        [{ text: "Later", callback_data: "u|later" }],
      ],
    },
  };
}

export function versionText(env: Env): string {
  const { repo, branch } = upstreamOf(env);
  return `Paper Sift <b>${escapeHtml(VERSION)}</b>\nUpdates come from github.com/${escapeHtml(repo)} (${escapeHtml(branch)}).\nUse /update to check for a newer version.`;
}

export function connectScreen(): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      "<b>Connect GitHub once so I can update myself</b>\n\n" +
      "When you deployed me, Cloudflare put a copy of my code in your GitHub account and redeploys me whenever that copy changes. " +
      "To update, I write the new version into that copy. For that I need a GitHub token that can only touch that one repository.\n\n" +
      "1. Tap <b>Create token</b> (name, permission and 1-year expiry are already filled in).\n" +
      "2. Under <b>Repository access</b> choose <b>Only select repositories</b> and pick your Paper Sift repository.\n" +
      "3. Tap <b>Generate token</b>, copy it and paste it here.\n\n" +
      "I delete your message right away and keep the token only in your own Cloudflare storage. You can disconnect any time in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on GitHub", url: tokenCreationUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }],
      ],
    },
  };
}

async function send(env: Env, chatId: number, text: string, logger: Logger, keyboard?: InlineKeyboard): Promise<void> {
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, text, logger, keyboard);
}

/** /update and the "Check for updates" button. */
export async function showUpdateCheck(env: Env, chatId: number, logger: Logger, edit?: { messageId: number }): Promise<void> {
  const info = await fetchLatestVersion(env);
  let screen: { text: string; keyboard?: InlineKeyboard };
  if (!info) {
    screen = { text: "I couldn't reach the update server just now. Try /update again in a few minutes." };
  } else if (!isNewer(info.version)) {
    screen = { text: `\u2705 You're on the latest version (<b>${escapeHtml(VERSION)}</b>).` };
  } else {
    screen = updateAvailableScreen(info);
    await markNotified(env, info.version);
  }
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await send(env, chatId, screen.text, logger, screen.keyboard);
}

/** Daily, from the scheduled run: tell the owner once per new version. */
export async function notifyIfUpdateAvailable(env: Env, chatId: number | undefined, logger: Logger): Promise<void> {
  if (!chatId) return;
  const info = await fetchLatestVersion(env);
  if (!(await shouldNotify(env, info))) return;
  const screen = updateAvailableScreen(info!);
  await send(env, chatId, screen.text, logger, screen.keyboard);
  await markNotified(env, info!.version);
  logger.info(`update notice sent for ${info!.version}`);
}

/** After a redeploy: say "now running vX" once; if it never arrives, explain once. */
export async function checkPendingUpdate(env: Env, logger: Logger, now: number = Date.now()): Promise<void> {
  const pending = await loadPending(env);
  const action = decidePending(pending, VERSION, now);
  if (action.kind === "none") return;
  if (action.kind === "confirm") {
    await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
    await send(env, action.pending.chatId, `\u2705 Paper Sift is now running <b>${escapeHtml(VERSION)}</b>.`, logger);
  } else if (action.kind === "hint") {
    await setPendingUpdate(env, { ...action.pending, hinted: true });
    await send(
      env,
      action.pending.chatId,
      `I'm still running ${escapeHtml(VERSION)}, although version ${escapeHtml(action.pending.target)} was written to your GitHub repository.\n\n` +
        "If you set me up with the Deploy to Cloudflare button, check Cloudflare → Workers &amp; Pages → your Worker → <b>Deployments</b> for a failed build.\n" +
        "If you set me up from a terminal, your Worker isn't linked to GitHub: run <code>git pull &amp;&amp; npm run deploy</code> in your copy, " +
        "or link the repository under your Worker's Settings → Build.",
      logger
    );
  } else {
    await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
  }
}

async function runUpdate(env: Env, chatId: number, logger: Logger): Promise<void> {
  const conn = await loadConnection(env);
  if (!conn) {
    await updateSettings(env, { awaiting: "github_token" });
    const s = connectScreen();
    await send(env, chatId, s.text, logger, s.keyboard);
    return;
  }
  await send(env, chatId, "\u23F3 Updating… this takes a few seconds.", logger);
  let result;
  try {
    result = await applyUpdate(env, conn);
  } catch (e) {
    logger.error(`update failed: ${redactSecrets(String(e))}`);
    result = { ok: false as const, code: "error" as const, detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env, { target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    let text =
      `\u2705 <b>Updated to ${escapeHtml(result.version)}</b> in your GitHub repository ` +
      `(${result.changed} changed, ${result.added} new, ${result.deleted} removed).\n\n` +
      "Cloudflare is rebuilding your bot; it takes a minute or two. I'll tell you when the new version is running.";
    if (result.wranglerChanges.length) {
      text += "\n\n<b>One manual step:</b>\n" + result.wranglerChanges.map(n => "• " + escapeHtml(n)).join("\n");
    }
    await send(env, chatId, text, logger);
    logger.info(`update committed: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages: Record<string, string> = {
    bad_token: "GitHub says the token has expired or was revoked. Tap Update now again to connect a new one.",
    no_access:
      "The token can't write to your repository. Create a new one with <b>Contents: Read and write</b> for your Paper Sift repository, then tap Update now again.",
    not_found: "I can't find your Paper Sift repository any more (renamed or deleted?). Tap Update now again to reconnect.",
    rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again later.",
    upstream: "I couldn't download the update from the Paper Sift repository. Try again later.",
    conflict: "Your repository changed while I was updating it. Nothing was overwritten; just tap Update now again.",
    up_to_date: `\u2705 Your repository already has the latest version. If I still say ${escapeHtml(VERSION)}, Cloudflare is probably still rebuilding.`,
    error: "Something went wrong while updating. Nothing was changed.",
  };
  if (result.code === "bad_token" || result.code === "not_found") {
    if (conn.source === "kv") await deleteConnection(env);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send(env, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`update not applied: ${result.code}`);
}

/** The owner pasted a token. Delete it first, then validate and store. */
export async function handleTokenMessage(env: Env, message: any, logger: Logger): Promise<void> {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });

  if (!looksLikeGitHubToken(token)) {
    await send(env, chatId, "That doesn't look like a GitHub token (they start with <code>github_pat_</code>). Paste it again, or tap Cancel.", logger);
    return;
  }
  const found = await discoverRepos(token);
  if (!found.ok) {
    const why: Record<string, string> = {
      bad_token: "GitHub didn't accept that token. Check you copied all of it, or create a new one.",
      rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
      none_found:
        "That token can't see a Paper Sift repository. When creating it, choose <b>Only select repositories</b> and pick the repository Cloudflare created for your bot.",
      error: "I couldn't talk to GitHub just now. Try again in a few minutes.",
    };
    await send(env, chatId, why[found.code] || why.error, logger);
    return;
  }
  if (found.repos.length > 1) {
    // Remember the token briefly while the owner picks; callback data holds only an index.
    await env.PAPER_KV.put(REPO_CHOICES_KEY, JSON.stringify({ token, repos: found.repos }), { expirationTtl: 600 });
    await send(env, chatId, "Which repository is this bot's code?", logger, {
      inline_keyboard: [
        ...found.repos.map((r, i) => [{ text: r, callback_data: `u|repo|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }],
      ],
    });
    return;
  }
  await finishConnect(env, chatId, token, found.repos[0], logger);
}

async function finishConnect(env: Env, chatId: number, token: string, repo: string, logger: Logger): Promise<void> {
  const write = await checkWriteAccess(token, repo);
  if (write !== "ok") {
    const why =
      write === "bad_token"
        ? "GitHub didn't accept that token."
        : write === "rate_limited"
          ? "GitHub is rate limiting requests right now. Try again in an hour."
          : `The token can read <b>${escapeHtml(repo)}</b> but can't write to it. Create one with <b>Contents: Read and write</b> and paste it again.`;
    await send(env, chatId, why, logger);
    return;
  }
  await saveConnection(env, token, repo);
  await env.PAPER_KV.delete(REPO_CHOICES_KEY);
  await updateSettings(env, { awaiting: undefined });
  await send(env, chatId, `\u{1F517} Connected to <b>${escapeHtml(repo)}</b>.`, logger);
  logger.info("GitHub connected for updates");
  await runUpdate(env, chatId, logger);
}

/** Buttons whose callback_data starts with "u|". The caller has checked the owner. */
export async function handleUpdateCallback(env: Env, query: any, parts: string[], settings: Settings, logger: Logger): Promise<Response> {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  if (!chatId) {
    await answerCallbackQuery(env, query.id, "That message is too old.", logger);
    return new Response("OK");
  }

  if (action === "check") {
    await answerCallbackQuery(env, query.id, "Checking…", logger);
    await showUpdateCheck(env, chatId, logger, messageId ? { messageId } : undefined);
  } else if (action === "go") {
    await answerCallbackQuery(env, query.id, "", logger);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await runUpdate(env, chatId, logger);
  } else if (action === "later") {
    await answerCallbackQuery(env, query.id, "OK — /update any time.", logger);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } else if (action === "cancel") {
    await env.PAPER_KV.delete(REPO_CHOICES_KEY);
    if (settings.awaiting === "github_token") await updateSettings(env, { awaiting: undefined });
    await answerCallbackQuery(env, query.id, "Cancelled", logger);
    if (messageId) await editMessage(env, chatId, messageId, "Cancelled. Use /update when you want to try again.", undefined, logger);
  } else if (action === "repo") {
    const raw = await env.PAPER_KV.get(REPO_CHOICES_KEY);
    const choice = raw ? JSON.parse(raw) : null;
    const repo = choice?.repos?.[Number(parts[2])];
    await answerCallbackQuery(env, query.id, repo ? "" : "Too late — paste the token again.", logger);
    if (repo && typeof choice.token === "string") await finishConnect(env, chatId, choice.token, repo, logger);
  } else if (action === "disconnect") {
    const conn = await loadConnection(env);
    await deleteConnection(env);
    await answerCallbackQuery(env, query.id, "Disconnected", logger);
    const note =
      conn?.source === "env"
        ? "The token comes from the GITHUB_TOKEN secret; remove it in the Cloudflare dashboard to disconnect fully."
        : "GitHub disconnected. I deleted the token from storage; you can also delete it on GitHub (Settings → Developer settings → Personal access tokens).";
    await send(env, chatId, note, logger);
  } else {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  }
  return new Response("OK");
}

/** Extra lines for the /settings menu. */
export async function updateMenuRows(env: Env): Promise<InlineKeyboard["inline_keyboard"]> {
  const rows: InlineKeyboard["inline_keyboard"] = [[{ text: "\u2B06\uFE0F Check for updates", callback_data: "u|check" }]];
  if (await loadConnection(env)) rows.push([{ text: "Disconnect GitHub", callback_data: "u|disconnect" }]);
  return rows;
}
