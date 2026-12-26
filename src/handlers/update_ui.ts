// Telegram side of one-click updates: /update, /version, the "Check for updates"
// button, connecting GitHub by pasting a token, and the update run itself.

import { Env } from "../types";
import { Logger, escapeHtml } from "../utils/helpers";
import { sendTelegramMessage, editMessage, answerCallbackQuery, callTelegram, InlineKeyboard } from "../services/telegram_api";
import { Settings, UpdateMethod, updateSettings, loadSettings, ORIGIN_KEY } from "../services/settings";
import { BOT_NAME } from "../brand";
import {
  loadCfConnection,
  saveCfConnection,
  deleteCfConnection,
  forgetCfToken,
  discoverCfTarget,
  applyCloudflareUpdate,
  rollbackCloudflare,
  cloudflareTokenUrl,
  looksLikeCloudflareToken,
  manualWorkerUrl,
  CF_CHOICES_KEY,
} from "../services/cf_update";
import { VERSION } from "../version";
import { adoptAiModels } from "../services/ai_rescue";
import { sendBackup } from "./backup_ui";
import { BOT_COMMANDS } from "../bot_wiring";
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

/** Remembered after a Cloudflare-key update so "Undo update" can go back (7 days). */
export const UNDO_KEY = "update:undo";
export const UNDO_TTL_SECONDS = 7 * 86400;
export interface UndoRecord {
  versionId: string;
  from: string;
  to: string;
  at: number;
}

export async function loadUndo(env: Env, now: number = Date.now()): Promise<UndoRecord | null> {
  const raw = await env.PAPER_KV.get(UNDO_KEY);
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (typeof r?.versionId === "string" && typeof r?.from === "string" && typeof r?.to === "string" && now - Number(r.at) < UNDO_TTL_SECONDS * 1000) return r;
  } catch {
    // fall through
  }
  return null;
}

function undoButton(u: UndoRecord): InlineKeyboard["inline_keyboard"][number] {
  return [{ text: `\u21A9\uFE0F Undo update (back to ${u.from})`, callback_data: "u|undo" }];
}

export function updateAvailableScreen(info: VersionInfo, method: UpdateMethod = "github"): { text: string; keyboard: InlineKeyboard } {
  let text = `\u{1F195} <b>${BOT_NAME} ${escapeHtml(info.version)} is available</b> (you have ${escapeHtml(VERSION)})`;
  if (info.notes.length) text += "\n\n" + info.notes.map(n => "• " + escapeHtml(n)).join("\n");
  if (info.wrangler_changes?.length) {
    text +=
      "\n\n<b>One manual step after updating</b> (Cloudflare dashboard → your Worker → Settings):\n" +
      info.wrangler_changes.map(n => "• " + escapeHtml(n)).join("\n");
  }
  if (method === "notify") {
    return {
      text,
      keyboard: {
        inline_keyboard: [
          [{ text: "How to update", callback_data: "u|manual" }],
          [{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }],
          [{ text: "Later", callback_data: "u|later" }],
        ],
      },
    };
  }
  text += "\n\n<i>Nothing changes until you tap Update now. I'll send you a backup file first.</i>";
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

/** The method in effect: the owner's choice, else whatever is already connected, else notify-only. */
export async function effectiveUpdateMethod(env: Env, settings?: Settings): Promise<UpdateMethod> {
  const s = settings ?? (await loadSettings(env));
  if (s.updateMethod) return s.updateMethod;
  if (await loadCfConnection(env)) return "cloudflare";
  if (await loadConnection(env)) return "github";
  return "notify";
}

export function methodLabel(m: UpdateMethod): string {
  return m === "cloudflare" ? "one tap (Cloudflare key)" : m === "github" ? "one tap (GitHub)" : "tell me only";
}

export function methodScreen(current: UpdateMethod): { text: string; keyboard: InlineKeyboard } {
  const mark = (m: UpdateMethod) => (m === current ? "\u2705 " : "");
  return {
    text:
      "<b>How should I install updates?</b>\n\n" +
      "<b>Cloudflare key</b> (recommended): the token from the setup page, or a new one pasted here once. Every update is one tap. No GitHub needed.\n\n" +
      "<b>GitHub</b> (developers): if your Worker is built from your own GitHub repository (Worker → Settings → Build). Needs a GitHub token for that one repository.\n\n" +
      "<b>Just tell me</b>: no keys at all. I only tell you when there's a new version and show you the manual steps.\n\n" +
      `Now: <b>${escapeHtml(methodLabel(current))}</b>`,
    keyboard: {
      inline_keyboard: [
        [{ text: mark("cloudflare") + "Cloudflare key (recommended)", callback_data: "u|m|cloudflare" }],
        [{ text: mark("github") + "GitHub (developers)", callback_data: "u|m|github" }],
        [{ text: mark("notify") + "Just tell me", callback_data: "u|m|notify" }],
      ],
    },
  };
}

export function cloudflareConnectScreen(): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      "<b>Create a Cloudflare key once so I can update myself</b>\n\n" +
      "1. Tap <b>Create key on Cloudflare</b> (you may need to log in). The permissions (<b>Workers Scripts: Edit</b>, <b>Account Settings: Read</b>) and the name are already filled in.\n" +
      "2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n" +
      "3. Copy the token and paste it here. That's the only time: after this, every update is one tap.\n\n" +
      "If the page opens empty: <b>Create Token → Edit Cloudflare Workers</b> template also works.\n\n" +
      "The key can edit your Workers, nothing else. I delete your message right away and keep the key only in your own Cloudflare storage. " +
      "Revoke it any time on that same Cloudflare page, or tap Disconnect in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create key on Cloudflare", url: cloudflareTokenUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }],
      ],
    },
  };
}

export function manualStepsText(env: Env): string {
  return (
    "<b>Updating by hand</b>\n\n" +
    "<b>No terminal (works for everyone):</b>\n" +
    `1. Open <a href="${manualWorkerUrl(env)}">update/worker.js</a> and tap <b>Copy raw file</b>.\n` +
    "2. Cloudflare dashboard → <b>Workers &amp; Pages</b> → your bot's Worker → <b>Edit code</b>.\n" +
    "3. Select everything in the editor, paste, and tap <b>Deploy</b>.\n" +
    "Your settings, keys and stored topics stay; they live outside the code.\n" +
    "<b>Terminal setup (developers):</b> <code>git pull &amp;&amp; npm run deploy</code> in your copy."
  );
}

export function versionText(env: Env): string {
  const { repo, branch } = upstreamOf(env);
  return `${BOT_NAME} <b>${escapeHtml(VERSION)}</b>\nUpdates come from github.com/${escapeHtml(repo)} (${escapeHtml(branch)}).\nUse /update to check for a newer version.`;
}

export function connectScreen(): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      "<b>Connect GitHub once so I can update myself</b>\n\n" +
      "If your Worker is built from your own GitHub repository (Worker → Settings → Build), Cloudflare redeploys me whenever that repository changes. " +
      "To update, I write the new version into that copy. For that I need a GitHub token that can only touch that one repository.\n\n" +
      "1. Tap <b>Create token</b> (name, permission and 1-year expiry are already filled in).\n" +
      "2. Under <b>Repository access</b> choose <b>Only select repositories</b> and pick your Paperboy repository.\n" +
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
  if (info?.aiModels) await adoptAiModels(env, info.aiModels).catch(() => undefined);
  let screen: { text: string; keyboard?: InlineKeyboard };
  if (!info) {
    screen = { text: "I couldn't reach the update server just now. Try /update again in a few minutes." };
  } else if (!isNewer(info.version)) {
    screen = { text: `\u2705 You're on the latest version (<b>${escapeHtml(VERSION)}</b>).` };
  } else {
    screen = updateAvailableScreen(info, await effectiveUpdateMethod(env));
    await markNotified(env, info.version);
  }
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await send(env, chatId, screen.text, logger, screen.keyboard);
}

/** Daily, from the scheduled run: tell the owner once per new version. */
export async function notifyIfUpdateAvailable(env: Env, chatId: number | undefined, logger: Logger): Promise<void> {
  const info = await fetchLatestVersion(env);
  // Adopt a published AI model chain even when no code update is pending:
  // this is how a renamed/removed Cloudflare model gets replaced in place.
  if (info?.aiModels) await adoptAiModels(env, info.aiModels).catch(() => undefined);
  if (!chatId) return;
  if (!(await shouldNotify(env, info))) return;
  const screen = updateAvailableScreen(info!, await effectiveUpdateMethod(env));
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
    // A new version may add commands (e.g. /backup); refresh the menu once.
    const cmds = await callTelegram(env.TELEGRAM_BOT_TOKEN, "setMyCommands", { commands: BOT_COMMANDS });
    if (!cmds?.ok) logger.warn("update: could not refresh the command menu");
    const undo = action.pending.method === "cloudflare" ? await loadUndo(env) : null;
    const canUndo = !!undo && undo.to === VERSION;
    await send(
      env,
      action.pending.chatId,
      `\u2705 ${BOT_NAME} is now running <b>${escapeHtml(VERSION)}</b>.` +
        (canUndo ? `\n\nSomething wrong? <b>Undo update</b> goes back to ${escapeHtml(undo!.from)} (available for 7 days, also in /settings). Your settings and topics aren't affected.` : ""),
      logger,
      canUndo ? { inline_keyboard: [undoButton(undo!)] } : undefined
    );
  } else if (action.kind === "hint" && action.pending.method === "cloudflare") {
    await setPendingUpdate(env, { ...action.pending, hinted: true });
    await send(
      env,
      action.pending.chatId,
      `I uploaded version ${escapeHtml(action.pending.target)}, but I'm still running ${escapeHtml(VERSION)}. ` +
        "Something may have redeployed the old code (for example a build from your GitHub copy). Tap /update to try again, or see the manual steps there.",
      logger
    );
  } else if (action.kind === "hint") {
    await setPendingUpdate(env, { ...action.pending, hinted: true });
    await send(
      env,
      action.pending.chatId,
      `I'm still running ${escapeHtml(VERSION)}, although version ${escapeHtml(action.pending.target)} was written to your GitHub repository.\n\n` +
        "If your Worker is built from that repository, check Cloudflare → Workers &amp; Pages → your Worker → <b>Deployments</b> for a failed build.\n" +
        "If you set me up from a terminal, your Worker isn't linked to GitHub: run <code>git pull &amp;&amp; npm run deploy</code> in your copy, " +
        "or link the repository under your Worker's Settings → Build.",
      logger
    );
  } else {
    await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
  }
}

/**
 * Before any update is applied: send the owner a backup file and wait for Telegram to
 * confirm it. If that fails, nothing is updated and the owner decides.
 */
async function backupBeforeUpdate(env: Env, chatId: number, logger: Logger): Promise<boolean> {
  const info = await fetchLatestVersion(env);
  const sent = await sendBackup(env, chatId, logger, "update", info?.version);
  if (sent.ok) return true;
  await send(env, chatId, "\u26A0\uFE0F I couldn't send you a backup file, so I didn't update anything.", logger, {
    inline_keyboard: [
      [{ text: "Try again", callback_data: "u|go" }],
      [{ text: "Update without backup", callback_data: "u|gonb" }],
      [{ text: "Later", callback_data: "u|later" }],
    ],
  });
  return false;
}

/** Only ever runs after the owner tapped Update now (or "Update without backup"). */
async function runUpdate(env: Env, chatId: number, logger: Logger, skipBackup = false): Promise<void> {
  const method = await effectiveUpdateMethod(env);
  if (method === "cloudflare") return runCloudflareUpdate(env, chatId, logger, skipBackup);
  if (method === "notify") {
    await send(env, chatId, manualStepsText(env), logger, {
      inline_keyboard: [[{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }]],
    });
    return;
  }
  const conn = await loadConnection(env);
  if (!conn) {
    await updateSettings(env, { awaiting: "github_token" });
    const s = connectScreen();
    await send(env, chatId, s.text, logger, s.keyboard);
    return;
  }
  if (!skipBackup && !(await backupBeforeUpdate(env, chatId, logger))) return;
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
      "The token can't write to your repository. Create a new one with <b>Contents: Read and write</b> for your Paperboy repository, then tap Update now again.",
    not_found: "I can't find your Paperboy repository any more (renamed or deleted?). Tap Update now again to reconnect.",
    rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again later.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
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

async function runCloudflareUpdate(env: Env, chatId: number, logger: Logger, skipBackup = false): Promise<void> {
  const conn = await loadCfConnection(env);
  if (!conn) {
    await updateSettings(env, { awaiting: "cloudflare_token" });
    const s = cloudflareConnectScreen();
    await send(env, chatId, s.text, logger, s.keyboard);
    return;
  }
  if (!skipBackup && !(await backupBeforeUpdate(env, chatId, logger))) return;
  await send(env, chatId, "\u23F3 Updating… this takes a few seconds.", logger);
  let result;
  try {
    result = await applyCloudflareUpdate(env, conn);
  } catch (e) {
    logger.error(`cloudflare update failed: ${redactSecrets(String(e))}`);
    result = { ok: false as const, code: "error" as const, detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env, { method: "cloudflare", target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    if (result.previousVersionId) {
      const undo: UndoRecord = { versionId: result.previousVersionId, from: VERSION, to: result.version, at: Date.now() };
      await env.PAPER_KV.put(UNDO_KEY, JSON.stringify(undo), { expirationTtl: UNDO_TTL_SECONDS });
    }
    await send(
      env,
      chatId,
      `\u2705 <b>Version ${escapeHtml(result.version)} is installed.</b> It takes effect within a few seconds; I'll confirm on my next message.` +
        (result.restoredCrons ? "\n<i>I also put your schedule back.</i>" : ""),
      logger
    );
    logger.info(`cloudflare update uploaded: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages: Record<string, string> = {
    bad_token: "Cloudflare didn't accept the key (expired or revoked?). Tap Update now again to paste a new one.",
    no_access: "The key isn't allowed to edit Workers. Create one with <b>Workers Scripts: Edit</b>, then tap Update now again.",
    not_found: "I can't find my Worker in your Cloudflare account any more (renamed?). Tap Update now again to reconnect.",
    not_this_bot: "The connected Worker doesn't look like this bot. Tap Update now again to reconnect.",
    rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again in a few minutes.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
    up_to_date: `\u2705 You're already on the latest version (<b>${escapeHtml(VERSION)}</b>).`,
    error: "Something went wrong while updating. Nothing was changed.",
  };
  if ((result.code === "bad_token" || result.code === "not_found" || result.code === "not_this_bot") && conn.source === "kv") {
    await deleteCfConnection(env);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send(env, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`cloudflare update not applied: ${result.code}`);
}

/** The owner pasted a Cloudflare key. Delete it first, then find this Worker and store. */
export async function handleCloudflareTokenMessage(env: Env, message: any, logger: Logger): Promise<void> {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });
  if (!looksLikeCloudflareToken(token)) {
    await send(env, chatId, "That doesn't look like a Cloudflare API token. Paste it again, or tap Cancel.", logger, {
      inline_keyboard: [[{ text: "Cancel", callback_data: "u|cancel" }]],
    });
    return;
  }
  const found = await discoverCfTarget(token, await env.PAPER_KV.get(ORIGIN_KEY));
  if (!found.ok) {
    const why: Record<string, string> = {
      bad_token: "Cloudflare didn't accept that key. Copy it again (it's shown only once; create a new one if needed).",
      no_access: "That key can't see your Workers. Create one with <b>Workers Scripts: Edit</b> and paste it again.",
      rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
      none_found: "That key can't see this bot's Worker. Make sure it covers the account the bot runs in, and paste it again.",
      not_found: "That key can't see this bot's Worker. Paste a key for the right account.",
      error: "I couldn't talk to Cloudflare just now. Try again in a few minutes.",
    };
    await send(env, chatId, why[found.code] || why.error, logger);
    return;
  }
  if ("choose" in found) {
    await env.PAPER_KV.put(CF_CHOICES_KEY, JSON.stringify({ token, choices: found.choose }), { expirationTtl: 600 });
    await send(env, chatId, "Which Worker is this bot?", logger, {
      inline_keyboard: [
        ...found.choose.map((c, i) => [{ text: c.label, callback_data: `u|cfw|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }],
      ],
    });
    return;
  }
  await finishCfConnect(env, chatId, token, found.accountId, found.scriptName, logger);
}

async function finishCfConnect(env: Env, chatId: number, token: string, accountId: string, scriptName: string, logger: Logger): Promise<void> {
  await saveCfConnection(env, { token, accountId, scriptName });
  await env.PAPER_KV.delete(CF_CHOICES_KEY);
  await updateSettings(env, { awaiting: undefined, updateMethod: "cloudflare" });
  await send(env, chatId, `\u{1F511} Connected to your Worker <b>${escapeHtml(scriptName)}</b>. Updates are now one tap.`, logger);
  logger.info("Cloudflare connected for updates");
  await offerUpdateIfAvailable(env, chatId, logger);
}

/** After connecting a key: if a newer version exists, ASK (never apply on its own). */
async function offerUpdateIfAvailable(env: Env, chatId: number, logger: Logger): Promise<void> {
  const info = await fetchLatestVersion(env);
  if (!info || !isNewer(info.version)) return;
  const screen = updateAvailableScreen(info, await effectiveUpdateMethod(env));
  await send(env, chatId, screen.text, logger, screen.keyboard);
  await markNotified(env, info.version);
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
        "That token can't see a Paperboy repository. When creating it, choose <b>Only select repositories</b> and pick the repository Cloudflare created for your bot.",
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
  await updateSettings(env, { awaiting: undefined, updateMethod: "github" });
  await send(env, chatId, `\u{1F517} Connected to <b>${escapeHtml(repo)}</b>. Updates are now one tap.`, logger);
  logger.info("GitHub connected for updates");
  await offerUpdateIfAvailable(env, chatId, logger);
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
  } else if (action === "gonb") {
    await answerCallbackQuery(env, query.id, "", logger);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await runUpdate(env, chatId, logger, true);
  } else if (action === "undo") {
    const undo = await loadUndo(env);
    await answerCallbackQuery(env, query.id, undo ? "" : "Undo is no longer available.", logger);
    if (undo) {
      await send(
        env,
        chatId,
        `<b>Go back to ${escapeHtml(undo.from)}?</b>\nOnly the program changes. Your settings, topics and papers stay as they are.`,
        logger,
        { inline_keyboard: [[{ text: "Yes, go back", callback_data: "u|undo2" }, { text: "Cancel", callback_data: "u|later" }]] }
      );
    }
  } else if (action === "undo2") {
    const undo = await loadUndo(env);
    const conn = await loadCfConnection(env);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    if (!undo || !conn) {
      await answerCallbackQuery(env, query.id, "", logger);
      await send(
        env,
        chatId,
        !undo
          ? "Undo is no longer available (it lasts 7 days after an update)."
          : "Undo needs the Cloudflare key, which isn't connected any more. Instead: Cloudflare dashboard → your Worker → <b>Deployments</b> → pick the earlier version → <b>Rollback</b>.",
        logger
      );
    } else {
      await answerCallbackQuery(env, query.id, "Going back…", logger);
      const r = await rollbackCloudflare(conn, undo.versionId, `Paperboy: undo update ${undo.to} -> ${undo.from}`);
      if (r.ok) {
        await env.PAPER_KV.delete(UNDO_KEY);
        await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
        await send(env, chatId, `\u21A9\uFE0F <b>Going back to ${escapeHtml(undo.from)}.</b> It takes effect within a few seconds. Your settings and topics weren't touched. /update shows the newer version whenever you want to try again.`, logger);
        logger.info(`update undone: ${undo.to} -> ${undo.from}`);
      } else {
        const why =
          r.code === "secret_changed"
            ? "Cloudflare won't go back because a secret changed since that version."
            : r.code === "no_access"
              ? "The key isn't allowed to change deployments (it needs <b>Workers Scripts: Edit</b>)."
              : "Cloudflare didn't accept it.";
        await send(
          env,
          chatId,
          `I couldn't undo the update. ${why}\nYou can do it by hand: Cloudflare dashboard → your Worker → <b>Deployments</b> → pick the earlier version → <b>Rollback</b>.`,
          logger
        );
        logger.warn(`undo failed: ${r.code}`);
      }
    }
  } else if (action === "later") {
    await answerCallbackQuery(env, query.id, "OK — /update any time.", logger);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } else if (action === "m" && !parts[2]) {
    await answerCallbackQuery(env, query.id, "", logger);
    const s = methodScreen(await effectiveUpdateMethod(env, settings));
    await send(env, chatId, s.text, logger, s.keyboard);
  } else if (action === "m") {
    const m = parts[2] as UpdateMethod;
    await answerCallbackQuery(env, query.id, "", logger);
    if (m === "cloudflare") {
      if (await loadCfConnection(env)) {
        await updateSettings(env, { updateMethod: "cloudflare", awaiting: undefined });
        await send(env, chatId, "\u2705 Updates: one tap with your Cloudflare key.", logger);
      } else {
        await updateSettings(env, { awaiting: "cloudflare_token" });
        const s = cloudflareConnectScreen();
        await send(env, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "github") {
      if (await loadConnection(env)) {
        await updateSettings(env, { updateMethod: "github", awaiting: undefined });
        await send(env, chatId, "\u2705 Updates: one tap through your GitHub copy.", logger);
      } else {
        await updateSettings(env, { awaiting: "github_token" });
        const s = connectScreen();
        await send(env, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "notify") {
      await updateSettings(env, { updateMethod: "notify", awaiting: undefined });
      await send(env, chatId, "\u2705 Updates: I'll just tell you when there's a new version.\n\n" + manualStepsText(env), logger);
    } else {
      await send(env, chatId, "Unknown choice.", logger);
    }
  } else if (action === "manual") {
    await answerCallbackQuery(env, query.id, "", logger);
    await send(env, chatId, manualStepsText(env), logger);
  } else if (action === "cfw") {
    const raw = await env.PAPER_KV.get(CF_CHOICES_KEY);
    let choice: any = null;
    try {
      choice = raw ? JSON.parse(raw) : null;
    } catch {
      choice = null;
    }
    const pick = choice?.choices?.[Number(parts[2])];
    await answerCallbackQuery(env, query.id, pick ? "" : "Too late — paste the key again.", logger);
    if (pick && typeof choice.token === "string") await finishCfConnect(env, chatId, choice.token, pick.accountId, pick.scriptName, logger);
  } else if (action === "cfdisconnect") {
    const result = await forgetCfToken(env);
    await updateSettings(env, { updateMethod: "notify" });
    await answerCallbackQuery(env, query.id, "Disconnected", logger);
    await send(
      env,
      chatId,
      result.secret === "failed"
        ? "I stopped using the Cloudflare key, but couldn't delete it from the Worker. Remove <code>CF_API_TOKEN</code> in Cloudflare → your Worker → Settings → Variables and Secrets."
        : "Cloudflare key forgotten; I'll just tell you about new versions. Also delete it on Cloudflare: My Profile → API Tokens → Paperboy → Delete.",
      logger
    );
  } else if (action === "cancel") {
    await env.PAPER_KV.delete(REPO_CHOICES_KEY);
    await env.PAPER_KV.delete(CF_CHOICES_KEY);
    if (settings.awaiting === "github_token" || settings.awaiting === "cloudflare_token") await updateSettings(env, { awaiting: undefined });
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
    if (settings.updateMethod === "github") await updateSettings(env, { updateMethod: "notify" });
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
  const method = await effectiveUpdateMethod(env);
  const rows: InlineKeyboard["inline_keyboard"] = [
    [{ text: "\u2B06\uFE0F Check for updates", callback_data: "u|check" }],
    [{ text: `Updates: ${methodLabel(method)}`, callback_data: "u|m" }],
  ];
  const undo = await loadUndo(env);
  if (undo && undo.to === VERSION) rows.push(undoButton(undo));
  if (await loadCfConnection(env)) rows.push([{ text: "Disconnect Cloudflare key", callback_data: "u|cfdisconnect" }]);
  if (await loadConnection(env)) rows.push([{ text: "Disconnect GitHub", callback_data: "u|disconnect" }]);
  return rows;
}
