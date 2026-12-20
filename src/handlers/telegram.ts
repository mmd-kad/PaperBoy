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

/**
 * Operators allowed to use commands and buttons: the owner who claimed the bot
 * (stored in KV) plus any IDs in the legacy AUTHORIZED_USER_IDS variable.
 * Fails closed: with neither, nobody is authorised.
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
  target?: DeliveryTarget | null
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
    const result = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, message, logger, keyboard);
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
  const me = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getMe");
  return me?.ok ? me.result?.username : undefined;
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
  fetchAndSendPapers: () => Promise<FetchRunResult>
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

    if (action === "scan") {
    await answerCallbackQuery(env, query.id, "Scanning…", logger);
    await runScan(env, chatId, query.from.id, query.from?.username || "unknown", logger, fetchAndSendPapers);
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

/** /start, including the one-time /start claim_<code> deep link from the setup page. */
async function handleStart(env: Env, message: any, settings: Settings, logger: Logger): Promise<Response> {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const payload = String(message.text || "").trim().split(/\s+/)[1] || "";
  const authorized = isAuthorizedUser(env, userId, logger, settings.ownerId);
  const owned = hasOwner(env, settings);

  // Owned bot: strangers get no answer at all.
  if (owned && !authorized) {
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
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>\nYou are now the owner of this bot; it answers nobody else. Five quick steps and you're done.\n\n` +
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

  if (authorized) {
    // Locked with OWNER_ID: there was no claim, so start the first-run questions here.
    if (settings.onboarded === undefined && !settings.field && envOwnerId(env) === userId) {
      const next = await updateSettings(env, { onboarded: false });
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>\nThis bot is locked to your Telegram ID, so it answers nobody else. Five quick steps and you're done.`,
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

async function handleCallbackQuery(
  env: Env,
  query: any,
  logger: Logger,
  fetchAndSendPapers: () => Promise<FetchRunResult>
): Promise<Response> {
  const userId = query.from?.id;
  const data = String(query.data || "");

  const settings = await loadSettings(env);
  if (!isAuthorizedUser(env, userId, logger, settings.ownerId)) {
    // No answer, no state change: strangers can't tell the bot is alive.
    logger.debug(`ignored callback from user ${userId}`);
    return new Response("OK");
  }
  logger.info(`callback_query from ${userId}: ${data}`);

  const parts = data.split("|");

  if (parts[0] === "noop") {
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (parts[0] === "s") return handleSettingsCallback(env, query, parts, settings, logger, fetchAndSendPapers);
  if (parts[0] === "u") return handleUpdateCallback(env, query, parts, settings, logger);
  if (parts[0] === "b") return handleBackupCallback(env, query, parts, logger);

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
  fetchAndSendPapers: () => Promise<FetchRunResult>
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

      const startedAt = Date.now();

      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F50D} <b>Scan started…</b>\nQuerying the paper sources. A report follows when it finishes.",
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
                  `<b>Fetched:</b> ${found} papers from the last 7 days\n` +
                  `<b>Relevant:</b> ${accepted} passed the filter${tally}\n` +
                  `<b>New since last run:</b> ${isNew}\n` +
                  `<b>Delivered:</b> ${result.totalSent}\n` +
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
          report += "\n\n<i>Nothing new: no unsent papers in the 7-day window. That is normal when today's papers were already posted.</i>";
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
          "The daily run is unaffected.";
        await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, report, logger);
      }

}

async function handleUpdateInner(
  env: Env,
  update: any,
  logger: Logger,
  fetchAndSendPapers: () => Promise<FetchRunResult>
): Promise<Response> {
  if (update.my_chat_member) {
    return handleMyChatMember(env, update.my_chat_member, logger);
  }

  if (update.callback_query) {
    return handleCallbackQuery(env, update.callback_query, logger, fetchAndSendPapers);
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

  // /start (including the one-time claim link) is the only thing a non-owner can use.
  if (isPrivateChat && (text === "/start" || text.startsWith("/start ") || text.startsWith("/start@"))) {
    return handleStart(env, message, settings, logger);
  }

  const authorized = isAuthorizedUser(env, userId, logger, settings.ownerId);

  if (!isPrivateChat || !authorized) {
    logger.debug(`ignored message from user ${userId} (private=${isPrivateChat})`);
    return new Response("OK");
  }
  logger.info(
    `Received ${message.document ? "document" : "message"} from ${userId}: ${
      settings.awaiting === "cloudflare_token" || settings.awaiting === "github_token" ? "[token]" : redactSecrets(text || message.document?.file_name || "")
    }`
  );

  // A pasted Cloudflare key (asked for by Settings → Updates).
  if (text && !text.startsWith("/") && settings.awaiting === "cloudflare_token") {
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
  if (text && !text.startsWith("/") && (settings.awaiting === "github_token" || looksLikeGitHubToken(text))) {
    await handleTokenMessage(env, message, logger);
    return new Response("OK");
  }

  if (text === "/update" || text.startsWith("/update@")) {
    await showUpdateCheck(env, chatId, logger);
    return new Response("OK");
  }
  if (text === "/version" || text.startsWith("/version@")) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, versionText(env), logger);
    return new Response("OK");
  }

  // A typed UTC offset answers the "Daily time" question.
  if (settings.awaiting === "offset" && text && !text.startsWith("/")) {
    await handleOffsetText(env, chatId, text, settings, logger);
    return new Response("OK");
  }

  if (text === "/settings" || text.startsWith("/settings@")) {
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
  if (text === "/scan" || text.startsWith("/scan ") || text.startsWith("/scan@")) {
    await runScan(env, chatId, userId, username, logger, fetchAndSendPapers);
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
    const helpMsg = "\u{1F916} <b>Paperboy Commands</b>\n\n" +
      "/scan - Scan now: query the sources and deliver new papers.\n" +
      "/settings - Topics, where papers go (this chat or a channel), schedule, papers per delivery, updates.\n" +
      "/review [list] - Borderline papers (score 3.0-5.0) that were not sent; 👍 publishes.\n" +
      "/report [days] - Run history: fetched -> relevant -> sent (default 14 days).\n" +
      "/feedback - Tally of the 👍/👎 buttons under delivered papers.\n" +
      "/topics [section] - Show the topic list.\n" +
      "/export - Get your topic list as a .txt. Add your own keywords under [include.keywords], then send the file back.\n" +
      "/add, /remove <section> <term> - Edit one term, e.g. /add keywords graph neural network.\n" +
      "/reset - Restore your field's preset topic list.\n" +
      "/recent [n] - Re-send papers from the last run (default 5, max 10).\n" +
      "/status - Last run time, papers per source, errors.\n" +
      "/update - Check for a new version and update in one tap (I send you a backup first).\n" +
      "/backup - Get a backup file of your settings and topics. Send it back to restore.\n" +
      "/version - Show the running version.\n" +
      "/help - Show this message.\n\n" +
      "A digest runs automatically once a day at the time set in /settings.\n" +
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
    const fromId = update?.message?.from?.id ?? update?.callback_query?.from?.id;
    let operator = false;
    try {
      operator = isAuthorizedUser(env, fromId, logger, (await loadSettings(env)).ownerId);
    } catch {
      operator = false;
    }
    if (chatId && operator) {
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
