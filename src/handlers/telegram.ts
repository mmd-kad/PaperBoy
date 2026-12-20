// Telegram Bot handler for manual triggers and message sending

import { Env, TelegramMessage, TelegramResponse, SourceRunStatus } from "../types";
import {
  truncateForTelegram,
  formatPaperMessage,
  sleep,
  Logger,
  getLastRun,
  getLastRunStatus,
  checkCooldown,
  verifyWebhookSecret,
  escapeHtml,
  batchMarkPaperSent,
} from "../utils/helpers";
import { TELEGRAM_MAX_LENGTH, MESSAGE_DELAY_MS, SCAN_COOLDOWN_SECONDS, REVIEW_LIST_CAP } from "../../config/keywords";
import {
  dayTag,
  shortCode,
  getReviewList,
  getFeedbackSummary,
  getFeedbackRecord,
  recordFeedback,
  getRunLogs,
  FeedbackRecord,
} from "../services/history";
import { buildReviewCard, extractCandidateTerms } from "../services/review";
import {
  parseTaxonomy,
  diffTaxonomy,
  validateImportedTaxonomy,
  loadTaxonomy,
  saveTaxonomy,
  addTerm,
  removeTerm,
  serializeTaxonomy,
  sectionCounts,
  orderedSectionNames,
  defaultTaxonomy,
} from "../services/taxonomy";

const TELEGRAM_API_BASE = "https://api.telegram.org/bot";

/**
 * Operators allowed to use commands and buttons, read from the
 * AUTHORIZED_USER_IDS variable (comma-separated numeric Telegram user IDs).
 * Fails closed: an empty or missing list authorises nobody.
 */
let warnedNoOperators = false;
export function parseAuthorizedUserIds(raw: string | undefined): number[] {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}
export function isAuthorizedUser(env: Env, userId: unknown, logger?: Logger): boolean {
  const ids = parseAuthorizedUserIds(env.AUTHORIZED_USER_IDS);
  if (ids.length === 0) {
    if (!warnedNoOperators) {
      logger?.warn("AUTHORIZED_USER_IDS is empty: every command is ignored until it is set");
      warnedNoOperators = true;
    }
    return false;
  }
  return typeof userId === "number" && ids.includes(userId);
}

interface BotCommand {
  command: string;
  description: string;
}

const BOT_COMMANDS: BotCommand[] = [
  { command: "scan", description: "Run a scan now — fetch and post new papers immediately" },
  { command: "review", description: "Review cards for papers scored 3.0–5.0 (👍 sends, 👎 keeps out)" },
  { command: "report", description: "Run history for the last N days (default 14)" },
  { command: "feedback", description: "👍/👎 tallies collected from the buttons" },
  { command: "topics", description: "Show the relevance taxonomy (optionally one section)" },
  { command: "add", description: "Add a term: /add <section> <term>" },
  { command: "remove", description: "Remove a term: /remove <section> <term>" },
  { command: "config", description: "Section sizes and when the taxonomy was last edited" },
  { command: "reset", description: "Restore the default taxonomy (/reset confirm)" },
  { command: "export", description: "Send the taxonomy as a .txt file" },
  { command: "import", description: "Send a .txt taxonomy file to replace the current one" },
  { command: "recent", description: "Re-post papers from last run (default 5, max 10)" },
  { command: "status", description: "Show last run status and statistics" },
  { command: "help", description: "Show available commands" },
];

/**
 * Publish the command menu. Telegram stores this server-side, so a deploy alone does
 * NOT update what users see in the menu — this must be called after changing
 * BOT_COMMANDS. Returns Telegram's reply so the caller can confirm it worked.
 */
export async function setBotCommands(token: string, logger?: Logger): Promise<{ ok: boolean; description?: string; count: number }> {
  const url = `${TELEGRAM_API_BASE}${token}/setMyCommands`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commands: BOT_COMMANDS }),
    });
    const result: any = await response.json();
    if (!result.ok) {
      logger?.error(`setMyCommands failed: ${result.description}`);
      return { ok: false, description: result.description, count: BOT_COMMANDS.length };
    }
    return { ok: true, count: BOT_COMMANDS.length };
  } catch (e) {
    logger?.error(`setMyCommands request error: ${e}`);
    return { ok: false, description: String(e), count: BOT_COMMANDS.length };
  }
}

/** The menu as published, useful for verifying a deploy actually reached Telegram. */
export function botCommandList(): Array<{ command: string; description: string }> {
  return BOT_COMMANDS.map(c => ({ command: c.command, description: c.description }));
}

export async function sendTelegramMessage(
  token: string,
  chatId: string | number,
  text: string,
  logger: Logger,
  replyMarkup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }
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
        return sendTelegramMessage(token, chatId, text, logger);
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

export async function sendPaperToChats(
  env: Env,
  paper: any,
  logger: Logger
): Promise<{ sent: number; failed: number }> {
  const channelId = env.TELEGRAM_CHANNEL_ID;

  const message = formatPaperMessage(paper);
  let sent = 0;
  let failed = 0;

  // 👍/👎 under each paper. callback_data carries the day tag so old buttons still
  // resolve after later runs (see saveFeedbackMap in index.ts).
  const tag = dayTag();
  const code = shortCode(paper.id);
  const keyboard = {
    inline_keyboard: [[
      { text: "👍", callback_data: `f|1|${tag}|${code}` },
      { text: "👎", callback_data: `f|0|${tag}|${code}` },
    ]],
  };

  try {
    const result = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, channelId, message, logger, keyboard);
    if (result.ok) {
      sent++;
      logger.debug(`Sent paper "${paper.title}" to channel ${channelId}`);
    } else {
      failed++;
      logger.error(`Failed to send to channel ${channelId}: ${result.description}`);
    }
  } catch (e) {
    failed++;
    logger.error(`Error sending to channel ${channelId}: ${e}`);
  }

  return { sent, failed };
}

// The pipeline result, as returned by fetchAndSendPapers() in index.ts
export interface FetchRunResult {
  totalSent: number;
  totalFailed: number;
  errors: string[];
  papersFound?: number;
  papersAccepted?: number;
  papersNew?: number;
  decisions?: Record<string, number>;
  sourceStatuses?: SourceRunStatus[];
}


async function answerCallbackQuery(env: Env, callbackId: string, text: string, logger: Logger): Promise<void> {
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

/** Replace the two buttons with the recorded vote, so a message cannot be voted twice. */
async function markVote(env: Env, chatId: number, messageId: number, vote: "up" | "down", logger: Logger): Promise<void> {
  try {
    await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/editMessageReplyMarkup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: {
          inline_keyboard: [[{ text: vote === "up" ? "👍 logged" : "👎 logged", callback_data: "noop" }]],
        },
      }),
    });
  } catch (e) {
    logger.error(`editMessageReplyMarkup failed: ${e}`);
  }
}

/** Telegram caps a message at 4096 chars; split on line boundaries. */
async function sendChunked(env: Env, chatId: number, text: string, logger: Logger): Promise<void> {
  const LIMIT = 3800;
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const candidate = current ? current + "\n" + line : line;
    if (candidate.length > LIMIT) {
      if (current) parts.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);

  for (const part of parts) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, part, logger);
    await sleep(400);
  }
}

/** Pull a file the user sent to the bot (Telegram getFile -> file download). */
async function downloadTelegramFile(env: Env, fileId: string, logger: Logger): Promise<string | null> {
  try {
    const infoResponse = await fetch(
      `${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const info: any = await infoResponse.json();
    if (!info.ok || !info.result?.file_path) {
      logger.error(`getFile failed: ${info.description || "no file_path"}`);
      return null;
    }
    const fileResponse = await fetch(
      `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${info.result.file_path}`
    );
    if (!fileResponse.ok) {
      logger.error(`download failed: HTTP ${fileResponse.status}`);
      return null;
    }
    return await fileResponse.text();
  } catch (e) {
    logger.error(`downloadTelegramFile error: ${e}`);
    return null;
  }
}

/** Send the taxonomy back as a .txt file, so it can be edited in bulk. */
async function sendDocument(
  env: Env,
  chatId: number,
  filename: string,
  content: string,
  caption: string,
  logger: Logger
): Promise<void> {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption);
    form.append("document", new Blob([content], { type: "text/plain" }) as any, filename);
    const response = await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: "POST",
      body: form,
    });
    const result: any = await response.json();
    if (!result.ok) logger.error(`sendDocument failed: ${result.description}`);
  } catch (e) {
    logger.error(`sendDocument error: ${e}`);
  }
}

/** 👍/👎 button press. Logged to KV so the 2-week review survives log retention. */
async function editMessage(
  env: Env,
  chatId: number,
  messageId: number,
  html: string,
  keyboard: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } | undefined,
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

/** Show review card #index, editing the current message in place. */
async function renderReviewCard(env: Env, query: any, index: number, logger: Logger): Promise<Response> {
  const list = await getReviewList(env);
  const total = list.entries.length;
  if (total === 0) {
    await answerCallbackQuery(env, query.id, "The review queue is empty.", logger);
    return new Response("OK");
  }

  const clamped = Math.max(0, Math.min(index, total - 1));
  const entry = list.entries[clamped];
  const card = buildReviewCard(entry as any, clamped, total, "");
  const body = formatPaperMessage(entry as any);

  await editMessage(env, query.message.chat.id, query.message.message_id, card.header + "\n\n" + body, card.keyboard, logger);
  await answerCallbackQuery(env, query.id, `${clamped + 1}/${total}`, logger);
  return new Response("OK");
}

/**
 * One tap on a review card. Approving publishes the paper AND makes one concrete,
 * reversible taxonomy edit (the phrase that would have got it through). Rejecting
 * only records the vote — never removes a term, so a mis-tap cannot erode the list.
 */
async function voteReviewCard(env: Env, query: any, approve: boolean, index: number, logger: Logger): Promise<Response> {
  const list = await getReviewList(env);
  const total = list.entries.length;
  const entry: any = list.entries[index];
  if (!entry) {
    await answerCallbackQuery(env, query.id, "That card is no longer available.", logger);
    return new Response("OK");
  }

  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;

  if (!approve) {
    logger.info(`review 👎 ${entry.score} | ${entry.title.slice(0, 70)}`);
    const keyboard = index < total - 1
      ? { inline_keyboard: [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] }
      : undefined;
    await editMessage(
      env,
      chatId,
      messageId,
      `\u{1F44E} <b>Kept out</b>\n<i>${escapeHtml(entry.title)}</i>\n\nNothing in the taxonomy was changed — rejection never removes a term.`,
      keyboard,
      logger
    );
    await answerCallbackQuery(env, query.id, "Recorded", logger);
    return new Response("OK");
  }

  // Publish it to the channel, then teach the taxonomy one phrase.
  const published = await sendPaperToChats(env, entry, logger);
  if (published.sent > 0) {
    await batchMarkPaperSent(env, [entry.id]);
  }

  const taxonomy = await loadTaxonomy(env);
  const candidates = extractCandidateTerms(entry, taxonomy, 1);
  let editLine = "\n\n<i>No new phrase found to add — the existing terms already cover this wording.</i>";
  let undoTag: string | null = null;

  if (candidates.length > 0) {
    const candidate = candidates[0];
    const result = addTerm(taxonomy, candidate.section, candidate.term);
    if (result.ok) {
      await saveTaxonomy(env, result.taxonomy);
      undoTag = shortCode(candidate.section + "|" + candidate.term + "|" + Date.now());
      await env.PAPER_KV.put(
        "undo:" + undoTag,
        JSON.stringify({ action: "add", section: candidate.section, term: candidate.term }),
        { expirationTtl: 86400 * 7 }
      );
      editLine = `\n\n\u{1F9E0} Taxonomy: added <b>${escapeHtml(candidate.term)}</b> to <b>${escapeHtml(candidate.section)}</b>`;
      logger.info(`review 👍 taught taxonomy: ${candidate.section} += ${candidate.term}`);
    }
  }

  const keyboard: any = {
    inline_keyboard: [
      ...(undoTag ? [[{ text: "\u21A9 Undo the taxonomy edit", callback_data: `ru|${undoTag}` }]] : []),
      ...(index < total - 1 ? [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] : []),
    ],
  };

  await editMessage(
    env,
    chatId,
    messageId,
    `\u{1F44D} <b>Sent to the channel</b>\n<i>${escapeHtml(entry.title)}</i>${editLine}`,
    keyboard.inline_keyboard.length > 0 ? keyboard : undefined,
    logger
  );
  logger.info(`review 👍 sent ${entry.id} (${published.sent} target)`);
  await answerCallbackQuery(env, query.id, published.sent > 0 ? "Published" : "Send failed", logger);
  return new Response("OK");
}

/** Undo a taxonomy edit that a review card made. */
async function undoEdit(env: Env, query: any, tag: string, logger: Logger): Promise<Response> {
  const rawRecord = await env.PAPER_KV.get("undo:" + tag);
  if (!rawRecord) {
    await answerCallbackQuery(env, query.id, "Nothing to undo (already undone, or expired).", logger);
    return new Response("OK");
  }

  const record = JSON.parse(rawRecord);
  const taxonomy = await loadTaxonomy(env);
  if (record.action === "add") {
    const result = removeTerm(taxonomy, record.section, record.term);
    if (result.ok) await saveTaxonomy(env, result.taxonomy);
  }
  await env.PAPER_KV.delete("undo:" + tag);

  await editMessage(
    env,
    query.message.chat.id,
    query.message.message_id,
    `\u21A9 <b>Undone</b>\nRemoved <b>${escapeHtml(record.term)}</b> from <b>${escapeHtml(record.section)}</b>.`,
    undefined,
    logger
  );
  await answerCallbackQuery(env, query.id, "Undone", logger);
  return new Response("OK");
}

async function handleCallbackQuery(env: Env, query: any, logger: Logger): Promise<Response> {
  const userId = query.from?.id;
  const data = String(query.data || "");
  logger.info(`callback_query from @${query.from?.username || "unknown"} (${userId}): ${data}`);

  if (!isAuthorizedUser(env, userId, logger)) {
    await answerCallbackQuery(env, query.id, "Not authorised.", logger);
    return new Response("OK");
  }

  const parts = data.split("|");

  if (parts[0] === "rc") return renderReviewCard(env, query, Number(parts[1]), logger);
  if (parts[0] === "rv") return voteReviewCard(env, query, parts[1] === "1", Number(parts[2]), logger);
  if (parts[0] === "ru") return undoEdit(env, query, String(parts[1]), logger);

  if (parts[0] !== "f" || parts.length < 4) {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }

  const vote: "up" | "down" = parts[1] === "1" ? "up" : "down";
  const tag = parts[2];
  const code = parts[3];

  const record: FeedbackRecord | null = await getFeedbackRecord(env, tag, code);
  if (!record) {
    await answerCallbackQuery(env, query.id, "Too old — feedback for this paper is no longer stored.", logger);
    return new Response("OK");
  }

  await recordFeedback(env, tag, code, vote, record);
  await answerCallbackQuery(env, query.id, vote === "up" ? "Logged 👍" : "Logged 👎", logger);

  if (query.message?.message_id) {
    await markVote(env, query.message.chat.id, query.message.message_id, vote, logger);
  }

  logger.info(`feedback ${vote} | ${record.decision} ${record.score} | ${record.title.slice(0, 70)}`);
  return new Response("OK");
}

async function handleUpdateInner(
  env: Env,
  update: any,
  logger: Logger,
  fetchAndSendPapers: () => Promise<FetchRunResult>
): Promise<Response> {
  if (update.callback_query) {
    return handleCallbackQuery(env, update.callback_query, logger);
  }

  const message = update.message;
  if (!message) {
    return new Response("OK");
  }

  const chatId = message.chat.id;
  const userId = message.from?.id;
  const text = (message.text || "").trim();
  const username = message.from?.username || "unknown";

  logger.info(
    `Received ${message.document ? "document" : "message"} from @${username} (${userId}): ${text || message.document?.file_name || ""}`
  );

  // Only respond to commands in private chat from authorized users
  const isPrivateChat = message.chat.type === "private";
  const authorized = isAuthorizedUser(env, userId, logger);

  if (!isPrivateChat || !authorized) {
    logger.warn(`Ignored: private=${isPrivateChat}, authorized=${authorized}, userId=${userId}`);
    return new Response("OK");
  }

  // A .txt file from an authorised user replaces the taxonomy (the /export round trip).
  if (message.document) {
    const doc = message.document;
    const fileName = String(doc.file_name || "");
    const looksTextual =
      fileName.toLowerCase().endsWith(".txt") || String(doc.mime_type || "").startsWith("text/");

    if (!looksTextual) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "Send the taxonomy as a .txt file. Use /export to get the current one.",
        logger
      );
      return new Response("OK");
    }

    if (doc.file_size && doc.file_size > 200000) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "File too large for a taxonomy (200 KB max).", logger);
      return new Response("OK");
    }

    const content = await downloadTelegramFile(env, doc.file_id, logger);
    if (content === null) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "Could not download that file from Telegram — nothing was changed.",
        logger
      );
      return new Response("OK");
    }

    const imported = parseTaxonomy(content);
    const check = validateImportedTaxonomy(imported);
    if (!check.ok) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u274C Import refused: ${escapeHtml(check.reason || "invalid file")}\nNothing was changed.`,
        logger
      );
      return new Response("OK");
    }

    const before = await loadTaxonomy(env);
    const saved = await saveTaxonomy(env, imported);
    const diff = diffTaxonomy(before, saved);

    let msg = "\u2705 <b>Taxonomy imported</b>\n";
    msg += `<b>Terms:</b> ${diff.termCount} (was ${diff.previousTermCount}) \u00B7 <b>sections:</b> ${Object.keys(saved.sections).length}\n`;

    if (diff.sectionsAdded.length > 0) {
      msg += `\n<b>New sections:</b> ${escapeHtml(diff.sectionsAdded.join(", "))}`;
    }
    if (diff.sectionsRemoved.length > 0) {
      msg += `\n<b>Removed sections:</b> ${escapeHtml(diff.sectionsRemoved.join(", "))}`;
    }
    if (diff.added.length > 0) {
      msg += `\n\n<b>+${diff.added.length} added</b>\n`;
      msg += diff.added.slice(0, 20).map(x => `+ ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.added.length > 20) msg += `\n<i>...and ${diff.added.length - 20} more</i>`;
    }
    if (diff.removed.length > 0) {
      msg += `\n\n<b>-${diff.removed.length} removed</b>\n`;
      msg += diff.removed.slice(0, 20).map(x => `- ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.removed.length > 20) msg += `\n<i>...and ${diff.removed.length - 20} more</i>`;
    }
    if (diff.added.length === 0 && diff.removed.length === 0) {
      msg += "\n<i>No term changes — the file matched what was already stored.</i>";
    }
    msg += "\n\n<i>Applies from the next run. /reset confirm restores the defaults.</i>";

    await sendChunked(env, chatId, msg, logger);
    logger.info(
      `taxonomy imported by @${username}: +${diff.added.length} -${diff.removed.length} (${diff.termCount} terms)`
    );
    return new Response("OK");
  }

  if (text === "/import") {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "Send the taxonomy as a .txt <b>file</b> in this chat — I will validate it and show exactly what changed.\nUse /export first to get the current one.",
      logger
    );
    return new Response("OK");
  }

  if (text === "/recent" || text.startsWith("/recent ")) {
    logger.info(`/recent triggered by @${username} (${userId})`);

    // Check cooldown
    const cooldown = await checkCooldown(env, userId);
    if (!cooldown.allowed) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `Please wait ${cooldown.retryAfter} seconds before using /recent again.`,
        logger
      );
      return new Response("OK");
    }

    // Parse optional number argument
    let limit = 5;
    const parts = text.split(" ");
    if (parts.length > 1) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 10) {
        limit = parsed;
      }
    }

    // Get last run data
    const lastRun = await getLastRun(env);
    if (!lastRun || !lastRun.papers || lastRun.papers.length === 0) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "No previous run data available. Run /fetch first or wait for scheduled run.",
        logger
      );
      return new Response("OK");
    }

    // Send papers from last run (up to limit)
    const papersToSend = lastRun.papers.slice(0, limit);
    let sentCount = 0;

    for (const paper of papersToSend) {
      try {
        const result = await sendPaperToChats(env, paper, logger);
        if (result.sent > 0) {
          sentCount++;
        }
        // Small delay between messages
        await sleep(MESSAGE_DELAY_MS);
      } catch (e) {
        logger.error(`Failed to re-send paper: ${e}`);
      }
    }

    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `Re-posted ${sentCount} papers from last run (${lastRun.runTime}).`,
      logger
    );

    return new Response("OK");
  }

  // /scan — run the full fetch pipeline immediately ("scan now")
    if (text === "/scan" || text.startsWith("/scan ") || text === "/scan@rf_paper_digest_bot") {
      logger.info(`/scan triggered by @${username} (${userId})`);

      // Own cooldown scope + longer window: this hits 4 external APIs.
      const cooldown = await checkCooldown(env, userId, SCAN_COOLDOWN_SECONDS, "scan:");
      if (!cooldown.allowed) {
        logger.warn(`/scan blocked by cooldown for @${username} (${userId}), retry in ${cooldown.retryAfter}s`);
        await sendTelegramMessage(
          env.TELEGRAM_BOT_TOKEN,
          chatId,
          `\u23F3 A scan ran less than a minute ago. Please wait ${cooldown.retryAfter}s before scanning again.`,
          logger
        );
        return new Response("OK");
      }

      const startedAt = Date.now();

      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F50D} <b>Scan started…</b>\nQuerying arXiv, Semantic Scholar and Crossref. A report follows when it finishes.",
        logger
      );

      // A report is sent on EVERY outcome — success, empty result, or failure.
            // The user must never be left guessing whether a scan ran.
            let report: string;

            // Manual scans get one fast attempt per source: a Cloudflare HTTP invocation
            // is killed long before a cron's 15 minutes, and retries were what truncated
            // earlier /scan runs before this report could be sent.
            // One retry and a 12s per-attempt timeout: arXiv returns ~470KB and a
            // single attempt at 7s dropped the entire source on a healthy run.
            logger.maxRetries = 1;
            logger.requestTimeoutMs = 12000;

            try {
        const result = await fetchAndSendPapers();
        const seconds = ((Date.now() - startedAt) / 1000).toFixed(0);
        const found = result.papersFound ?? 0;
        const isNew = result.papersNew ?? 0;

        const header = result.errors.length > 0
          ? "\u26A0\uFE0F <b>Scan finished with warnings</b>"
          : "\u2705 <b>Scan finished</b>";

        const accepted = result.papersAccepted ?? found;
                const tally = result.decisions
                  ? ` (strong ${result.decisions.strong_accept}, accept ${result.decisions.accept}, review ${result.decisions.review}, reject ${result.decisions.reject})`
                  : "";

                report =
                  `${header}\n` +
                  `<b>Fetched:</b> ${found} papers in the last 48h\n` +
                  `<b>Relevant:</b> ${accepted} passed the filter${tally}\n` +
                  `<b>New since last run:</b> ${isNew}\n` +
                  `<b>Posted to channel:</b> ${result.totalSent}\n` +
                  `<b>Failed:</b> ${result.totalFailed}\n` +
                  `<b>Took:</b> ${seconds}s`;

        if (result.sourceStatuses && result.sourceStatuses.length > 0) {
          report += "\n\n<b>Per source:</b>";
          for (const s of result.sourceStatuses) {
            report += `\n\u2022 <b>${escapeHtml(s.source)}</b>: ${s.papersFound} found`;
            if (s.skipped) report += ` — skipped (${escapeHtml(s.skipped)})`;
            if (s.errors.length > 0) report += ` — ${s.errors.length} error(s)`;
          }
        }

        if (isNew === 0 && result.errors.length === 0) {
          report += "\n\n<i>Nothing new: no unsent papers in the 48h window. That is normal when today's papers were already posted.</i>";
        }

        if (result.errors.length > 0) {
          report += "\n\n<b>Errors:</b>\n" +
            result.errors.map(e => `\u2022 ${escapeHtml(e)}`).join("\n");
        }

        await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, report, logger);
        logger.info(`/scan complete: found=${found}, new=${isNew}, sent=${result.totalSent} in ${seconds}s`);
      } catch (e) {
        logger.error(`/scan failed: ${e}`);
        report =
          "\u274C <b>Scan failed</b>\n" +
          `<b>Error:</b> ${escapeHtml(String(e))}\n\n` +
          "The scheduled 06:00 run is unaffected.";
        await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, report, logger);
      }

      return new Response("OK");
    }

  // /review — interactive cards (same rendering as the channel); /review list = text
  if (text === "/review" || text.startsWith("/review ")) {
    logger.info(`/review triggered by @${username} (${userId})`);
    const list = await getReviewList(env);

    if (list.entries.length === 0) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F50E} Nothing in the review queue. Papers land here when they score 3.0–5.0 — a clear RF match is missing.",
        logger
      );
      return new Response("OK");
    }

    if (text.trim() === "/review list") {
      const runStamp = list.updatedAt ? list.updatedAt.slice(0, 16).replace("T", " ") + " UTC" : "unknown";
      let msg = "\u{1F50E} <b>Review queue</b> — scored 3.0 to 5.0, <u>not</u> sent\n";
      msg += `<i>Run of ${escapeHtml(runStamp)} · ${list.entries.length} stored</i>\n\n`;
      for (const entry of list.entries.slice(0, REVIEW_LIST_CAP)) {
        msg += `<b>${entry.score.toFixed(1)}</b> · <a href="${escapeHtml(entry.url)}">${escapeHtml(entry.title)}</a>\n`;
        msg += `<i>${escapeHtml(entry.matchedGroups.join(", ") || "-")}</i>\n\n`;
      }
      msg += "<i>Use /review for the card view with 👍/👎 actions.</i>";
      await sendChunked(env, chatId, msg, logger);
      return new Response("OK");
    }

    const first = list.entries[0] as any;
    const card = buildReviewCard(first, 0, list.entries.length, "");
    const body = formatPaperMessage(first);
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      card.header + "\n\n" + body,
      logger,
      card.keyboard
    );
    return new Response("OK");
  }

  // /feedback — how the 👍/👎 buttons have voted so far
  if (text === "/feedback") {
    logger.info(`/feedback triggered by @${username} (${userId})`);
    const summary = await getFeedbackSummary(env);

    let msg = "\u{1F4AC} <b>Feedback</b>\n";
    msg += `<b>\u{1F44D} ${summary.total.up}</b> · <b>\u{1F44E} ${summary.total.down}</b>\n`;
    if (summary.updatedAt) {
      msg += `<i>last vote ${summary.updatedAt.slice(0, 16).replace("T", " ")} UTC</i>\n`;
    }

    const byDecision = Object.entries(summary.byDecision);
    if (byDecision.length > 0) {
      msg += "\n<b>By decision</b>\n";
      for (const [decision, tally] of byDecision) {
        msg += `\u2022 ${escapeHtml(decision)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}\n`;
      }
    }

    const byGroup = Object.entries(summary.byGroup)
      .sort((a, b) => (b[1].up + b[1].down) - (a[1].up + a[1].down))
      .slice(0, 10);
    if (byGroup.length > 0) {
      msg += "\n<b>By group</b>\n";
      for (const [group, tally] of byGroup) {
        msg += `\u2022 ${escapeHtml(group)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}\n`;
      }
    }

    if (summary.recent.length > 0) {
      msg += "\n<b>Recent votes</b>\n";
      for (const vote of summary.recent.slice(0, 5)) {
        msg += `${vote.vote === "up" ? "\u{1F44D}" : "\u{1F44E}"} ${vote.score.toFixed(1)} · ${escapeHtml(vote.title.slice(0, 60))}\n`;
      }
    }

    if (summary.total.up === 0 && summary.total.down === 0) {
      msg += "\n<i>No votes yet — tap \u{1F44D} or \u{1F44E} under a delivered paper.</i>";
    }

    await sendChunked(env, chatId, msg, logger);
    return new Response("OK");
  }

  // /report [days] — run history, kept in KV so it outlives the log retention window
  if (text === "/report" || text.startsWith("/report ")) {
    logger.info(`/report triggered by @${username} (${userId})`);
    let days = 14;
    const parts = text.split(" ");
    if (parts.length > 1) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 60) days = parsed;
    }

    const logs = await getRunLogs(env, days);
    if (logs.length === 0) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F4C8} No run logs stored yet for the last ${days} days.`,
        logger
      );
      return new Response("OK");
    }

    let msg = `\u{1F4C8} <b>Runs — last ${days} days</b>\n`;
    msg += "<i>fetched -> relevant -> sent</i>\n\n";
    let totalFetched = 0;
    let totalAccepted = 0;
    let totalSent = 0;

    for (const log of logs) {
      totalFetched += log.fetched;
      totalAccepted += log.accepted;
      totalSent += log.sent;
      msg += `<b>${escapeHtml(log.date)}</b> · ${log.fetched} -> ${log.accepted} -> ${log.sent}`;
      const d = log.decisions || {};
      if (d.review) msg += ` (review ${d.review})`;
      if (d.reject) msg += ` (reject ${d.reject})`;
      msg += "\n";
    }

    const pass = totalFetched > 0 ? Math.round((totalAccepted / totalFetched) * 100) : 0;
    msg += `\n<b>Totals:</b> ${totalFetched} fetched, ${totalAccepted} relevant (${pass}%), ${totalSent} sent`;

    // When a run finds nothing, this is the line that says whether the sources are
    // broken or simply have no papers inside the window.
    const latest = logs[0];
    const newest = latest?.newestBySource || {};
    const entries = Object.entries(newest);
    if (entries.length > 0) {
      msg += "\n\n<b>Newest item seen per source</b> (last run)\n";
      for (const [source, date] of entries) {
        msg += `\u2022 ${escapeHtml(source)}: ${escapeHtml(String(date).slice(0, 10))}\n`;
      }
      msg += "<i>If these dates sit outside the window, the source has nothing new — not a failure.</i>";
    }

    msg += "\n<i>Stored in KV for 60 days — Worker Logs only keeps about 3 days.</i>";

    await sendChunked(env, chatId, msg, logger);
    return new Response("OK");
  }

  if (text === "/status" || text === "/status@rf_paper_digest_bot") {
    logger.info(`/status triggered by @${username} (${userId})`);

    // Get last run status
    const sourceStatuses = await getLastRunStatus(env);
    const lastRun = await getLastRun(env);

    let statusMsg = "\u{1F4CA} <b>Bot Status</b>\n\n";

    if (lastRun) {
      statusMsg += `<b>Last Run:</b> ${new Date(lastRun.runTime).toLocaleString()}\n`;
      statusMsg += `<b>Total Papers Found:</b> ${lastRun.totalPapersFound}\n`;
            statusMsg += `<b>Relevant (passed filter):</b> ${lastRun.totalPapersAccepted ?? "-"}\n`;
            if (lastRun.decisions) {
              const d = lastRun.decisions;
              statusMsg += `<i>strong ${d.strong_accept ?? 0} · accept ${d.accept ?? 0} · review ${d.review ?? 0} · reject ${d.reject ?? 0}</i>\n`;
            }
            statusMsg += `<b>New Papers:</b> ${lastRun.totalPapersNew}\n`;
      statusMsg += `<b>Sent:</b> ${lastRun.totalSent}\n`;
      statusMsg += `<b>Failed:</b> ${lastRun.totalFailed}\n\n`;
    } else {
      statusMsg += "<b>No previous run data</b>\n\n";
    }

    statusMsg += "<b>Per-Source Status:</b>\n";
    for (const status of sourceStatuses) {
      statusMsg += `\u2022 <b>${status.source}:</b> ${status.papersFound} found`;
      if (status.skipped) {
        statusMsg += ` (skipped: ${status.skipped})`;
      }
      if (status.errors.length > 0) {
        statusMsg += `, ${status.errors.length} error(s)`;
      }
      statusMsg += "\n";
    }

    if (sourceStatuses.length === 0) {
      statusMsg += "No source runs recorded yet.\n";
    }

    // KV stats
    const kvList = await env.PAPER_KV.list({ prefix: "sent:", limit: 1000 });
    statusMsg += `\n<b>Tracked Papers in KV:</b> ${kvList.keys.length}`;

    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, statusMsg, logger);
    return new Response("OK");
  }

  if (text === "/help" || text === "/help@rf_paper_digest_bot") {
    const helpMsg = "\u{1F916} <b>Paper Sift Commands</b>\n\n" +
      "/scan - Scan now: query all sources immediately and post new papers to the channel.\n" +
      "/review [n] - Papers scored 3.0-5.0 that were NOT sent, with their reason.\n" +
      "/report [days] - Run history: fetched -> relevant -> sent (default 14 days).\n" +
      "/feedback - Tally of the 👍/👎 buttons under delivered papers.\n" +
      "/export - Send the taxonomy as a .txt file; send a .txt back to import it.\n" +
      "/recent [n] - Re-post papers from last successful run into the channel. Default 5, max 10. Ignores dedupe KV.\n" +
      "/status - Show last run time, papers per source, and errors (private chat only).\n" +
      "/help - Show this help message.\n\n" +
      "The bot also runs automatically once a day on the Cloudflare Workers cron schedule.\n" +
      "Sources: arXiv, OpenAlex, Semantic Scholar, Crossref.\n" +
      "Messages are sent to the channel only.\n\n" +
      "Tap 👍/👎 under any paper — votes are kept for two weeks so thresholds can be tuned.";

    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, helpMsg, logger);
    return new Response("OK");
  }

  // Ignore other messages
  return new Response("OK");
}

export async function handleWebhook(env: Env, request: Request, logger: Logger, fetchAndSendPapers: () => Promise<any>): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Verify webhook secret token
  if (!verifyWebhookSecret(request, env)) {
    logger.warn("Invalid webhook secret token");
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const update = await request.json();
    await handleTelegramUpdate(env, update, logger, fetchAndSendPapers);
    return new Response("OK");
  } catch (e) {
    logger.error(`Webhook error: ${e}`);
    return new Response("Error", { status: 500 });
  }
}

/**
 * Entry point for every update. Wrapped so that a bug in a command surfaces as a
 * message to the user instead of an unhandled rejection inside ctx.waitUntil, where
 * it would look exactly like "the command does nothing".
 */
export async function handleTelegramUpdate(
  env: Env,
  update: any,
  logger: Logger,
  fetchAndSendPapers: () => Promise<FetchRunResult>
): Promise<Response> {
  try {
    return await handleUpdateInner(env, update, logger, fetchAndSendPapers);
  } catch (e) {
    logger.error(`command handler threw: ${e}`);
    const chatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
    if (chatId) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u26A0\uFE0F That command failed: ${escapeHtml(String(e))}\n<i>Nothing was changed.</i>`,
        logger
      );
    }
    return new Response("OK");
  }
}
