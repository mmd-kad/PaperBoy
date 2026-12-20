// Telegram side of backups: /backup, Settings → Backup & restore, the automatic backup
// before every update, and restoring by sending the backup file back.

import { Env } from "../types";
import { Logger, escapeHtml } from "../utils/helpers";
import {
  sendTelegramMessage,
  sendTelegramDocument,
  downloadTelegramFileText,
  answerCallbackQuery,
  editMessage,
  InlineKeyboard,
} from "../services/telegram_api";
import {
  buildBackup,
  backupFileName,
  backupText,
  parseBackup,
  restoreBackup,
  summarizeBackup,
  Backup,
  BACKUP_PENDING_KEY,
  RESTORE_MAX_BYTES,
} from "../services/backup";
import { loadCfConnection } from "../services/cf_update";
import { loadConnection } from "../services/update";

export function backupMenuScreen(): { text: string; keyboard: InlineKeyboard } {
  return {
    text:
      "<b>Backup &amp; restore</b>\n\n" +
      "A backup is one small file with your settings, your topic list (including phrases learned from /review), the review queue and your \u{1F44D}/\u{1F44E} tally. " +
      "It never contains tokens or keys.\n\n" +
      "I also send one automatically before every update.\n\n" +
      "<b>To restore:</b> send a backup file (<code>paperboy-backup-….json</code>) back to me in this chat. I'll show what's in it before changing anything.",
    keyboard: {
      inline_keyboard: [
        [{ text: "\u{1F4E6} Send me a backup", callback_data: "b|send" }],
        [{ text: "\u2B05 Settings", callback_data: "s|m|menu" }],
      ],
    },
  };
}

/**
 * Build and send a backup file. Returns ok only when Telegram confirmed the document,
 * which is what the update waits for.
 */
export async function sendBackup(
  env: Env,
  chatId: number,
  logger: Logger,
  why: "manual" | "update" = "manual",
  targetVersion?: string
): Promise<{ ok: boolean; description?: string }> {
  let backup: Backup;
  try {
    backup = await buildBackup(env);
  } catch (e) {
    logger.error("backup: could not read storage");
    return { ok: false, description: "could not read storage" };
  }
  const caption =
    why === "update"
      ? `\u{1F4E6} <b>Backup before updating${targetVersion ? ` to ${escapeHtml(targetVersion)}` : ""}.</b> Keep it: if anything goes wrong, send this file back to me to restore.`
      : "\u{1F4E6} <b>Your Paperboy backup.</b> Send this file back to me any time to restore it. It contains no tokens or keys.";
  const sent = await sendTelegramDocument(env.TELEGRAM_BOT_TOKEN, chatId, backupFileName(backup), backupText(backup), caption);
  if (!sent.ok) logger.warn(`backup: sendDocument failed: ${sent.description}`);
  else logger.info(`backup sent (${why})`);
  return sent;
}

function restoreSummaryText(b: Backup): string {
  const s = summarizeBackup(b);
  const lines = [
    "<b>Restore this backup?</b>",
    "",
    `Made by Paperboy ${escapeHtml(s.botVersion)}${s.createdAt ? ` on ${escapeHtml(s.createdAt.slice(0, 10))}` : ""}.`,
    `• Settings: ${s.settingsCount} (delivery, schedule, papers per delivery, updates)`,
  ];
  if (s.topicTerms !== undefined) lines.push(`• Topic list: ${s.topicTerms} keywords and topics — replaces your current list`);
  if (s.hasReview) lines.push("• Review queue");
  if (s.hasFeedback) lines.push("• \u{1F44D}/\u{1F44E} tally");
  lines.push("", "Your owner, tokens and keys stay exactly as they are now.");
  return lines.join("\n");
}

/** A .json document arrived: validate it and ask before restoring. */
export async function handleBackupDocument(env: Env, chatId: number, doc: any, logger: Logger): Promise<void> {
  if (doc.file_size && doc.file_size > RESTORE_MAX_BYTES) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "That file is too large to be a Paperboy backup. Nothing was changed.", logger);
    return;
  }
  const text = await downloadTelegramFileText(env.TELEGRAM_BOT_TOKEN, doc.file_id);
  if (text === null) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "I couldn't download that file from Telegram. Nothing was changed.", logger);
    return;
  }
  const parsed = parseBackup(text);
  if (!parsed.ok) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `\u274C ${escapeHtml(parsed.reason)} Nothing was changed.`, logger);
    return;
  }
  await env.PAPER_KV.put(BACKUP_PENDING_KEY, JSON.stringify(parsed.backup), { expirationTtl: 900 });
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, restoreSummaryText(parsed.backup), logger, {
    inline_keyboard: [[{ text: "\u267B\uFE0F Restore", callback_data: "b|ok" }, { text: "Cancel", callback_data: "b|no" }]],
  });
}

/** Buttons whose callback_data starts with "b|". The caller has checked the owner. */
export async function handleBackupCallback(env: Env, query: any, parts: string[], logger: Logger): Promise<Response> {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  if (!chatId) {
    await answerCallbackQuery(env, query.id, "That message is too old.", logger);
    return new Response("OK");
  }
  const action = parts[1];
  if (action === "menu") {
    await answerCallbackQuery(env, query.id, "", logger);
    const s = backupMenuScreen();
    if (messageId) await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, s.text, logger, s.keyboard);
  } else if (action === "send") {
    await answerCallbackQuery(env, query.id, "Preparing…", logger);
    const r = await sendBackup(env, chatId, logger, "manual");
    if (!r.ok) await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "I couldn't send the backup just now. Try again in a minute.", logger);
  } else if (action === "ok") {
    const raw = await env.PAPER_KV.get(BACKUP_PENDING_KEY);
    const parsed = raw ? parseBackup(raw) : null;
    if (!parsed || !parsed.ok) {
      await answerCallbackQuery(env, query.id, "Too late — send the file again.", logger);
      return new Response("OK");
    }
    await answerCallbackQuery(env, query.id, "Restoring…", logger);
    await restoreBackup(env, parsed.backup, {
      cloudflare: !!(await loadCfConnection(env)),
      github: !!(await loadConnection(env)),
    });
    await env.PAPER_KV.delete(BACKUP_PENDING_KEY);
    const done = "\u2705 <b>Backup restored.</b> Check it with /settings.";
    if (messageId) await editMessage(env, chatId, messageId, done, undefined, logger);
    else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, done, logger);
    logger.info("backup restored");
  } else if (action === "no") {
    await env.PAPER_KV.delete(BACKUP_PENDING_KEY);
    await answerCallbackQuery(env, query.id, "Cancelled", logger);
    if (messageId) await editMessage(env, chatId, messageId, "Cancelled. Nothing was changed.", undefined, logger);
  } else {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  }
  return new Response("OK");
}
