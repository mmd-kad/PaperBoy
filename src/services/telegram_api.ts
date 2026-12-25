// Thin wrappers around the Telegram Bot API used by the handlers and setup page.

import { Env, TelegramMessage, TelegramResponse } from "../types";
import { truncateForTelegram, sleep, Logger } from "../utils/helpers";
import { TELEGRAM_MAX_LENGTH } from "../../config/keywords";

export const TELEGRAM_API_BASE = "https://api.telegram.org/bot";

export type InlineKeyboard = {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
};

/** Generic Bot API call. Never throws: network errors come back as ok=false. */
export async function callTelegram(token: string, method: string, body?: unknown): Promise<any> {
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    return await response.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}

export async function sendTelegramMessage(
  token: string,
  chatId: string | number,
  text: string,
  logger: Logger,
  replyMarkup?: InlineKeyboard,
  opts: { silent?: boolean } = {}
): Promise<TelegramResponse> {
  const url = `${TELEGRAM_API_BASE}${token}/sendMessage`;

  // Truncate if needed
  const finalText = truncateForTelegram(text, TELEGRAM_MAX_LENGTH);

  const payload: TelegramMessage = {
    chat_id: chatId,
    text: finalText,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) (payload as any).reply_markup = replyMarkup;
  // Arrives without a sound or vibration (it still shows up as unread).
  if (opts.silent) (payload as any).disable_notification = true;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const result: TelegramResponse = await response.json();

    if (!result.ok) {
      if (result.parameters?.retry_after) {
        logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
        await sleep(result.parameters.retry_after * 1000);
        // Retry once
        return sendTelegramMessage(token, chatId, text, logger, replyMarkup, opts);
      }
      logger.error(`Telegram send failed: ${result.description}`);
    }

    return result;
  } catch (e) {
    // Never let a Telegram/network outage throw out of here: callers such as the
    // /scan and /recent handlers would abort mid-run and leave the user with no reply.
    logger.error(`Telegram request error: ${e}`);
    return { ok: false, description: String(e) };
  }
}

export async function answerCallbackQuery(env: Env, callbackId: string, text: string, logger: Logger): Promise<void> {
  try {
    await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackId, text }),
    });
  } catch (e) {
    logger.error(`answerCallbackQuery failed: ${e}`);
  }
}

/** Edit a bot message in place (review cards, settings menus). */
export async function editMessage(
  env: Env,
  chatId: number,
  messageId: number,
  html: string,
  keyboard: InlineKeyboard | undefined,
  logger: Logger
): Promise<void> {
  try {
    const body: any = {
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    };
    if (keyboard) body.reply_markup = keyboard;
    const response = await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result: any = await response.json();
    if (!result.ok && !String(result.description || "").includes("not modified")) {
      logger.error(`editMessageText failed: ${result.description}`);
    }
  } catch (e) {
    logger.error(`editMessageText error: ${e}`);
  }
}


/**
 * Send a file as a Telegram document. Returns whether Telegram accepted it, so callers
 * (the pre-update backup) can wait for a confirmed delivery. Never throws.
 */
export async function sendTelegramDocument(
  token: string,
  chatId: string | number,
  filename: string,
  content: string,
  caption: string,
  mimeType = "application/json"
): Promise<{ ok: boolean; description?: string }> {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("document", new Blob([content], { type: mimeType }) as any, filename);
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendDocument`, { method: "POST", body: form });
    const result: any = await response.json().catch(() => null);
    if (result?.ok) return { ok: true };
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    return { ok: false, description: "network error" };
  }
}

/** Send a PNG picture with an HTML caption (the venue histogram). Never throws. */
export async function sendTelegramPhoto(
  token: string,
  chatId: string | number,
  png: Uint8Array,
  caption: string,
  opts: { silent?: boolean } = {}
): Promise<{ ok: boolean; description?: string }> {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (opts.silent) form.append("disable_notification", "true");
    form.append("caption", caption.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([png as any], { type: "image/png" }) as any, "paperboy-stats.png");
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendPhoto`, { method: "POST", body: form });
    const result: any = await response.json().catch(() => null);
    if (result?.ok) return { ok: true };
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch {
    return { ok: false, description: "network error" };
  }
}

/**
 * Send a rich message (Bot API 10.1+ sendRichMessage): GitHub-flavored
 * Markdown with headings, tables and collapsible <details>, up to 32,768
 * characters. Never throws; ok=false means the caller should fall back to a
 * plain message (older clients / a format Telegram rejects).
 */
export async function sendTelegramRichMessage(
  token: string,
  chatId: string | number,
  markdown: string,
  logger: Logger,
  opts: { silent?: boolean; replyMarkup?: InlineKeyboard } = {}
): Promise<{ ok: boolean; description?: string; messageId?: number }> {
  const body: any = { chat_id: chatId, rich_message: { markdown } };
  if (opts.silent) body.disable_notification = true;
  if (opts.replyMarkup) body.reply_markup = opts.replyMarkup;
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendRichMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result: any = await response.json().catch(() => null);
    if (result?.ok) return { ok: true, messageId: result.result?.message_id };
    if (result?.parameters?.retry_after) {
      logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
      await sleep(result.parameters.retry_after * 1000);
      const retry = await fetch(`${TELEGRAM_API_BASE}${token}/sendRichMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const retryResult: any = await retry.json().catch(() => null);
      if (retryResult?.ok) return { ok: true, messageId: retryResult.result?.message_id };
      return { ok: false, description: String(retryResult?.description || `HTTP ${retry.status}`).slice(0, 200) };
    }
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    logger.error(`sendRichMessage error: ${e}`);
    return { ok: false, description: "network error" };
  }
}

/** Replace only the inline keyboard under a message (the ➕ paper menu). */
export async function editReplyMarkup(
  env: Env,
  chatId: number | string,
  messageId: number,
  keyboard: InlineKeyboard,
  logger: Logger
): Promise<void> {
  const result = await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: keyboard,
  });
  if (!result?.ok && !String(result?.description || "").includes("not modified")) {
    logger.error(`editMessageReplyMarkup failed: ${result?.description}`);
  }
}

/** Download a file the user sent (getFile → file URL) as text; null on any failure. */
export async function downloadTelegramFileText(token: string, fileId: string): Promise<string | null> {
  try {
    const info: any = await callTelegram(token, "getFile", { file_id: fileId });
    if (!info?.ok || !info.result?.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Edit a message into a rich message (the read-now pager: one message,
 * page buttons swap its contents). "message is not modified" counts as ok.
 * Never throws.
 */
export async function editTelegramRichMessage(
  token: string,
  chatId: string | number,
  messageId: number,
  markdown: string,
  logger: Logger,
  replyMarkup?: InlineKeyboard
): Promise<{ ok: boolean; description?: string }> {
  const body: any = { chat_id: chatId, message_id: messageId, rich_message: { markdown } };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result: any = await response.json().catch(() => null);
    if (result?.ok || String(result?.description || "").includes("not modified")) return { ok: true };
    if (result?.parameters?.retry_after) {
      logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
      await sleep(result.parameters.retry_after * 1000);
      return editTelegramRichMessage(token, chatId, messageId, markdown, logger, replyMarkup);
    }
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    logger.error(`editMessageText (rich) error: ${e}`);
    return { ok: false, description: "network error" };
  }
}

/** Edit a message into classic HTML text (pager fallback). Never throws. */
export async function editTelegramMessage(
  token: string,
  chatId: string | number,
  messageId: number,
  html: string,
  logger: Logger,
  replyMarkup?: InlineKeyboard
): Promise<{ ok: boolean; description?: string }> {
  const body: any = {
    chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result: any = await response.json().catch(() => null);
    if (result?.ok || String(result?.description || "").includes("not modified")) return { ok: true };
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    logger.error(`editMessageText error: ${e}`);
    return { ok: false, description: "network error" };
  }
}
