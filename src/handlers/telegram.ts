// Telegram Bot handler for manual triggers and message sending

import { handleBackupCallback, handleBackupDocument, sendBackup } from "./backup_ui";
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
  sentMarkIds,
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
  saveFeedbackMap,
  feedbackRecordForPaper,
  getBookmarks,
  toggleBookmark,
  isBookmarked,
  clearBookmarks,
  Bookmark,
  FeedbackRecord,
} from "../services/history";
import { buildReadNow, ReadPart } from "../services/fulltext";
import { validateRichMarkdown, simplifyRichMarkdown, richToClassicChunks, escapeMarkdown, utf8Bytes, RICH_MESSAGE_LIMIT } from "../services/digest";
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
  exportTaxonomyText,
  sectionCounts,
  orderedSectionNames,
  defaultTaxonomy,
  anchorTermCount,
} from "../services/taxonomy";

import {
  TELEGRAM_API_BASE,
  sendTelegramMessage,
  answerCallbackQuery,
  editMessage,
  callTelegram,
  InlineKeyboard,
  sendTelegramPhoto,
  sendTelegramRichMessage,
  editTelegramRichMessage,
  editTelegramMessage,
  editReplyMarkup,
} from "../services/telegram_api";

export { sendTelegramMessage };

import {
  Settings,
  loadSettings,
  saveSettings,
  updateSettings,
  operatorIds,
  hasOwner,
  parseAuthorizedUserIds,
  redeemClaim,
  resolveDeliveryTarget,
  decideChannelEvent,
  roleOf,
  isOwner,
  MAX_ALLOWED_USERS,
  sanitizeAllowedUserIds,
  parseTelegramUserId,
  parseUtcOffset,
  formatUtcOffset,
  DeliveryTarget,
  ORIGIN_KEY,
} from "../services/settings";
import { describeSchedule, describeMaxPapers } from "./settings_ui";
import { PRESETS, isPresetId, PresetId, BLANK_TAXONOMY } from "../../config/presets";
import { buildFetchPlan, loadQueryState, describeCoverage } from "../services/query";
import { TAXONOMY_KEY, DEFAULT_TAXONOMY } from "../../config/taxonomy";
import {
  nextOnboardingStep,
  topicsScreen,
  presetConfirmScreen,
  deliveryScreen,
  channelInstructions,
  offsetScreen,
  hourScreen,
  periodScreen,
  weekdayScreen,
  maxPapersScreen,
  settingsMenu,
  allowedUsersScreen,
  doneScreen,
  updatesStepScreen,
  BACK_CLEARS,
  NO_TOPICS_MESSAGE,
} from "./settings_ui";

export { parseAuthorizedUserIds };
import {
  showUpdateCheck,
  versionText,
  handleTokenMessage,
  handleUpdateCallback,
  updateMenuRows,
} from "./update_ui";
import { looksLikeGitHubToken, redactSecrets } from "../services/update";
import { handleCloudflareTokenMessage } from "./update_ui";
import { loadCfConnection, forgetCfToken } from "../services/cf_update";
import { effectiveUpdateMethod, methodLabel } from "./update_ui";
import { envOwnerId } from "../services/settings";
import { BOT_NAME } from "../brand";
import { loadRunStats, summarizeRuns, renderHistogramPng, STATS_KEEP_RUNS } from "../services/stats";

/**
 * Owners (full control): the person who claimed the bot (stored in KV), the
 * OWNER_ID lock, plus any IDs in the legacy AUTHORIZED_USER_IDS variable.
 * Fails closed: with none of those, nobody is authorised. Allowed users
 * (settings.allowedUserIds) are a separate, limited role — see roleOf.
 */
let warnedNoOperators = false;
export function isAuthorizedUser(env: Env, userId: unknown, logger?: Logger, ownerId?: number): boolean {
  const ids = operatorIds(env, ownerId);
  if (ids.length === 0) {
    if (!warnedNoOperators) {
      logger?.warn("No owner yet: open /setup on the Worker and claim the bot. Every command is ignored until then.");
      warnedNoOperators = true;
    }
    return false;
  }
  return typeof userId === "number" && ids.includes(userId);
}

import { BOT_COMMANDS } from "../bot_wiring";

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

/**
 * Buttons under a delivered paper: [👍] [👎] [➕]. ➕ expands a second row
 * [⭐ Bookmark] [📰 Read now] (➖ collapses); voting replaces 👍/👎 with the
 * recorded choice but keeps ➕, so a voted paper can still be saved/read.
 * callback_data: f|<action><flags>|<day tag>|<code> — action 1/0 vote,
 * + expand, - collapse, s save, r read now (rich, straight away); flags
 * carry the vote already cast
 * (u/d) and whether the menu is expanded (e), so re-rendering the keyboard
 * after any tap needs no extra state. Well under Telegram's 64-byte cap.
 */
export function paperKeyboard(
  tag: string,
  code: string,
  opts: { expanded?: boolean; saved?: boolean; voted?: "up" | "down" } = {}
): InlineKeyboard {
  const voteFlag = opts.voted === "up" ? "u" : opts.voted === "down" ? "d" : "";
  const cb = (action: string, flags = voteFlag) => `f|${action}${flags}|${tag}|${code}`;
  const row1 = opts.voted
    ? [
        { text: opts.voted === "up" ? "👍 logged" : "👎 logged", callback_data: "noop" },
        opts.expanded
          ? { text: "➖", callback_data: cb("-") }
          : { text: "➕", callback_data: cb("+") },
      ]
    : [
        { text: "👍", callback_data: cb("1", opts.expanded ? "e" : "") },
        { text: "👎", callback_data: cb("0", opts.expanded ? "e" : "") },
        opts.expanded
          ? { text: "➖", callback_data: cb("-", "") }
          : { text: "➕", callback_data: cb("+", "") },
      ];
  if (!opts.expanded) return { inline_keyboard: [row1] };
  return {
    inline_keyboard: [
      row1,
      [
        { text: opts.saved ? "⭐ Saved" : "☆ Bookmark", callback_data: cb("s") },
        { text: "📰 Read now", callback_data: cb("r") },
      ],
    ],
  };
}

/** Where papers go right now (owner chat or channel). One KV read. */
export async function getDeliveryTarget(env: Env): Promise<DeliveryTarget | null> {
  return resolveDeliveryTarget(await loadSettings(env), env);
}

/**
 * Deliver one paper with 👍/👎 buttons. Every delivery path (cron, /scan, /recent,
 * review approvals) goes through here, so chat and channel modes behave the same.
 * Pass `target` when sending many papers to avoid re-reading settings each time.
 */
export async function sendPaperToChats(
  env: Env,
  paper: any,
  logger: Logger,
  target?: DeliveryTarget | null,
  opts: { feedbackTag?: string } = {}
): Promise<{ sent: number; failed: number }> {
  const destination = target === undefined ? await getDeliveryTarget(env) : target;
  if (!destination) {
    logger.warn("No delivery target: the bot has no owner yet (open /setup) and no channel is configured");
    return { sent: 0, failed: 1 };
  }
  const chatId = destination.chatId;

  const message = formatPaperMessage(paper);
  let sent = 0;
  let failed = 0;

  // 👍/👎 under each paper. callback_data carries the day tag so old buttons still
  // resolve after later runs. A scan job passes its own fixed tag, so a run that
  // crosses midnight UTC still saves its button map under the tag on the buttons.
  const tag = opts.feedbackTag || dayTag();
  const code = shortCode(paper.id);
  const keyboard = paperKeyboard(tag, code);

  try {
    // Papers arrive silently, so a delivery of many papers doesn't buzz for each one;
    // the report at the end of a scan is sent with sound.
    const result = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, message, logger, keyboard, { silent: true });
    if (result.ok) {
      sent++;
      logger.debug(`Sent paper "${paper.title}" to ${destination.kind} ${chatId}`);
    } else {
      failed++;
      logger.error(`Failed to send to ${destination.kind} ${chatId}: ${result.description}`);
    }
  } catch (e) {
    failed++;
    logger.error(`Error sending to ${destination.kind} ${chatId}: ${e}`);
  }

  return { sent, failed };
}

/** What starting a scan did. The scan job itself reports when it ends. */
export type ScanStartStatus = "started" | "running" | "no_topics" | "no_target";
/** Queues a scan job (index.ts supplies it, because it needs the ExecutionContext). */
export type ScanStarter = (chatId: number) => Promise<ScanStartStatus>;


/** Re-render the buttons under a paper post after a tap (vote / ➕ menu / ⭐). */
async function refreshPaperKeyboard(
  env: Env,
  query: any,
  tag: string,
  code: string,
  opts: { expanded?: boolean; saved?: boolean; voted?: "up" | "down" },
  logger: Logger
): Promise<void> {
  if (!query.message?.message_id) return;
  await editReplyMarkup(env, query.message.chat.id, query.message.message_id, paperKeyboard(tag, code, opts), logger);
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

  // Publish it (chat or channel), then teach the taxonomy one phrase.
  const published = await sendPaperToChats(env, entry, logger);
  if (published.sent > 0) {
    await batchMarkPaperSent(env, sentMarkIds(entry));
    // So the published post's 👍/👎/➕ buttons resolve like a scanned paper's.
    await saveFeedbackMap(env, dayTag(), [feedbackRecordForPaper(entry)]);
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
    `\u{1F44D} <b>${published.sent > 0 ? "Published" : "Could not publish"}</b>\n<i>${escapeHtml(entry.title)}</i>${editLine}`,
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

// ---------------------------------------------------------------------------
// Ownership, onboarding and /settings
// ---------------------------------------------------------------------------

async function botUsername(env: Env): Promise<string | undefined> {
  try {
    const cached = await env.PAPER_KV.get("bot:username");
    if (cached) return cached;
  } catch { /* fall through to getMe */ }
  const me = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getMe");
  const username = me?.ok ? me.result?.username : undefined;
  if (username) {
    try { await env.PAPER_KV.put("bot:username", username); } catch { /* best-effort */ }
  }
  return username;
}

/**
 * Tappable link to a message, where Telegram allows constructing one:
 * channels/supergroups via t.me/c/<internal id>/<message id>. Private
 * chats have NO message links — t.me/<bot username>/<message id> is read
 * as a mini-app link ("Bot application not found", live-tested 1.6.9),
 * so private chats return undefined.
 */
export function telegramMessageLink(
  chatId: number | undefined, messageId: number | undefined
): string | undefined {
  if (!chatId || !messageId || chatId > 0) return undefined;
  const internal = String(chatId).replace(/^-100/, "").replace(/^-/, "");
  return `https://t.me/c/${internal}/${messageId}`;
}

async function setupUrl(env: Env): Promise<string> {
  const origin = await env.PAPER_KV.get(ORIGIN_KEY);
  return origin ? `${origin}/setup` : "the /setup page of your Worker";
}

/** Replace the stored taxonomy with a preset and remember which field it is. */
export async function applyPreset(env: Env, presetId: PresetId): Promise<Settings> {
  await env.PAPER_KV.put(TAXONOMY_KEY, PRESETS[presetId].text);
  return updateSettings(env, { field: presetId });
}

const TEMPLATE_CAPTION =
  "Your topics file. Write your keywords under [include.keywords], one per line (instructions at the top), save it, and send the .txt back to me.";

/** Send a topic list as an editable topics.txt. */
async function sendTopicsFile(env: Env, chatId: number, text: string, caption: string, logger: Logger): Promise<void> {
  await sendDocument(env, chatId, "topics.txt", exportTaxonomyText(parseTaxonomy(text)), caption, logger);
}

/** Show the screen for the next first-run question, or the summary when all are answered. */
async function sendNextOnboardingScreen(env: Env, chatId: number, settings: Settings, logger: Logger, edit?: { messageId: number }): Promise<void> {
  const step = nextOnboardingStep(settings);
  let screen: { text: string; keyboard: InlineKeyboard };
  if (step === "updates") {
    const connected = !!(await loadCfConnection(env));
    screen = updatesStepScreen(connected);
    const awaiting = connected ? undefined : "cloudflare_token";
    if (settings.awaiting !== awaiting) settings = await updateSettings(env, { awaiting });
  } else if (step === "topics") {
    if (settings.awaiting) settings = await updateSettings(env, { awaiting: undefined });
    // The template first, so the buttons end up below it.
    await sendTopicsFile(env, chatId, BLANK_TAXONOMY, TEMPLATE_CAPTION, logger);
    screen = topicsScreen(true);
    edit = undefined;
  } else if (step === "delivery") screen = deliveryScreen(true, settings.channelTitle);
  else if (step === "period") screen = periodScreen(true);
  else if (step === "weekday") screen = weekdayScreen(true);
  else if (step === "offset") {
    screen = offsetScreen(true);
    if (settings.awaiting !== "offset") settings = await updateSettings(env, { awaiting: "offset" });
  } else if (step === "hour") screen = hourScreen(settings.utcOffsetMinutes ?? 0, settings, true);
  else if (step === "max") screen = maxPapersScreen(true);
  else {
    settings = await updateSettings(env, { onboarded: true, awaiting: undefined });
    const taxonomy = await loadTaxonomy(env);
    const keywords = anchorTermCount(taxonomy);
    screen = doneScreen(settings, resolveDeliveryTarget(settings, env), {
      updates: methodLabel(await effectiveUpdateMethod(env, settings)),
      keywords,
      blank: keywords === 0,
    });
  }
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}

async function showSettingsMenu(env: Env, chatId: number, settings: Settings, logger: Logger, note = "", edit?: { messageId: number }): Promise<void> {
  const screen = settingsMenu(settings, resolveDeliveryTarget(settings, env), note);
  const owner = operatorIds(env, settings.ownerId)[0];
  if (owner !== undefined) {
    screen.text += envOwnerId(env)
      ? `\n<b>Owner:</b> <code>${owner}</code> (locked by OWNER_ID \u2713)`
      : `\n<b>Owner:</b> <code>${owner}</code>\n<i>Optional: set OWNER_ID = ${owner} (Cloudflare → your Worker → Settings → Variables and Secrets) to keep the bot locked to you even if storage is reset.</i>`;
  }
  screen.keyboard.inline_keyboard.push(...(await updateMenuRows(env)));
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}

/** After a change: continue the first-run flow, or go back to the settings menu. */
async function afterSettingChange(env: Env, chatId: number, messageId: number, settings: Settings, note: string, logger: Logger): Promise<void> {
  if (settings.onboarded === false) {
    await sendNextOnboardingScreen(env, chatId, settings, logger, { messageId });
  } else {
    await showSettingsMenu(env, chatId, settings, logger, note, { messageId });
  }
}

/** Buttons whose callback_data starts with "s|" (settings and onboarding). */
async function handleSettingsCallback(
  env: Env,
  query: any,
  parts: string[],
  settings: Settings,
  logger: Logger,
  startScan: ScanStarter
): Promise<Response> {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  const value = parts[2] || "";
  if (!chatId || !messageId) {
    await answerCallbackQuery(env, query.id, "That message is too old.", logger);
    return new Response("OK");
  }

  if (action === "m") {
    // Show one settings page
    if (value === "field") {
      const s = topicsScreen(false, anchorTermCount(await loadTaxonomy(env)));
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "delivery") {
      const s = deliveryScreen(false, settings.channelTitle);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "time") {
      const s = periodScreen(false);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "max") {
      const s = maxPapersScreen(false);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else if (value === "users") {
      if (settings.awaiting) settings = await updateSettings(env, { awaiting: undefined });
      const s = allowedUsersScreen(settings);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else {
      if (settings.awaiting) settings = await updateSettings(env, { awaiting: undefined });
      await showSettingsMenu(env, chatId, settings, logger, "", { messageId });
    }
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }

  if (action === "p" || action === "pc") {
    if (!isPresetId(value)) {
      await answerCallbackQuery(env, query.id, "Unknown preset.", logger);
      return new Response("OK");
    }
    // During first-run setup the topic list is still the seed, so apply directly.
    // Afterwards, ask before replacing a list the owner may have edited.
    if (action === "p" && settings.onboarded !== false) {
      const taxonomy = await loadTaxonomy(env);
      const terms = Object.values(taxonomy.sections).reduce((n, s) => n + s.terms.length, 0);
      const s = presetConfirmScreen(value, terms);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
      await answerCallbackQuery(env, query.id, "", logger);
      return new Response("OK");
    }
    let next = await applyPreset(env, value);
    logger.info(`field preset set to ${value}`);
    await answerCallbackQuery(env, query.id, `${PRESETS[value].name} selected`, logger);
    if (value !== "blank") {
      await sendTopicsFile(
        env,
        chatId,
        PRESETS[value].text,
        `The ${PRESETS[value].name} list. It's active now. To fine-tune it, add your own keywords under [include.keywords], save, and send the .txt back any time.`,
        logger
      );
    }
    if (next.onboarded === false) {
      next = await updateSettings(env, { topicsAsked: true });
      // The file went out below the old screen: continue with a fresh message.
      await sendNextOnboardingScreen(env, chatId, next, logger);
      return new Response("OK");
    }
    await afterSettingChange(env, chatId, messageId, next, `\u2705 Topics set to <b>${escapeHtml(PRESETS[value].name)}</b>.`, logger);
    return new Response("OK");
  }

  if (action === "d") {
    if (value !== "chat" && value !== "channel") {
      await answerCallbackQuery(env, query.id, "Unknown option.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { delivery: value });
    await answerCallbackQuery(env, query.id, value === "chat" ? "Papers will come here" : "Channel mode", logger);
    if (value === "channel" && !next.channelId) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, channelInstructions(await botUsername(env)), logger);
    }
    const note = value === "chat"
      ? "\u2705 Papers will be sent to this chat."
      : next.channelId
        ? `\u2705 Papers will be posted to <b>${escapeHtml(next.channelTitle || "your channel")}</b>.`
        : "\u2705 Channel mode on — add me to your channel as an admin (see above).";
    await afterSettingChange(env, chatId, messageId, next, note, logger);
    return new Response("OK");
  }

  if (action === "o") {
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || parseUtcOffset(formatUtcOffset(minutes)) !== minutes) {
      await answerCallbackQuery(env, query.id, "Invalid offset.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { utcOffsetMinutes: minutes, awaiting: undefined });
    await answerCallbackQuery(env, query.id, formatUtcOffset(minutes), logger);
    const s = hourScreen(minutes, next, next.onboarded === false);
    await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    return new Response("OK");
  }

  if (action === "h") {
    const hour = Number(value);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      await answerCallbackQuery(env, query.id, "Invalid hour.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { hour, awaiting: undefined });
    await answerCallbackQuery(env, query.id, `${String(hour).padStart(2, "0")}:00`, logger);
    await afterSettingChange(env, chatId, messageId, next, `\u2705 Schedule: <b>${escapeHtml(describeSchedule(next))}</b>.`, logger);
    return new Response("OK");
  }

  if (action === "pr") {
    if (value !== "daily" && value !== "twice" && value !== "weekly") {
      await answerCallbackQuery(env, query.id, "Unknown option.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { period: value });
    await answerCallbackQuery(env, query.id, "", logger);
    if (next.onboarded === false) {
      await sendNextOnboardingScreen(env, chatId, next, logger, { messageId });
    } else if (value === "weekly") {
      const s = weekdayScreen(false);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else {
      await updateSettings(env, { awaiting: "offset" });
      const s = offsetScreen(false);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    }
    return new Response("OK");
  }

  if (action === "wd") {
    const day = Number(value);
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      await answerCallbackQuery(env, query.id, "Invalid day.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { weekday: day });
    await answerCallbackQuery(env, query.id, "", logger);
    if (next.onboarded === false) {
      await sendNextOnboardingScreen(env, chatId, next, logger, { messageId });
    } else {
      await updateSettings(env, { awaiting: "offset" });
      const s = offsetScreen(false);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    }
    return new Response("OK");
  }

  if (action === "mx") {
    const max = Number(value);
    if (![0, 10, 20].includes(max)) {
      await answerCallbackQuery(env, query.id, "Invalid option.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { maxPapers: max });
    await answerCallbackQuery(env, query.id, "", logger);
    await afterSettingChange(env, chatId, messageId, next, `\u2705 Papers per delivery: <b>${escapeHtml(describeMaxPapers(next))}</b>.`, logger);
    return new Response("OK");
  }

  if (action === "bk") {
    const fields = BACK_CLEARS[value];
    if (!fields || settings.onboarded !== false) {
      await answerCallbackQuery(env, query.id, "", logger);
      return new Response("OK");
    }
    const patch: Partial<Settings> = { awaiting: undefined };
    for (const f of fields) (patch as any)[f] = undefined;
    const next = await updateSettings(env, patch);
    await answerCallbackQuery(env, query.id, "", logger);
    await sendNextOnboardingScreen(env, chatId, next, logger, { messageId });
    return new Response("OK");
  }

  if (action === "tskip") {
    // Skipping topics leaves an empty list, so nothing unrelated is delivered.
    let next = settings;
    if (!settings.field) next = await applyPreset(env, "blank");
    next = await updateSettings(env, { topicsAsked: true });
    await answerCallbackQuery(env, query.id, "Skipped", logger);
    await sendNextOnboardingScreen(env, chatId, next, logger, { messageId });
    return new Response("OK");
  }

  if (action === "tx") {
    const taxonomy = await loadTaxonomy(env);
    await answerCallbackQuery(env, query.id, "", logger);
    await sendDocument(env, chatId, "topics.txt", exportTaxonomyText(taxonomy), TEMPLATE_CAPTION, logger);
    return new Response("OK");
  }

  if (action === "upd") {
    let note = "OK — I'll just tell you about new versions.";
    const patch: Partial<Settings> = { updatesAsked: true, awaiting: undefined };
    if (value === "keep") {
      patch.updateMethod = "cloudflare";
      note = "\u2705 One-tap updates stay on.";
    } else if (value === "drop") {
      patch.updateMethod = "notify";
      const result = await forgetCfToken(env);
      note =
        result.secret === "failed"
          ? "I stopped using the Cloudflare token, but couldn't delete it from the Worker. Remove <code>CF_API_TOKEN</code> in Cloudflare → your Worker → Settings → Variables and Secrets."
          : "\u2705 Done: I forgot the Cloudflare token and will only tell you about new versions. To remove it on Cloudflare too: My Profile → API Tokens → Paperboy → Delete.";
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, note, logger);
    } else {
      patch.updateMethod = "notify";
    }
    const next = await updateSettings(env, patch);
    await answerCallbackQuery(env, query.id, value === "keep" ? "Kept" : value === "drop" ? "Token forgotten" : "Skipped", logger);
    await afterSettingChange(env, chatId, messageId, next, note, logger);
    return new Response("OK");
  }

  if (action === "au") {
    // 👥 Allowed users (this whole callback family is owner-only).
    if (value === "add") {
      const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
      if (ids.length >= MAX_ALLOWED_USERS) {
        await answerCallbackQuery(env, query.id, `Already at the maximum of ${MAX_ALLOWED_USERS}.`, logger);
        return new Response("OK");
      }
      await updateSettings(env, { awaiting: "allowed_user" });
      await answerCallbackQuery(env, query.id, "", logger);
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
        "\u{1F465} <b>Add an allowed user</b>\nSend me their numeric Telegram user ID (just the number).\n\n" +
        "<i>They can get it by messaging @userinfobot — it replies with their ID. " +
        "After you add them, they should open this bot and press Start once, so reading copies can reach them.</i>",
        logger,
        { inline_keyboard: [[{ text: "Cancel", callback_data: "s|m|users" }]] });
      return new Response("OK");
    }
    if (value === "rm") {
      const id = Number(parts[3]);
      const ids = sanitizeAllowedUserIds(settings.allowedUserIds).filter(x => x !== id);
      const next = await updateSettings(env, { allowedUserIds: ids, awaiting: undefined });
      await answerCallbackQuery(env, query.id, `Removed ${id}`, logger);
      const s = allowedUsersScreen(next, `\u2705 Removed <code>${id}</code>. They get no reply from now on.`);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
      return new Response("OK");
    }
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }

    if (action === "scan") {
    await answerCallbackQuery(env, query.id, "Scanning…", logger);
    await runScan(env, chatId, query.from.id, query.from?.username || "unknown", logger, startScan);
    return new Response("OK");
  }

  await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  return new Response("OK");
}

/** A typed UTC offset while the bot is waiting for one ("+3:30", "-5", ...). */
async function handleOffsetText(env: Env, chatId: number, text: string, settings: Settings, logger: Logger): Promise<void> {
  const minutes = parseUtcOffset(text);
  if (minutes === null) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "I couldn't read that offset. Try something like <code>+3:30</code>, <code>-5</code> or <code>+5:45</code> (between -12 and +14).",
      logger
    );
    return;
  }
  const next = await updateSettings(env, { utcOffsetMinutes: minutes, awaiting: undefined });
  void settings;
  const s = hourScreen(minutes, next, next.onboarded === false);
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, s.text, logger, s.keyboard);
}

/** Typed answer to Settings → 👥 Allowed users → Add (owner only). */
async function handleAllowedUserText(env: Env, chatId: number, text: string, settings: Settings, logger: Logger): Promise<void> {
  const cancel = { inline_keyboard: [[{ text: "Cancel", callback_data: "s|m|users" }]] };
  const id = parseTelegramUserId(text);
  if (id === null) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
      "That doesn't look like a Telegram user ID. Send just the number (they can get it from @userinfobot), or tap Cancel.",
      logger, cancel);
    return;
  }
  if (isOwner(env, settings, id)) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
      "That's an owner ID — owners already have full control, no need to add it.", logger, cancel);
    return;
  }
  const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
  if (ids.includes(id)) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
      `<code>${id}</code> is already an allowed user.`, logger, cancel);
    return;
  }
  if (ids.length >= MAX_ALLOWED_USERS) {
    const next = await updateSettings(env, { awaiting: undefined });
    const screen = allowedUsersScreen(next,
      `\u26A0\uFE0F Already at the maximum of ${MAX_ALLOWED_USERS} allowed users — remove someone first.`);
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
    return;
  }
  const next = await updateSettings(env, { allowedUserIds: [...ids, id], awaiting: undefined });
  logger.info(`allowed user added: ${id} (${ids.length + 1}/${MAX_ALLOWED_USERS})`);
  const screen = allowedUsersScreen(next,
    `\u2705 Added <code>${id}</code>. They can now use the paper buttons and /saved, /recent, /stats. ` +
    "Ask them to open this bot and press Start once, so reading copies can reach them.");
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}

/** /start, including the one-time /start claim_<code> deep link from the setup page. */
async function handleStart(env: Env, message: any, settings: Settings, logger: Logger): Promise<Response> {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const payload = String(message.text || "").trim().split(/\s+/)[1] || "";
  const authorized = isAuthorizedUser(env, userId, logger, settings.ownerId);
  const owned = hasOwner(env, settings);
  const role = roleOf(env, settings, userId);

  // Owned bot: strangers get no answer at all.
  if (owned && !role) {
    logger.debug(`ignored /start from user ${userId}`);
    return new Response("OK");
  }

  if (payload.startsWith("claim_") && !owned) {
    const result = await redeemClaim(env, userId, payload.slice("claim_".length));
    if (result.ok) {
      logger.info(`bot claimed by user ${userId}`);
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>\nYou are now the owner of this bot; it answers nobody else unless you add them later in /settings → 👥 Allowed users. Five quick steps and you're done.\n\n` +
          `Your Telegram ID: <code>${userId}</code>\n` +
          "<i>Optional: to lock the bot to you even if its storage is ever reset, add <code>OWNER_ID</code> = this number in Cloudflare → your Worker → Settings → Variables and Secrets (type Secret).</i>",
        logger
      );
      await sendNextOnboardingScreen(env, chatId, result.settings, logger);
      return new Response("OK");
    }
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `This setup link is invalid or has expired. Open ${escapeHtml(await setupUrl(env))} for a fresh one.`,
      logger
    );
    return new Response("OK");
  }

  if (role === "allowed") {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>\nThe owner added you, so you can use the buttons under papers (👍 👎 ➕ ⭐ bookmark, 📰 read now) and these commands: /saved (your own list), /recent, /stats, /version, /help.`,
      logger
    );
    return new Response("OK");
  }

  if (authorized) {
    // Locked with OWNER_ID: there was no claim, so start the first-run questions here.
    if (settings.onboarded === undefined && !settings.field && envOwnerId(env) === userId) {
      const next = await updateSettings(env, { onboarded: false });
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>\nThis bot is locked to your Telegram ID, so it answers nobody else unless you add them later in /settings → 👥 Allowed users. Five quick steps and you're done.`,
        logger
      );
      await sendNextOnboardingScreen(env, chatId, next, logger);
      return new Response("OK");
    }
    if (settings.onboarded === false) await sendNextOnboardingScreen(env, chatId, settings, logger);
    else await showSettingsMenu(env, chatId, settings, logger, `\u{1F44B} ${BOT_NAME} is running. /help lists every command.`);
    return new Response("OK");
  }

  // No owner yet.
  await sendTelegramMessage(
    env.TELEGRAM_BOT_TOKEN,
    chatId,
    `This bot is not set up yet. Its owner should open ${escapeHtml(await setupUrl(env))} and tap “Open in Telegram”.`,
    logger
  );
  return new Response("OK");
}

/** The bot was added to / removed from a channel. Only the owner can connect one. */
async function handleMyChatMember(env: Env, update: any, logger: Logger): Promise<Response> {
  const settings = await loadSettings(env);
  const event = decideChannelEvent(update, settings, env);
  const ownerChat = operatorIds(env, settings.ownerId)[0];
  logger.info(`my_chat_member: ${event.action}${event.action === "ignore" ? " (" + event.reason + ")" : ""}`);
  if (event.action === "ignore" || ownerChat === undefined) return new Response("OK");

  if (event.action === "removed") {
    const next = await updateSettings(env, { channelId: undefined, channelTitle: undefined });
    const fallback = next.delivery === "channel" ? " Papers will come to this chat until you add me to a channel again." : "";
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, ownerChat, `\u26A0\uFE0F I was removed from <b>${escapeHtml(event.title)}</b>.${fallback}`, logger);
    return new Response("OK");
  }

  const next = await updateSettings(env, { channelId: event.channelId, channelTitle: event.title });
  const permission = event.canPost ? "" : "\n\n\u26A0\uFE0F I can't post there yet: give me the <b>Post messages</b> permission.";
  if (next.delivery === "channel") {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      ownerChat,
      `\u2705 Connected to <b>${escapeHtml(event.title)}</b>. Papers will be posted there.${permission}`,
      logger
    );
  } else {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      ownerChat,
      `I'm now an admin in <b>${escapeHtml(event.title)}</b>. Send papers there instead of this chat?${permission}`,
      logger,
      {
        inline_keyboard: [[
          { text: "Yes, use the channel", callback_data: "s|d|channel" },
          { text: "Keep this chat", callback_data: "s|m|menu" },
        ]],
      }
    );
  }
  return new Response("OK");
}

// ---------------------------------------------------------------------------
// Taxonomy commands: /topics, /add, /remove, /config, /reset, /export
// ---------------------------------------------------------------------------

async function handleTaxonomyCommand(env: Env, chatId: number, text: string, settings: Settings, logger: Logger): Promise<boolean> {
  const command = text.split(/\s+/)[0].replace(/@.*$/, "");
  const args = text.slice(text.split(/\s+/)[0].length).trim();

  if (command === "/export") {
    const taxonomy = await loadTaxonomy(env);
    await sendDocument(
      env,
      chatId,
      "topics.txt",
      exportTaxonomyText(taxonomy),
      "Your topic list. Add your keywords under [include.keywords] (instructions at the top of the file), save it, and send the .txt back to me.",
      logger
    );
    return true;
  }

  if (command === "/topics") {
    const taxonomy = await loadTaxonomy(env);
    const wanted = args.toLowerCase();
    const names = orderedSectionNames(taxonomy).filter(n => !wanted || n === wanted || n.endsWith("." + wanted));
    if (names.length === 0) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `No section matches “${escapeHtml(args)}”. Try /topics without a name.`, logger);
      return true;
    }
    let msg = "\u{1F4DA} <b>Topics</b>\n";
    for (const name of names) {
      const terms = taxonomy.sections[name].terms;
      msg += `\n<b>[${escapeHtml(name)}]</b> (${terms.length})\n`;
      msg += terms.length ? escapeHtml(terms.join(", ")) + "\n" : "<i>empty</i>\n";
    }
    if (anchorTermCount(taxonomy) === 0) msg += "\n" + NO_TOPICS_MESSAGE;
    await sendChunked(env, chatId, msg, logger);
    return true;
  }

  if (command === "/add" || command === "/remove") {
    const [section, ...rest] = args.split(/\s+/);
    const term = rest.join(" ");
    if (!section || !term) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `Usage: ${command} &lt;section&gt; &lt;term&gt;\nExample: ${command} keywords graph neural network\n\nOr use /export, edit the file and send it back.`, logger);
      return true;
    }
    const taxonomy = await loadTaxonomy(env);
    const result = command === "/add" ? addTerm(taxonomy, section, term) : removeTerm(taxonomy, section, term);
    if (result.ok) await saveTaxonomy(env, result.taxonomy);
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, (result.ok ? "\u2705 " : "") + escapeHtml(result.message), logger);
    return true;
  }

  if (command === "/config") {
    const taxonomy = await loadTaxonomy(env);
    let msg = "\u{1F9FE} <b>Taxonomy</b>\n";
    for (const s of sectionCounts(taxonomy)) msg += `• ${escapeHtml(s.name)} (${s.role}): ${s.count}\n`;
    msg += `\n<b>Field:</b> ${escapeHtml(settings.field || "rf (default)")}`;
    msg += `\n<b>Search:</b> ${escapeHtml(describeCoverage(buildFetchPlan(taxonomy, settings.field, await loadQueryState(env))))}`;
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, msg, logger);
    return true;
  }

  if (command === "/reset") {
    const presetId: PresetId = settings.field && settings.field !== "custom" ? settings.field : "rf";
    if (args !== "confirm") {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `This restores the <b>${escapeHtml(PRESETS[presetId].name)}</b> topic list and drops your edits. Send <code>/reset confirm</code> to go ahead (or /export first to keep a copy).`,
        logger
      );
      return true;
    }
    await env.PAPER_KV.put(TAXONOMY_KEY, presetId === "rf" ? DEFAULT_TAXONOMY : PRESETS[presetId].text);
    await updateSettings(env, { field: presetId });
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `\u2705 Restored the ${escapeHtml(PRESETS[presetId].name)} topic list.`, logger);
    return true;
  }

  return false;
}


/** /saved list text (HTML). Newest first, capped so one message stays readable. */
export function formatSavedList(bookmarks: Bookmark[]): string {
  if (bookmarks.length === 0) {
    return "⭐ <b>Saved papers</b>\n\nNothing saved yet — tap ➕ under a delivered paper, then ☆ Bookmark.";
  }
  const shown = bookmarks.slice(0, 30);
  const lines = [`⭐ <b>Saved papers (${bookmarks.length})</b>`, ""];
  shown.forEach((b, i) => {
    const title = b.url
      ? `<a href="${escapeHtml(b.url)}">${escapeHtml(b.title)}</a>`
      : escapeHtml(b.title);
    lines.push(`${i + 1}. ${title}`);
    const meta = [b.venue, (b.publishedAt || "").slice(0, 10), `saved ${b.savedAt.slice(0, 10)}`]
      .filter(Boolean).join(" · ");
    lines.push(`<i>${escapeHtml(meta)}</i>`);
  });
  if (bookmarks.length > shown.length) {
    lines.push("", `<i>…and ${bookmarks.length - shown.length} more. Tap ⭐ on a paper post to remove it.</i>`);
  }
  return lines.join("\n");
}

function savedKeyboard(bookmarks: Bookmark[]): InlineKeyboard | undefined {
  return bookmarks.length
    ? { inline_keyboard: [[{ text: "🗑 Clear all", callback_data: "sv|clear" }]] }
    : undefined;
}

/** 🗑 Clear-all under /saved, with a confirm step so one mis-tap loses nothing. */
async function handleSavedCallback(env: Env, query: any, parts: string[], logger: Logger, migrateLegacy = false): Promise<Response> {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const userId = query.from?.id;
  const opts = { migrateLegacy };
  if (parts[1] === "clear" && chatId && messageId) {
    const count = (await getBookmarks(env, userId, opts)).length;
    await editMessage(env, chatId, messageId,
      `🗑 Remove all <b>${count}</b> saved paper${count === 1 ? "" : "s"}? This cannot be undone.`,
      { inline_keyboard: [[
        { text: "Yes, clear all", callback_data: "sv|clear2" },
        { text: "Keep them", callback_data: "sv|cancel" },
      ]] }, logger);
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (parts[1] === "clear2") {
    const removed = await clearBookmarks(env, userId, opts);
    if (chatId && messageId) {
      await editMessage(env, chatId, messageId, formatSavedList([]), undefined, logger);
    }
    await answerCallbackQuery(env, query.id, `Cleared ${removed} saved paper${removed === 1 ? "" : "s"}`, logger);
    return new Response("OK");
  }
  // cancel: back to the list
  if (chatId && messageId) {
    const bookmarks = await getBookmarks(env, userId, opts);
    await editMessage(env, chatId, messageId, formatSavedList(bookmarks), savedKeyboard(bookmarks), logger);
  }
  await answerCallbackQuery(env, query.id, "", logger);
  return new Response("OK");
}

/** Where a reading copy goes: same chat in private, the tapper's own chat
 *  from a channel/group post, so the channel stays clean. */
function readTarget(query: any): { chatId: number; fromChannel: boolean } {
  const chat = query.message?.chat;
  const fromChannel = chat?.type === "channel" || chat?.type === "supergroup" || chat?.type === "group";
  return { chatId: fromChannel || !chat?.id ? query.from.id : chat.id, fromChannel };
}

/** Pager buttons under the one read-now message (v1.7.0). Callback data:
 *  pg|<tag>|<code>|<page> a page, pgc|… contents, pgb|… back to page. */
export function pagerKeyboard(tag: string, code: string, page: number, total: number): InlineKeyboard {
  const row: Array<{ text: string; callback_data: string }> = [];
  if (page > 0) row.push({ text: "◀ Prev", callback_data: `pg|${tag}|${code}|${page - 1}` });
  row.push({ text: `${page + 1}/${total}`, callback_data: `pgc|${tag}|${code}|${page}` });
  if (page < total - 1) row.push({ text: "Next ▶", callback_data: `pg|${tag}|${code}|${page + 1}` });
  return { inline_keyboard: [row, [{ text: "📑 Contents", callback_data: `pgc|${tag}|${code}|${page}` }]] };
}

function contentsKeyboard(parts: ReadPart[], tag: string, code: string, current: number): InlineKeyboard {
  const rows = parts.map((part, i) => [{
    text: `${i + 1}. ${part.title.replace(/\s+/g, " ").trim().slice(0, 42)}${i === current ? " •" : ""}`,
    callback_data: `pg|${tag}|${code}|${i}`,
  }]);
  rows.push([{ text: "⬅ Back to reading", callback_data: `pgb|${tag}|${code}|${current}` }]);
  return { inline_keyboard: rows };
}

/** Page markdown with a small footer; skipped if the page is already full
 *  (the counter button shows n/N either way). */
function pagerPageMarkdown(parts: ReadPart[], page: number): string {
  const part = parts[page];
  const footer = `\n\n---\n*Part ${page + 1} of ${parts.length} — ${escapeMarkdown(part.title)}*`;
  return utf8Bytes(part.markdown) + utf8Bytes(footer) <= RICH_MESSAGE_LIMIT
    ? part.markdown + footer : part.markdown;
}

function pagerContentsMarkdown(record: FeedbackRecord, parts: ReadPart[]): string {
  const lines = [
    `# 📑 ${escapeMarkdown(record.title.replace(/\s+/g, " ").trim() || "Contents")}`,
    "",
    `This paper has ${parts.length} part${parts.length === 1 ? "" : "s"} in one message — tap a chapter below to jump to it. The original paper post is above in this chat.`,
    "",
    ...parts.map((part, i) => `${i + 1}. ${escapeMarkdown(part.title)}`),
  ];
  return lines.join("\n");
}

/** Classic-HTML form of a page for the last fallback rung (4096 cap). */
function pagerClassicHtml(markdown: string): string {
  const chunks = richToClassicChunks(markdown);
  return chunks.length > 1
    ? chunks[0] + "\n\n<i>…this page is truncated in plain mode — open the title link for the full text.</i>"
    : chunks[0];
}

/** Send the pager message (page 0) with the fallback ladder:
 *  validated rich → simplified rich → classic text, buttons kept. */
async function sendPagerMessage(
  env: Env, chatId: number, markdown: string, keyboard: InlineKeyboard, logger: Logger
): Promise<boolean> {
  const validated = validateRichMarkdown(markdown);
  let r = await sendTelegramRichMessage(
    env.TELEGRAM_BOT_TOKEN, chatId, validated, logger, { replyMarkup: keyboard });
  if (!r.ok) {
    logger.warn(`read-now pager rich rejected: ${r.description} — retrying simplified`);
    r = await sendTelegramRichMessage(
      env.TELEGRAM_BOT_TOKEN, chatId, simplifyRichMarkdown(validated), logger, { replyMarkup: keyboard });
  }
  if (r.ok) return true;
  logger.warn(`read-now pager rich rejected again: ${r.description} — classic text`);
  const classic = await sendTelegramMessage(
    env.TELEGRAM_BOT_TOKEN, chatId, pagerClassicHtml(validated), logger, keyboard);
  return !!classic.ok;
}

/** Edit the pager message to another page/contents, same ladder. */
async function editPagerMessage(
  env: Env, chatId: number, messageId: number, markdown: string,
  keyboard: InlineKeyboard, logger: Logger, label: string
): Promise<boolean> {
  const validated = validateRichMarkdown(markdown);
  let r = await editTelegramRichMessage(
    env.TELEGRAM_BOT_TOKEN, chatId, messageId, validated, logger, keyboard);
  if (!r.ok) {
    logger.warn(`read-now pager edit ${label} rejected: ${r.description} — retrying simplified`);
    r = await editTelegramRichMessage(
      env.TELEGRAM_BOT_TOKEN, chatId, messageId, simplifyRichMarkdown(validated), logger, keyboard);
  }
  if (r.ok) return true;
  logger.warn(`read-now pager edit ${label} rejected again: ${r.description} — classic text`);
  const classic = await editTelegramMessage(
    env.TELEGRAM_BOT_TOKEN, chatId, messageId, pagerClassicHtml(validated), logger, keyboard);
  return classic.ok;
}

/** 📰 Read now (v1.7.0): ONE rich message with page buttons, instead of
 *  flooding the chat with a message per chapter (and an index whose
 *  private-chat jump links Telegram cannot honour). Page 1 is the front
 *  matter; ◀ ▶ and 📑 Contents swap the same message's contents via
 *  editMessageText. Pages come from the KV full-text cache, so turning a
 *  page never re-converts. Returns false when nothing could be delivered. */
async function sendReadNow(
  env: Env,
  query: any,
  record: FeedbackRecord,
  logger: Logger,
  tag: string,
  code: string
): Promise<boolean> {
  const { chatId: targetChatId } = readTarget(query);
  const { parts } = await buildReadNow(env, record, logger);
  const sent = await sendPagerMessage(
    env, targetChatId, pagerPageMarkdown(parts, 0),
    pagerKeyboard(tag, code, 0, parts.length), logger);
  if (sent) return true;
  // Everything failed (network/Telegram outage): last resort, the classic
  // abstract post, so the tap is never met with silence.
  const fallback = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, targetChatId, formatPaperMessage({
    id: record.id,
    title: record.title,
    url: record.url || "",
    abstract: record.abstract || "",
    authors: record.authors,
    journal: record.venue,
    source: record.source || "",
    category: record.category,
    publishedAt: record.publishedAt || "",
    doi: record.doi,
    arxivId: record.arxivId,
  } as any), logger);
  return !!fallback.ok;
}

/** Pager taps: pg = page, pgc = contents, pgb = back to reading. */
async function handlePagerCallback(
  env: Env, query: any, parts: string[], logger: Logger
): Promise<Response> {
  const [, tag, code, pageRaw] = parts;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  if (!chatId || !messageId || !tag || !code) {
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  const record = await getFeedbackRecord(env, tag, code);
  if (!record) {
    await answerCallbackQuery(env, query.id, "Too old — this paper is no longer stored.", logger);
    return new Response("OK");
  }
  await answerCallbackQuery(env, query.id, "", logger);
  // Cache hit in the normal case; a miss (expired/oversized) refetches.
  const { parts: pages } = await buildReadNow(env, record, logger);
  const requested = Number(pageRaw);
  const page = Math.max(0, Math.min(Number.isFinite(requested) ? requested : 0, pages.length - 1));
  if (parts[0] === "pgc") {
    await editPagerMessage(env, chatId, messageId,
      pagerContentsMarkdown(record, pages),
      contentsKeyboard(pages, tag, code, page), logger, "contents");
  } else {
    await editPagerMessage(env, chatId, messageId,
      pagerPageMarkdown(pages, page),
      pagerKeyboard(tag, code, page, pages.length), logger, `page ${page + 1}/${pages.length}`);
  }
  return new Response("OK");
}

async function handleCallbackQuery(
  env: Env,
  query: any,
  logger: Logger,
  startScan: ScanStarter
): Promise<Response> {
  const userId = query.from?.id;
  const data = String(query.data || "");

  const settings = await loadSettings(env);
  const role = roleOf(env, settings, userId);
  if (!role) {
    // No answer, no state change: strangers can't tell the bot is alive.
    logger.debug(`ignored callback from user ${userId}`);
    return new Response("OK");
  }
  logger.info(`callback_query from ${userId} (${role}): ${data}`);

  const parts = data.split("|");

  // Allowed users may use paper buttons (f|), pager buttons (pg|) and their own /saved list (sv|)
  // only. Settings, updates, backup and the review queue stay owner-only —
  // silently, exactly as for strangers.
  if (role === "allowed" && !["f", "sv", "noop", "pg", "pgc", "pgb"].includes(parts[0])) {
    logger.debug(`ignored owner-only callback ${parts[0]} from allowed user ${userId}`);
    return new Response("OK");
  }
  const migrateLegacy = role === "owner";

  if (parts[0] === "noop") {
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (parts[0] === "s") return handleSettingsCallback(env, query, parts, settings, logger, startScan);
  if (parts[0] === "u") return handleUpdateCallback(env, query, parts, settings, logger);
  if (parts[0] === "b") return handleBackupCallback(env, query, parts, logger);

  if (parts[0] === "rc") return renderReviewCard(env, query, Number(parts[1]), logger);
  if (parts[0] === "rv") return voteReviewCard(env, query, parts[1] === "1", Number(parts[2]), logger);
  if (parts[0] === "ru") return undoEdit(env, query, String(parts[1]), logger);

  if (parts[0] === "sv") return handleSavedCallback(env, query, parts, logger, migrateLegacy);
  if (parts[0] === "pg" || parts[0] === "pgc" || parts[0] === "pgb") {
    return handlePagerCallback(env, query, parts, logger);
  }

  if (parts[0] !== "f" || parts.length < 4) {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }

  // f|<action><flags>|<tag>|<code> — see paperKeyboard.
  const action = parts[1][0];
  const flags = parts[1].slice(1);
  const voted: "up" | "down" | undefined = flags.includes("u") ? "up" : flags.includes("d") ? "down" : undefined;
  const tag = parts[2];
  const code = parts[3];

  if (action === "-") {
    // Collapse needs no record: it must work even after the map expired.
    await refreshPaperKeyboard(env, query, tag, code, { voted }, logger);
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (!"10+sr".includes(action)) {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }

  const record: FeedbackRecord | null = await getFeedbackRecord(env, tag, code);
  if (!record) {
    await answerCallbackQuery(env, query.id, "Too old — this paper is no longer stored.", logger);
    return new Response("OK");
  }

  if (action === "+") {
    const saved = await isBookmarked(env, record.id, userId, { migrateLegacy });
    await refreshPaperKeyboard(env, query, tag, code, { expanded: true, saved, voted }, logger);
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }

  if (action === "s") {
    const result = await toggleBookmark(env, record, userId, { migrateLegacy });
    await refreshPaperKeyboard(env, query, tag, code, { expanded: true, saved: result.saved, voted }, logger);
    await answerCallbackQuery(env, query.id,
      result.saved ? "⭐ Saved — /saved lists them"
        : result.full ? "Bookmark list is full — /saved to clear some"
        : "Removed from saved", logger);
    return new Response("OK");
  }

  if (action === "r") {
    // Straight to rich reading (the 📖/🌐 choice from 1.6.3 is gone —
    // anyone wanting HTML can open the arXiv/Crossref link). Answer first:
    // fetching the full paper can take seconds; the webhook handler runs
    // inside ctx.waitUntil (index.ts), so work continues after the toast.
    const { fromChannel } = readTarget(query);
    if (fromChannel) {
      // The reading copy goes to the tapper's private chat, which Telegram
      // only allows after they press Start. Probe with a typing action so
      // the toast can say so immediately instead of after a long fetch.
      const probe = await callTelegram(env.TELEGRAM_BOT_TOKEN, "sendChatAction",
        { chat_id: query.from.id, action: "typing" });
      if (!probe?.ok) {
        await answerCallbackQuery(env, query.id,
          "Open the bot chat and press Start first, then tap 📰 again", logger);
        return new Response("OK");
      }
    }
    await answerCallbackQuery(env, query.id,
      fromChannel ? "📰 Fetching the full paper to your bot chat…" : "📰 Fetching the full paper…", logger);
    await sendReadNow(env, query, record, logger, tag, code);
    return new Response("OK");
  }

  // action 1 / 0: a vote. "e" in flags = tapped while the ➕ menu was open,
  // so the menu (and its ⭐ state) stays as it was.
  const vote: "up" | "down" = action === "1" ? "up" : "down";
  // Logged only — a delivered-paper vote never edits the taxonomy (that is
  // the owner-only /review flow), whoever tapped it.
  await recordFeedback(env, tag, code, vote, record, userId);
  await answerCallbackQuery(env, query.id, vote === "up" ? "Logged 👍" : "Logged 👎", logger);
  const expanded = flags.includes("e");
  await refreshPaperKeyboard(env, query, tag, code, {
    expanded,
    saved: expanded ? await isBookmarked(env, record.id, userId, { migrateLegacy }) : undefined,
    voted: vote,
  }, logger);
  logger.info(`feedback ${vote} | ${record.decision} ${record.score} | ${record.title.slice(0, 70)}`);
  return new Response("OK");
}

/**
 * The /scan pipeline with its cooldown, a "started" note and a report on every
 * outcome. Shared by the /scan command and the "Run first scan" button.
 */
async function runScan(
  env: Env,
  chatId: number,
  userId: number,
  username: string,
  logger: Logger,
  startScan: ScanStarter
): Promise<void> {
  // A blank taxonomy cannot match anything: say so instead of spending a scan.
  const taxonomy = await loadTaxonomy(env);
  if (anchorTermCount(taxonomy) === 0) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, NO_TOPICS_MESSAGE, logger);
    return;
  }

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
        return;
      }

  // The scan itself runs as a background job in small steps (see scan_job.ts); this
  // only queues it. The job always ends with a report in this chat.
  let status: ScanStartStatus;
  try {
    status = await startScan(chatId);
  } catch (e) {
    logger.error(`/scan could not start: ${e}`);
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `\u274C <b>The scan couldn't start.</b>\n${escapeHtml(String(e)).slice(0, 300)}`,
      logger
    );
    return;
  }
  const text =
    status === "running"
      ? "\u23F3 A scan is already running. I'll message you when it's done."
      : status === "no_topics"
        ? NO_TOPICS_MESSAGE
        : status === "no_target"
          ? "\u26A0\uFE0F No delivery chat is set yet. Open /settings and choose where papers go."
          : "\u{1F50D} <b>Searching for new papers…</b>\nThis takes a few minutes. I'll message you when it's done.";
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, text, logger);
  logger.info(`/scan: ${status}`);
}

async function handleUpdateInner(
  env: Env,
  update: any,
  logger: Logger,
  startScan: ScanStarter
): Promise<Response> {
  if (update.my_chat_member) {
    return handleMyChatMember(env, update.my_chat_member, logger);
  }

  if (update.callback_query) {
    return handleCallbackQuery(env, update.callback_query, logger, startScan);
  }

  const message = update.message;
  if (!message) {
    return new Response("OK");
  }

  const chatId = message.chat.id;
  const userId = message.from?.id;
  const text = (message.text || "").trim();
  const username = message.from?.username || "unknown";

  void username;

  // Only respond in a private chat with an operator.
  const isPrivateChat = message.chat.type === "private";
  const settings = await loadSettings(env);

  // /start (including the one-time claim link) is the only thing a stranger can use.
  if (isPrivateChat && (text === "/start" || text.startsWith("/start ") || text.startsWith("/start@"))) {
    return handleStart(env, message, settings, logger);
  }

  const role = roleOf(env, settings, userId);
  const isOwnerRole = role === "owner";

  if (!isPrivateChat || !role) {
    logger.debug(`ignored message from user ${userId} (private=${isPrivateChat})`);
    return new Response("OK");
  }
  logger.info(
    `Received ${message.document ? "document" : "message"} from ${userId}: ${
      isOwnerRole && (settings.awaiting === "cloudflare_token" || settings.awaiting === "github_token") ? "[token]" : redactSecrets(text || message.document?.file_name || "")
    }`
  );

  // A pasted Cloudflare key (asked for by Settings → Updates).
  if (isOwnerRole && text && !text.startsWith("/") && settings.awaiting === "cloudflare_token") {
    await handleCloudflareTokenMessage(env, message, logger);
    // First-run flow: once the key is connected, carry on to the summary.
    if (settings.onboarded === false && (await loadCfConnection(env))) {
      const next = await updateSettings(env, { updatesAsked: true, awaiting: undefined });
      await sendNextOnboardingScreen(env, chatId, next, logger);
    }
    return new Response("OK");
  }

  // A pasted GitHub token (asked for by "Update now"). Handled even if the bot was not
  // waiting for one, so a token never sits in the chat.
  if (isOwnerRole && text && !text.startsWith("/") && (settings.awaiting === "github_token" || looksLikeGitHubToken(text))) {
    await handleTokenMessage(env, message, logger);
    return new Response("OK");
  }

  // A typed user ID answers Settings → 👥 Allowed users → Add. Owner only:
  // an allowed user typing numbers never consumes the owner's prompt.
  if (isOwnerRole && settings.awaiting === "allowed_user" && text && !text.startsWith("/")) {
    await handleAllowedUserText(env, chatId, text, settings, logger);
    return new Response("OK");
  }

  if (isOwnerRole && (text === "/update" || text.startsWith("/update@"))) {
    await showUpdateCheck(env, chatId, logger);
    return new Response("OK");
  }
  if (text === "/stats" || text.startsWith("/stats@")) {
    const runs = await loadRunStats(env);
    if (runs.length === 0) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
        isOwnerRole
          ? "No run statistics yet \u2014 they start with the next finished scan (/scan to run one now)."
          : "No run statistics yet \u2014 they start with the next finished scan.", logger);
      return new Response("OK");
    }
    const sum = summarizeRuns(runs);
    const sourceLine = sum.sources.map(([name, n]) => `${escapeHtml(name)} ${n}`).join(" \u00B7 ");
    const caption =
      `\u{1F4CA} <b>Last ${sum.runs} run${sum.runs === 1 ? "" : "s"}</b> (keeps ${STATS_KEEP_RUNS})\n` +
      `Checked ${sum.checked} \u2192 matched ${sum.matched} \u2192 <b>${sum.delivered} delivered</b>.` +
      (sourceLine ? `\nDelivered by source: ${sourceLine}` : "");
    let sent = false;
    if (sum.delivered > 0) {
      try {
        const png = await renderHistogramPng({
          title: `Where your papers came from - last ${sum.runs} runs`,
          subtitle: `${sum.delivered} papers delivered - checked ${sum.checked}, matched ${sum.matched}`,
          venues: sum.venues,
        });
        sent = (await sendTelegramPhoto(env.TELEGRAM_BOT_TOKEN, chatId, png, caption)).ok;
      } catch (e) {
        logger.warn(`/stats histogram failed: ${e}`);
      }
    }
    if (!sent) await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, caption, logger);
    return new Response("OK");
  }
  if (text === "/saved" || text.startsWith("/saved@")) {
    const bookmarks = await getBookmarks(env, userId, { migrateLegacy: isOwnerRole });
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, formatSavedList(bookmarks), logger, savedKeyboard(bookmarks));
    return new Response("OK");
  }
  if (text === "/version" || text.startsWith("/version@")) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, versionText(env), logger);
    return new Response("OK");
  }

  // Allowed users: /recent and /help below are theirs; everything past this
  // point (settings, topics, scan, review, backup, files, typed answers to
  // the owner's prompts) is owner-only and changes nothing for them.
  const allowedCommand =
    text === "/recent" || text.startsWith("/recent ") || text.startsWith("/recent@") ||
    text === "/help" || text.startsWith("/help@");
  if (role === "allowed" && !allowedCommand) {
    if (text.startsWith("/") || message.document) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
        "\u{1F512} That one's owner-only. You can use the paper buttons, /saved, /recent, /stats, /version and /help.",
        logger);
    }
    return new Response("OK");
  }

  // A typed UTC offset answers the "Daily time" question.
  if (settings.awaiting === "offset" && text && !text.startsWith("/")) {
    await handleOffsetText(env, chatId, text, settings, logger);
    return new Response("OK");
  }

  if (text === "/settings" || text.startsWith("/settings@")) {
    if (settings.awaiting === "allowed_user") await updateSettings(env, { awaiting: undefined });
    if (settings.onboarded === false) await sendNextOnboardingScreen(env, chatId, settings, logger);
    else await showSettingsMenu(env, chatId, settings, logger);
    return new Response("OK");
  }

  if (text.startsWith("/") && (await handleTaxonomyCommand(env, chatId, text, settings, logger))) {
    return new Response("OK");
  }

  if (text === "/backup" || text.startsWith("/backup@")) {
    const r = await sendBackup(env, chatId, logger, "manual");
    if (!r.ok) await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "I couldn't send the backup just now. Try again in a minute.", logger);
    return new Response("OK");
  }

  // A backup file (.json) sent back: offer to restore it.
  if (message.document && (String(message.document.file_name || "").toLowerCase().endsWith(".json") || message.document.mime_type === "application/json")) {
    await handleBackupDocument(env, chatId, message.document, logger);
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
    // Searches always follow the imported terms. A preset field (RF/ML/Biomedical) keeps
    // its arXiv categories, since an edited export is still that field; a list imported
    // on top of Blank (or no field) becomes "custom": its terms only, no category gate.
    const inTopicsStep = settings.onboarded === false && nextOnboardingStep(settings) === "topics";
    if (settings.field === "blank" || (inTopicsStep && !settings.field)) await updateSettings(env, { field: "custom" });
    const diff = diffTaxonomy(before, saved);

    let msg = "\u2705 <b>Topic list updated</b>\n";
    const ownKeywords = saved.sections["include.keywords"]?.terms.length ?? 0;
    if (ownKeywords > 0) msg += `<b>Your keywords:</b> ${ownKeywords} — searched on every scan.\n`;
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
    msg += "\n\n<i>New terms are searched first on the next scan (/scan to run one now). /reset confirm restores the preset.</i>";

    if (inTopicsStep) {
      // First-run setup: a short confirmation, then the next step.
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u2705 <b>Got your topics.</b> ${ownKeywords > 0 ? `${ownKeywords} keyword${ownKeywords === 1 ? "" : "s"}` : `${diff.termCount} terms`} saved. Edit the file and send it again any time.`,
        logger
      );
      const next = await updateSettings(env, { topicsAsked: true });
      await sendNextOnboardingScreen(env, chatId, next, logger);
    } else {
      await sendChunked(env, chatId, msg, logger);
    }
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
        "No previous run data yet. Run /scan or wait for the daily run.",
        logger
      );
      return new Response("OK");
    }

    // Send papers from last run (up to limit)
    const papersToSend = lastRun.papers.slice(0, limit);
    let sentCount = 0;
    const reposted: any[] = [];

    for (const paper of papersToSend) {
      try {
        // Allowed users get the re-posts in their own chat, never the channel.
        const result = await sendPaperToChats(env, paper, logger,
          role === "allowed" ? { chatId: userId, kind: "chat" as const } : undefined);
        if (result.sent > 0) {
          sentCount++;
          reposted.push(paper);
        }
        // Small delay between messages
        await sleep(MESSAGE_DELAY_MS);
      } catch (e) {
        logger.error(`Failed to re-send paper: ${e}`);
      }
    }

    // So the re-posted papers' 👍/👎/➕ buttons resolve.
    if (reposted.length) await saveFeedbackMap(env, dayTag(), reposted.map(feedbackRecordForPaper));
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `Re-posted ${sentCount} papers from last run (${lastRun.runTime}).`,
      logger
    );

    return new Response("OK");
  }

  // /scan — run the full fetch pipeline immediately ("scan now")
  if (text === "/scan" || text.startsWith("/scan ") || text.startsWith("/scan@")) {
    await runScan(env, chatId, userId, username, logger, startScan);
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
        "\u{1F50E} Nothing in the review queue. Papers land here when they score 3.0–5.0 — plausible, but no strong topic match.",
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

  if (text === "/help" || text.startsWith("/help@")) {
    if (role === "allowed") {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId,
        "\u{1F916} <b>Paperboy</b>\n\n" +
        "The owner added you as an allowed user. Under any paper you can tap 👍 👎, and ➕ for ⭐ Bookmark (your own list) and 📰 Read now (the whole paper, when an open full text exists).\n\n" +
        "/saved - ⭐ papers you bookmarked.\n" +
        "/recent [n] - Re-send papers from the last run to this chat (default 5, max 10).\n" +
        "/stats - Venue histogram and totals for the last 30 runs.\n" +
        "/version - Show the running version.\n" +
        "/help - Show this message.",
        logger);
      return new Response("OK");
    }
    const helpMsg = "\u{1F916} <b>Paperboy Commands</b>\n\n" +
      "/scan - Scan now: query the sources and deliver new papers.\n" +
      "/settings - Topics, where papers go (this chat or a channel), schedule, papers per delivery, allowed users, updates.\n" +
      "/review [list] - Borderline papers (score 3.0-5.0) that were not sent; 👍 publishes.\n" +
      "/report [days] - Run history: fetched -> relevant -> sent (default 14 days).\n" +
      "/feedback - Tally of the 👍/👎 buttons under delivered papers.\n" +
      "/topics [section] - Show the topic list.\n" +
      "/export - Get your topic list as a .txt. Add your own keywords under [include.keywords], then send the file back.\n" +
      "/add, /remove <section> <term> - Edit one term, e.g. /add keywords graph neural network.\n" +
      "/reset - Restore your field's preset topic list.\n" +
      "/recent [n] - Re-send papers from the last run (default 5, max 10).\n" +
      "/status - Last run time, papers per source, errors.\n" +
      "/stats - Venue histogram picture and totals for the last 30 runs.\n" +
      "/saved - ⭐ papers you bookmarked (tap ➕ under a paper, then ☆ Bookmark).\n" +
      "/update - Check for a new version and update in one tap (I send you a backup first).\n" +
      "/backup - Get a backup file of your settings and topics. Send it back to restore.\n" +
      "/version - Show the running version.\n" +
      "/help - Show this message.\n\n" +
      "A digest runs automatically once a day at the time set in /settings.\n" +
      "Tap 👍/👎 under any paper — votes are kept for two weeks so thresholds can be tuned.\n" +
      "Tap ➕ under a paper for ⭐ Bookmark and 📰 Read now (the whole paper — contents, figures, tables — when an open full text exists).";

    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, helpMsg, logger);
    return new Response("OK");
  }

  // Ignore other messages
  return new Response("OK");
}

export async function handleWebhook(env: Env, request: Request, logger: Logger, startScan: ScanStarter): Promise<Response> {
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
    await handleTelegramUpdate(env, update, logger, startScan);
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
  startScan: ScanStarter
): Promise<Response> {
  try {
    return await handleUpdateInner(env, update, logger, startScan);
  } catch (e) {
    logger.error(`command handler threw: ${e}`);
    const chatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
    const fromId = update?.message?.from?.id ?? update?.callback_query?.from?.id;
    let operator = false;
    try {
      operator = roleOf(env, await loadSettings(env), fromId) !== null;
    } catch {
      operator = false;
    }
    const chatType = update?.message?.chat?.type ?? update?.callback_query?.message?.chat?.type;
    const errorChatId = chatType === "private" ? chatId : fromId;
    if (errorChatId && operator) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        errorChatId,
        `\u26A0\uFE0F That command failed: ${escapeHtml(String(e))}\n<i>Nothing was changed.</i>`,
        logger
      );
    }
    return new Response("OK");
  }
}
