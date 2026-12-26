var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/services/settings.ts
var SETTINGS_KEY = "config:settings";
var CLAIM_KEY = "setup:claim";
var ORIGIN_KEY = "setup:origin";
var SCHEDULE_GUARD_KEY = "schedule:last_local_date";
var CLAIM_TTL_SECONDS = 3600;
var DEFAULT_UTC_OFFSET_MINUTES = 0;
var DEFAULT_HOUR = 6;
async function loadSettings(env) {
  const raw = await env.PAPER_KV.get(SETTINGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    if ("allowedUserIds" in parsed) parsed.allowedUserIds = sanitizeAllowedUserIds(parsed.allowedUserIds);
    return parsed;
  } catch {
    return {};
  }
}
__name(loadSettings, "loadSettings");
async function saveSettings(env, settings) {
  const next = { ...settings, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  if ("allowedUserIds" in next) next.allowedUserIds = sanitizeAllowedUserIds(next.allowedUserIds);
  await env.PAPER_KV.put(SETTINGS_KEY, JSON.stringify(next));
  return next;
}
__name(saveSettings, "saveSettings");
async function updateSettings(env, patch) {
  const current = await loadSettings(env);
  const next = { ...current, ...patch };
  for (const key of Object.keys(patch)) {
    if (patch[key] === void 0) delete next[key];
  }
  return saveSettings(env, next);
}
__name(updateSettings, "updateSettings");
function parseAuthorizedUserIds(raw) {
  return String(raw || "").split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
}
__name(parseAuthorizedUserIds, "parseAuthorizedUserIds");
function envOwnerId(env) {
  const raw = String(env.OWNER_ID ?? "").trim();
  if (!/^\d{1,16}$/.test(raw)) return void 0;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : void 0;
}
__name(envOwnerId, "envOwnerId");
function operatorIds(env, ownerId) {
  const ids = parseAuthorizedUserIds(env.AUTHORIZED_USER_IDS);
  const locked = envOwnerId(env);
  const owner = locked ?? ownerId;
  if (typeof owner === "number" && Number.isSafeInteger(owner) && owner > 0) {
    const at = ids.indexOf(owner);
    if (at !== -1) ids.splice(at, 1);
    ids.unshift(owner);
  }
  return ids;
}
__name(operatorIds, "operatorIds");
function hasOwner(env, settings) {
  return operatorIds(env, settings.ownerId).length > 0;
}
__name(hasOwner, "hasOwner");
var MAX_ALLOWED_USERS = 10;
function sanitizeAllowedUserIds(value, exclude = []) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const v of value) {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) continue;
    if (exclude.includes(v) || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MAX_ALLOWED_USERS) break;
  }
  return out;
}
__name(sanitizeAllowedUserIds, "sanitizeAllowedUserIds");
function parseTelegramUserId(input) {
  const text = String(input || "").trim();
  if (!/^\d{1,16}$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
__name(parseTelegramUserId, "parseTelegramUserId");
function isOwner(env, settings, userId) {
  return typeof userId === "number" && operatorIds(env, settings.ownerId).includes(userId);
}
__name(isOwner, "isOwner");
function isAllowedUser(env, settings, userId) {
  if (typeof userId !== "number" || isOwner(env, settings, userId)) return false;
  return sanitizeAllowedUserIds(settings.allowedUserIds).includes(userId);
}
__name(isAllowedUser, "isAllowedUser");
function roleOf(env, settings, userId) {
  if (isOwner(env, settings, userId)) return "owner";
  if (isAllowedUser(env, settings, userId)) return "allowed";
  return null;
}
__name(roleOf, "roleOf");
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
__name(constantTimeEqual, "constantTimeEqual");
function randomClaimCode() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(randomClaimCode, "randomClaimCode");
async function getOrCreateClaimCode(env, now = Date.now()) {
  const raw = await env.PAPER_KV.get(CLAIM_KEY);
  if (raw) {
    try {
      const record2 = JSON.parse(raw);
      if (record2.code && record2.expiresAt - now > 5 * 60 * 1e3) return record2;
    } catch {
    }
  }
  const record = { code: randomClaimCode(), expiresAt: now + CLAIM_TTL_SECONDS * 1e3 };
  await env.PAPER_KV.put(CLAIM_KEY, JSON.stringify(record), { expirationTtl: CLAIM_TTL_SECONDS });
  return record;
}
__name(getOrCreateClaimCode, "getOrCreateClaimCode");
async function redeemClaim(env, userId, code, now = Date.now()) {
  const settings = await loadSettings(env);
  if (hasOwner(env, settings)) return { ok: false, reason: "already_owned" };
  if (!Number.isSafeInteger(userId) || userId <= 0) return { ok: false, reason: "invalid" };
  const raw = await env.PAPER_KV.get(CLAIM_KEY);
  if (!raw) return { ok: false, reason: "invalid" };
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!record.code || !constantTimeEqual(String(code || ""), record.code)) return { ok: false, reason: "invalid" };
  if (record.expiresAt <= now) {
    await env.PAPER_KV.delete(CLAIM_KEY);
    return { ok: false, reason: "expired" };
  }
  await env.PAPER_KV.delete(CLAIM_KEY);
  const saved = await saveSettings(env, {
    ...settings,
    ownerId: userId,
    allowedUserIds: sanitizeAllowedUserIds(settings.allowedUserIds, [userId]),
    onboarded: false
  });
  return { ok: true, settings: saved };
}
__name(redeemClaim, "redeemClaim");
function legacyChannel(env) {
  const value = String(env.TELEGRAM_CHANNEL_ID || "").trim();
  return /^-100\d+$/.test(value) || /^@\w{4,}$/.test(value) ? value : null;
}
__name(legacyChannel, "legacyChannel");
function resolveDeliveryTarget(settings, env) {
  const ownerChat = operatorIds(env, settings.ownerId)[0];
  const channel = settings.channelId ?? legacyChannel(env);
  if (settings.delivery === "chat") {
    return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat" } : null;
  }
  if (settings.delivery === "channel") {
    if (channel !== null && channel !== void 0) return { chatId: channel, kind: "channel" };
    return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat", fallback: true } : null;
  }
  if (channel !== null && channel !== void 0) return { chatId: channel, kind: "channel" };
  return ownerChat !== void 0 ? { chatId: ownerChat, kind: "chat" } : null;
}
__name(resolveDeliveryTarget, "resolveDeliveryTarget");
function decideChannelEvent(update, settings, env) {
  const chat = update?.chat;
  const status = update?.new_chat_member?.status;
  const fromId = update?.from?.id;
  if (!chat || chat.type !== "channel" || typeof chat.id !== "number") return { action: "ignore", reason: "not a channel" };
  const title = String(chat.title || "your channel");
  if ((status === "left" || status === "kicked") && settings.channelId === chat.id) {
    return { action: "removed", channelId: chat.id, title };
  }
  if (status !== "administrator") return { action: "ignore", reason: `status ${status}` };
  if (!operatorIds(env, settings.ownerId).includes(fromId)) return { action: "ignore", reason: "not added by the owner" };
  const canPost = update?.new_chat_member?.can_post_messages !== false;
  return { action: "saved", channelId: chat.id, title, canPost };
}
__name(decideChannelEvent, "decideChannelEvent");
var MIN_UTC_OFFSET = -12 * 60;
var MAX_UTC_OFFSET = 14 * 60;
function parseUtcOffset(input) {
  const text = String(input || "").trim().toUpperCase().replace(/^(UTC|GMT)\s*/, "");
  if (text === "" || text === "0" || text === "Z") return text === "" ? null : 0;
  let m = text.match(/^([+-]?)(\d{1,2})(?::?(\d{2}))?$/);
  let minutes;
  if (m) {
    minutes = Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0);
    if (m[3] && Number(m[3]) >= 60) return null;
    if (m[1] === "-") minutes = -minutes;
  } else {
    m = text.match(/^([+-]?)(\d{1,2})\.(\d+)$/);
    if (!m) return null;
    minutes = Math.round(Number(`${m[2]}.${m[3]}`) * 60);
    if (m[1] === "-") minutes = -minutes;
  }
  if (minutes < MIN_UTC_OFFSET || minutes > MAX_UTC_OFFSET || minutes % 15 !== 0) return null;
  return minutes;
}
__name(parseUtcOffset, "parseUtcOffset");
function formatUtcOffset(minutes) {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `UTC${sign}${h}${mm ? ":" + String(mm).padStart(2, "0") : ""}`;
}
__name(formatUtcOffset, "formatUtcOffset");
var WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function scheduleOf(settings) {
  const offset = typeof settings.utcOffsetMinutes === "number" ? settings.utcOffsetMinutes : DEFAULT_UTC_OFFSET_MINUTES;
  const hour = typeof settings.hour === "number" && settings.hour >= 0 && settings.hour <= 23 ? settings.hour : DEFAULT_HOUR;
  const period = settings.period === "twice" || settings.period === "weekly" ? settings.period : "daily";
  const weekday = typeof settings.weekday === "number" && settings.weekday >= 0 && settings.weekday <= 6 ? settings.weekday : 1;
  return { offset, hour, period, weekday };
}
__name(scheduleOf, "scheduleOf");
function deliveryHours(settings) {
  const { hour, period } = scheduleOf(settings);
  return period === "twice" ? [hour, (hour + 12) % 24].sort((a, b) => a - b) : [hour];
}
__name(deliveryHours, "deliveryHours");
function localParts(nowMs, offsetMinutes) {
  const local = new Date(nowMs + offsetMinutes * 60 * 1e3);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours(), minute: local.getUTCMinutes(), weekday: local.getUTCDay() };
}
__name(localParts, "localParts");
function dueSlot(nowMs, settings) {
  const { offset, period, weekday } = scheduleOf(settings);
  const local = localParts(nowMs, offset);
  if (!deliveryHours(settings).includes(local.hour)) return null;
  if (period === "weekly" && local.weekday !== weekday) return null;
  return period === "twice" ? `${local.date}@${String(local.hour).padStart(2, "0")}` : local.date;
}
__name(dueSlot, "dueSlot");
function isDue(nowMs, settings, lastSlot) {
  const slot = dueSlot(nowMs, settings);
  if (slot === null) return { due: false, localDate: localParts(nowMs, scheduleOf(settings).offset).date };
  return { due: lastSlot !== slot, localDate: slot };
}
__name(isDue, "isDue");
function isUpdateCheckTick(nowMs, settings, fastCron) {
  const local = localParts(nowMs, scheduleOf(settings).offset);
  if (local.hour < UPDATE_CHECK_FIRST_HOUR || local.hour > UPDATE_CHECK_LAST_HOUR) return false;
  return fastCron ? local.minute === 7 : local.hour === 12 && local.minute < 30;
}
__name(isUpdateCheckTick, "isUpdateCheckTick");
var UPDATE_CHECK_FIRST_HOUR = 8;
var UPDATE_CHECK_LAST_HOUR = 21;
function isDueHour(nowMs, settings) {
  return dueSlot(nowMs, settings) !== null;
}
__name(isDueHour, "isDueHour");

// config/keywords.ts
var PRIMARY_KEYWORDS = [
  "radar",
  "FMCW radar",
  "mmWave radar",
  "millimeter-wave radar",
  "microwave",
  "MIMO radar",
  "SAR",
  "synthetic aperture radar",
  "phased array",
  "beamforming",
  "antenna",
  "antenna array",
  "metasurface",
  "RF front-end",
  "LNA",
  "low noise amplifier",
  "mixer",
  "waveguide",
  "THz",
  "terahertz"
];
var ALL_KEYWORDS = PRIMARY_KEYWORDS;
var ARXIV_CATEGORIES = [
  "eess.SP",
  "cs.IT",
  "physics.app-ph",
  "eess.SY",
  "physics.acc-ph",
  "physics.ins-det"
];
var SOURCES = {
  arxiv: {
    enabled: true,
    priority: 1,
    rate_limit: "1 request per 3 seconds"
  },
  openalex: {
    // DISABLED: OpenAlex answers HTTP 429 on every attempt from Cloudflare's shared
    // egress IPs (verified with `wrangler tail`; the identical request from a home
    // connection returns 200). Honouring Retry-After cost 2x60s per run and HTTP-
    // triggered runs (/scan) were killed before they could finish or report.
    // Re-enable only after confirming a 200 from inside the Worker.
    enabled: false,
    priority: 2,
    rate_limit: "100k requests/day",
    note: "429 rate-limited from Cloudflare egress IPs \u2014 disabled until it responds 200 from the Worker"
  },
  semantic_scholar: {
    enabled: true,
    priority: 3,
    rate_limit: "100 requests/5 min (with API key)"
  },
  crossref: {
    enabled: true,
    priority: 4,
    rate_limit: "50 requests/second (polite pool)"
  },
  ieee_xplore: {
    // DISABLED from the Worker: IEEE Xplore's WAF answers with the web login
    // page (HTTP 403, ~17KB HTML) instead of the REST API when the request
    // comes from Cloudflare's shared egress IPs — verified live via a
    // token-protected probe (GET/POST on /rest/search, key present). Same
    // class of block as OpenAlex's 429s: not fixable at the request level.
    // The code (src/services/ieee.ts) is complete and correct; flip this to
    // true once the request is routed through a residential endpoint
    // (e.g. a Cloudflare Tunnel on a home machine) or IEEE allows CF IPs.
    enabled: false,
    priority: 5,
    rate_limit: "~20 requests/day on a free key; one search per daily run",
    note: "IEEE Xplore Metadata Search API (x-api-key = env.IEEE_API_KEY); 403 from Cloudflare egress IPs \u2014 re-enable once reachable"
  }
};
var FRESHNESS_HOURS = 168;
var QUERY_WINDOW_HOURS = 168;
var TELEGRAM_MAX_LENGTH = 4096;
var MESSAGE_DELAY_MS = 1e3;
var KV_TTL_DAYS = 30;
var KV_KEY_PREFIX = "sent:";
var LAST_RUN_KEY = "last_run";
var LAST_RUN_STATUS_KEY = "last_run_status";
var COOLDOWN_PREFIX = "cooldown:";
var COOLDOWN_SECONDS = 30;
var SCAN_COOLDOWN_SECONDS = 120;
var SCHEDULED_MAX_PAPERS = 38;
var REQUEST_TIMEOUT_MS = 12e3;
var ARXIV_PAGE_SIZE = 100;
var ARXIV_MAX_PAGES = 5;
var ARXIV_POLITE_DELAY_MS = 3e3;
var REVIEW_KEY = "last_review";
var RUN_LOG_PREFIX = "runlog:";
var RUN_LOG_TTL_DAYS = 60;
var FEEDBACK_MAP_PREFIX = "fbmap:";
var FEEDBACK_AGG_KEY = "fb_agg";
var FEEDBACK_RECENT_CAP = 100;
var BOOKMARKS_KEY = "bookmarks:list";
var BOOKMARKS_CAP = 200;
var REVIEW_LIST_CAP = 25;
var ABSTRACT_MAX_CHARS = 3e3;
var MAX_RETRIES = 2;
var RETRY_BASE_DELAY_MS = 1e3;

// src/utils/helpers.ts
var COMPOUND_LEFT = /* @__PURE__ */ new Set([
  "anti",
  "co",
  "complex",
  "cross",
  "first",
  "four",
  "geometry",
  "high",
  "inter",
  "intra",
  "large",
  "low",
  "multi",
  "non",
  "post",
  "pre",
  "re",
  "second",
  "semi",
  "small",
  "sub",
  "super",
  "third",
  "three",
  "two",
  "well"
]);
var INVISIBLE_RE = /[\u00ad\u200b\u2060\ufeff\u2010\u2011]/;
function cleanInvisibleChars(str) {
  if (!INVISIBLE_RE.test(str)) return str;
  return str.replace(/([A-Za-z]+)\u00ad([A-Za-z]+)/g, (m, left, right) => COMPOUND_LEFT.has(left.toLowerCase()) ? `${left}-${right}` : left + right).replace(/([0-9])\u00ad(?=[0-9A-Za-z])/g, "$1-").replace(/([A-Za-z])\u00ad(?=[0-9])/g, "$1-").replace(/\u00ad/g, "").replace(/[\u200b\u2060\ufeff]/g, "").replace(/[\u2010\u2011]/g, "-");
}
__name(cleanInvisibleChars, "cleanInvisibleChars");
function decodeHtmlEntities(str) {
  if (!str.includes("&")) return cleanInvisibleChars(str);
  return cleanInvisibleChars(str.replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10))).replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&rsquo;/g, "'").replace(/&lsquo;/g, "'").replace(/&rdquo;/g, '"').replace(/&ldquo;/g, '"').replace(/&ndash;/g, "\u2013").replace(/&mdash;/g, "\u2014").replace(/&bull;/g, "\u2022").replace(/&hellip;/g, "\u2026").replace(/&copy;/g, "\xA9").replace(/&reg;/g, "\xAE").replace(/&trade;/g, "\u2122").replace(/&shy;/g, "\xAD").replace(/&amp;/g, "&"));
}
__name(decodeHtmlEntities, "decodeHtmlEntities");
function cleanMarkupText(text) {
  if (!text) return "";
  let out = decodeHtmlEntities(decodeHtmlEntities(text));
  out = out.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  out = decodeHtmlEntities(out);
  return out.replace(/\s+/g, " ").trim();
}
__name(cleanMarkupText, "cleanMarkupText");
function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}
__name(normalizeTitle, "normalizeTitle");
function normalizeArxivId(arxivId) {
  return arxivId.trim().toLowerCase().replace(/(\d)v\d+$/, "$1");
}
__name(normalizeArxivId, "normalizeArxivId");
function generatePaperId(paper) {
  if (paper.doi) return `doi:${paper.doi.toLowerCase()}`;
  if (paper.arxivId) return `arxiv:${normalizeArxivId(paper.arxivId)}`;
  return `title:${normalizeTitle(paper.title)}`;
}
__name(generatePaperId, "generatePaperId");
function sentCheckIds(paper) {
  const p = typeof paper === "string" ? { id: paper } : paper;
  const ids = /* @__PURE__ */ new Set([p.id]);
  if (p.doi) ids.add(`doi:${p.doi.toLowerCase()}`);
  const rawArxiv = p.arxivId?.trim().toLowerCase();
  if (rawArxiv) {
    const base = normalizeArxivId(rawArxiv);
    ids.add(`arxiv:${base}`);
    const version = rawArxiv.match(/v(\d+)$/)?.[1];
    if (version) {
      const n = parseInt(version, 10);
      for (let v = n; v >= Math.max(1, n - 9); v--) ids.add(`arxiv:${base}v${v}`);
    } else {
      ids.add(`arxiv:${base}v1`);
    }
  } else if (p.id.startsWith("arxiv:")) {
    ids.add(`${p.id}v1`);
  }
  return [...ids];
}
__name(sentCheckIds, "sentCheckIds");
function sentMarkIds(paper) {
  const p = typeof paper === "string" ? { id: paper } : paper;
  const ids = /* @__PURE__ */ new Set([p.id]);
  if (p.doi) ids.add(`doi:${p.doi.toLowerCase()}`);
  if (p.arxivId) ids.add(`arxiv:${normalizeArxivId(p.arxivId)}`);
  return [...ids];
}
__name(sentMarkIds, "sentMarkIds");
async function markPaperSent(env, paper) {
  await batchMarkPaperSent(env, sentMarkIds(paper));
}
__name(markPaperSent, "markPaperSent");
async function batchIsPaperSent(env, papers) {
  const results = /* @__PURE__ */ new Map();
  if (papers.length === 0) return results;
  const checks = papers.map((p) => sentCheckIds(p));
  const kvResults = await Promise.all(
    checks.flat().map((id) => env.PAPER_KV.get(`${KV_KEY_PREFIX}${id}`))
  );
  let i = 0;
  papers.forEach((p, j) => {
    const id = typeof p === "string" ? p : p.id;
    let sent = false;
    for (let k = 0; k < checks[j].length; k++) {
      if (kvResults[i++] !== null) sent = true;
    }
    results.set(id, sent);
  });
  return results;
}
__name(batchIsPaperSent, "batchIsPaperSent");
async function batchMarkPaperSent(env, paperIds) {
  if (paperIds.length === 0) return;
  const ttlSeconds = KV_TTL_DAYS * 24 * 60 * 60;
  const now = Date.now().toString();
  await Promise.all(
    paperIds.map((id) => env.PAPER_KV.put(`${KV_KEY_PREFIX}${id}`, now, { expirationTtl: ttlSeconds }))
  );
}
__name(batchMarkPaperSent, "batchMarkPaperSent");
function truncateAbstract(text, maxLength = ABSTRACT_MAX_CHARS) {
  if (!text) return "";
  if (text.length <= maxLength) return text;
  const truncated = text.substring(0, maxLength).trim();
  const lastPeriod = truncated.lastIndexOf(".");
  const lastNewline = truncated.lastIndexOf("\n");
  const cutPoint = Math.max(lastPeriod, lastNewline);
  if (cutPoint > maxLength * 0.7) {
    return truncated.substring(0, cutPoint + 1) + "\u2026";
  }
  return truncated + "\u2026";
}
__name(truncateAbstract, "truncateAbstract");
function truncateForTelegram(text, maxLength = TELEGRAM_MAX_LENGTH) {
  if (text.length <= maxLength) return text;
  const truncated = text.substring(0, maxLength - 3);
  const lastNewline = truncated.lastIndexOf("\n");
  if (lastNewline > maxLength * 0.7) {
    return truncated.substring(0, lastNewline) + "\u2026";
  }
  return truncated + "\u2026";
}
__name(truncateForTelegram, "truncateForTelegram");
function formatAuthors(authors, maxAuthors = 1) {
  if (!authors || authors.length === 0) return "";
  if (authors.length <= maxAuthors) return authors.join(", ");
  return `${authors[0]} et al.`;
}
__name(formatAuthors, "formatAuthors");
function formatDateForDisplay(isoDate) {
  try {
    return isoDate.substring(0, 10);
  } catch {
    return "";
  }
}
__name(formatDateForDisplay, "formatDateForDisplay");
function escapeHtml(text) {
  return text.replace(/&/g, "&#38;").replace(/</g, "&#60;").replace(/>/g, "&#62;").replace(/"/g, "&#34;").replace(/'/g, "'");
}
__name(escapeHtml, "escapeHtml");
function cleanAbstract(text) {
  if (!text) return "";
  return cleanInvisibleChars(text).replace(/<[^>]*>/g, " ").replace(/</g, "&#60;").replace(/>/g, "&#62;").replace(/&/g, "&#38;").replace(/"/g, '"').replace(/'/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
__name(cleanAbstract, "cleanAbstract");
function formatPaperMessage(paper) {
  const lines = [];
  const title = escapeHtml(paper.title);
  const url = escapeHtml(paper.url);
  lines.push(`<b><a href="${url}">${title}</a></b>`);
  const sourceParts = [];
  const journal = paper.journal || paper.source;
  const isVenue = !!journal && !/^(arXiv|Crossref|Semantic Scholar|OpenAlex|IEEE)(:.*)?$/i.test(journal.trim());
  if (journal && !isVenue) sourceParts.push(escapeHtml(journal));
  const dateStr = formatDateForDisplay(paper.publishedAt);
  if (dateStr) sourceParts.push(dateStr);
  if (paper.doi) sourceParts.push(`DOI: ${escapeHtml(paper.doi)}`);
  const authorLine = formatAuthors(paper.authors);
  if (authorLine) sourceParts.unshift(escapeHtml(authorLine));
  if (sourceParts.length > 0) {
    lines.push(`<i>${sourceParts.join(" / ")}</i>`);
  }
  if (isVenue) lines.push(`\u{1F3DB} <i>${escapeHtml(journal)}</i>`);
  if (typeof paper.score === "number" && paper.decision) {
    const label = `${paper.score.toFixed(1)} \xB7 ${paper.decision.replace("_", " ")}`;
    const groups = (paper.matchedGroups || []).join(", ");
    lines.push(`<i>\u{1F3AF} ${escapeHtml(label)}${groups ? " \xB7 " + escapeHtml(groups) : ""}</i>`);
  }
  const abstract = escapeHtml(truncateAbstract(cleanAbstract(paper.abstract)));
  lines.push(abstract ? `<blockquote expandable>${abstract}</blockquote>` : `<i>No abstract available from the publisher \u2014 open the title link.</i>`);
  return lines.join("\n");
}
__name(formatPaperMessage, "formatPaperMessage");
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
__name(sleep, "sleep");
function constantTimeEqual2(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
__name(constantTimeEqual2, "constantTimeEqual");
var MIN_SECRET_LENGTH = 16;
function verifyRunToken(request, env) {
  const expected = typeof env?.RUN_TOKEN === "string" ? env.RUN_TOKEN : "";
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Run-Token") || "";
  return constantTimeEqual2(provided, expected);
}
__name(verifyRunToken, "verifyRunToken");
var WEBHOOK_SECRET_LABEL = "papersift-webhook-secret-v1";
async function deriveWebhookSecret(botToken) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(WEBHOOK_SECRET_LABEL));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(deriveWebhookSecret, "deriveWebhookSecret");
async function expectedWebhookSecret(env) {
  const explicit = typeof env?.TELEGRAM_WEBHOOK_SECRET === "string" ? env.TELEGRAM_WEBHOOK_SECRET : "";
  if (explicit.length >= MIN_SECRET_LENGTH) return explicit;
  const token = typeof env?.TELEGRAM_BOT_TOKEN === "string" ? env.TELEGRAM_BOT_TOKEN : "";
  if (!token) return "";
  return deriveWebhookSecret(token);
}
__name(expectedWebhookSecret, "expectedWebhookSecret");
async function verifyWebhookRequest(request, env) {
  const expected = await expectedWebhookSecret(env);
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  return constantTimeEqual2(provided, expected);
}
__name(verifyWebhookRequest, "verifyWebhookRequest");
async function checkCooldown(env, userId, cooldownSeconds = COOLDOWN_SECONDS, scope = "") {
  const key = `${COOLDOWN_PREFIX}${scope}${userId}`;
  const now = Date.now();
  const lastUsedStr = await env.PAPER_KV.get(key);
  if (lastUsedStr) {
    const lastUsed = parseInt(lastUsedStr, 10);
    const elapsed = (now - lastUsed) / 1e3;
    if (elapsed < cooldownSeconds) {
      return { allowed: false, retryAfter: Math.ceil(cooldownSeconds - elapsed) };
    }
  }
  await env.PAPER_KV.put(key, now.toString(), { expirationTtl: cooldownSeconds + 60 });
  return { allowed: true };
}
__name(checkCooldown, "checkCooldown");
async function saveLastRun(env, data) {
  await env.PAPER_KV.put(LAST_RUN_KEY, JSON.stringify(data), { expirationTtl: 86400 * 2 });
}
__name(saveLastRun, "saveLastRun");
async function getLastRun(env) {
  const data = await env.PAPER_KV.get(LAST_RUN_KEY, "json");
  return data;
}
__name(getLastRun, "getLastRun");
async function saveLastRunStatus(env, status) {
  await env.PAPER_KV.put(LAST_RUN_STATUS_KEY, JSON.stringify(status), { expirationTtl: 86400 * 2 });
}
__name(saveLastRunStatus, "saveLastRunStatus");
async function getLastRunStatus(env) {
  const data = await env.PAPER_KV.get(LAST_RUN_STATUS_KEY, "json");
  return data || [];
}
__name(getLastRunStatus, "getLastRunStatus");
var Logger = class {
  static {
    __name(this, "Logger");
  }
  level;
  levels = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3
  };
  /** Worker environment. Services read env.CONTACT_EMAIL from here for polite-pool headers. */
  env = {};
  /**
   * Per-run overrides. fetchWithRetry reads these so a manual /scan (small HTTP
   * time budget) can do a single fast attempt per source while the cron keeps
   * its full retry budget.
   */
  maxRetries;
  requestTimeoutMs;
  constructor(level = "info") {
    this.level = level;
  }
  shouldLog(level) {
    return this.levels[level] >= this.levels[this.level];
  }
  debug(message, data) {
    if (this.shouldLog("debug")) {
      console.log(`[DEBUG] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  info(message, data) {
    if (this.shouldLog("info")) {
      console.log(`[INFO] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  warn(message, data) {
    if (this.shouldLog("warn")) {
      console.warn(`[WARN] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
  error(message, data) {
    if (this.shouldLog("error")) {
      console.error(`[ERROR] ${(/* @__PURE__ */ new Date()).toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
};
function createLogger(env) {
  const level = env.LOG_LEVEL || "info";
  const logger = new Logger(level);
  logger.env = env || {};
  return logger;
}
__name(createLogger, "createLogger");
function describeFetchError(e) {
  const m = e?.message || "";
  if (/timeout|timed out|aborted/i.test(m) || e?.name === "TimeoutError" || e?.name === "AbortError") return "timed out";
  const code = m.match(/HTTP (\d{3})/)?.[1];
  if (code === "429") return "rate-limited, HTTP 429";
  if (code && code.startsWith("5")) return `server busy, HTTP ${code}`;
  return m ? m.slice(0, 80) : "unknown error";
}
__name(describeFetchError, "describeFetchError");
async function fetchWithRetry(url, options, logger, sourceName) {
  let lastError = null;
  let retryAfterMs = 0;
  const maxRetries = logger.maxRetries ?? MAX_RETRIES;
  const timeoutMs = logger.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (response.ok || response.status >= 400 && response.status < 500 && response.status !== 429) {
        return response;
      }
      retryAfterMs = 0;
      if (response.status === 429) {
        const header = response.headers.get("Retry-After");
        const seconds = header ? parseInt(header, 10) : NaN;
        if (!isNaN(seconds) && seconds > 0) {
          retryAfterMs = Math.min(seconds, 10) * 1e3;
        }
      }
      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
      logger.warn(`${sourceName} attempt ${attempt + 1} failed: ${lastError.message}`);
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      logger.warn(`${sourceName} attempt ${attempt + 1} error: ${lastError.message}`);
    }
    if (attempt < maxRetries) {
      const backoff = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      const delay = Math.max(backoff, retryAfterMs);
      logger.info(`${sourceName} retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }
  logger.error(`${sourceName} all ${maxRetries + 1} attempts failed: ${lastError?.message}`);
  logger.lastFetchError = describeFetchError(lastError);
  return null;
}
__name(fetchWithRetry, "fetchWithRetry");

// src/services/telegram_api.ts
var TELEGRAM_API_BASE = "https://api.telegram.org/bot";
async function callTelegram(token, method, body) {
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {})
    });
    return await response.json();
  } catch (e) {
    return { ok: false, description: String(e) };
  }
}
__name(callTelegram, "callTelegram");
async function sendTelegramMessage(token, chatId, text, logger, replyMarkup, opts = {}) {
  const url = `${TELEGRAM_API_BASE}${token}/sendMessage`;
  const finalText = truncateForTelegram(text, TELEGRAM_MAX_LENGTH);
  const payload = {
    chat_id: chatId,
    text: finalText,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  if (opts.silent) payload.disable_notification = true;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!result.ok) {
      if (result.parameters?.retry_after) {
        logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
        await sleep(result.parameters.retry_after * 1e3);
        return sendTelegramMessage(token, chatId, text, logger, replyMarkup, opts);
      }
      logger.error(`Telegram send failed: ${result.description}`);
    }
    return result;
  } catch (e) {
    logger.error(`Telegram request error: ${e}`);
    return { ok: false, description: String(e) };
  }
}
__name(sendTelegramMessage, "sendTelegramMessage");
async function answerCallbackQuery(env, callbackId, text, logger) {
  try {
    await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackId, text })
    });
  } catch (e) {
    logger.error(`answerCallbackQuery failed: ${e}`);
  }
}
__name(answerCallbackQuery, "answerCallbackQuery");
async function editMessage(env, chatId, messageId, html, keyboard, logger) {
  try {
    const body = {
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true }
    };
    if (keyboard) body.reply_markup = keyboard;
    const response = await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/editMessageText`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!result.ok && !String(result.description || "").includes("not modified")) {
      logger.error(`editMessageText failed: ${result.description}`);
    }
  } catch (e) {
    logger.error(`editMessageText error: ${e}`);
  }
}
__name(editMessage, "editMessage");
async function sendTelegramDocument(token, chatId, filename, content, caption, mimeType = "application/json") {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("document", new Blob([content], { type: mimeType }), filename);
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendDocument`, { method: "POST", body: form });
    const result = await response.json().catch(() => null);
    if (result?.ok) return { ok: true };
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    return { ok: false, description: "network error" };
  }
}
__name(sendTelegramDocument, "sendTelegramDocument");
async function sendTelegramPhoto(token, chatId, png, caption, opts = {}) {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (opts.silent) form.append("disable_notification", "true");
    form.append("caption", caption.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([png], { type: "image/png" }), "paperboy-stats.png");
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendPhoto`, { method: "POST", body: form });
    const result = await response.json().catch(() => null);
    if (result?.ok) return { ok: true };
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch {
    return { ok: false, description: "network error" };
  }
}
__name(sendTelegramPhoto, "sendTelegramPhoto");
async function sendTelegramRichMessage(token, chatId, markdown, logger, opts = {}) {
  const body = { chat_id: chatId, rich_message: { markdown } };
  if (opts.silent) body.disable_notification = true;
  if (opts.replyMarkup) body.reply_markup = opts.replyMarkup;
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}${token}/sendRichMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => null);
    if (result?.ok) return { ok: true, messageId: result.result?.message_id };
    if (result?.parameters?.retry_after) {
      logger.warn(`Rate limited, waiting ${result.parameters.retry_after}s`);
      await sleep(result.parameters.retry_after * 1e3);
      const retry = await fetch(`${TELEGRAM_API_BASE}${token}/sendRichMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const retryResult = await retry.json().catch(() => null);
      if (retryResult?.ok) return { ok: true, messageId: retryResult.result?.message_id };
      return { ok: false, description: String(retryResult?.description || `HTTP ${retry.status}`).slice(0, 200) };
    }
    return { ok: false, description: String(result?.description || `HTTP ${response.status}`).slice(0, 200) };
  } catch (e) {
    logger.error(`sendRichMessage error: ${e}`);
    return { ok: false, description: "network error" };
  }
}
__name(sendTelegramRichMessage, "sendTelegramRichMessage");
async function editReplyMarkup(env, chatId, messageId, keyboard, logger) {
  const result = await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: keyboard
  });
  if (!result?.ok && !String(result?.description || "").includes("not modified")) {
    logger.error(`editMessageReplyMarkup failed: ${result?.description}`);
  }
}
__name(editReplyMarkup, "editReplyMarkup");
async function downloadTelegramFileText(token, fileId) {
  try {
    const info = await callTelegram(token, "getFile", { file_id: fileId });
    if (!info?.ok || !info.result?.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}
__name(downloadTelegramFileText, "downloadTelegramFileText");

// src/brand.ts
var BOT_NAME = "Paperboy";

// package.json
var package_default = {
  name: "paperboy",
  version: "1.7.2",
  description: "Self-hosted Telegram paper digest: fetches new papers, filters them with an editable relevance taxonomy, sends the relevant ones to your chat or channel. Runs on Cloudflare Workers (free plan).",
  main: "src/index.ts",
  scripts: {
    dev: "wrangler dev --test-scheduled",
    deploy: "wrangler deploy",
    "deploy:dry": "wrangler deploy --dry-run",
    tail: "wrangler tail",
    "kv:create": "wrangler kv namespace create PAPER_KV",
    "kv:create:preview": "wrangler kv namespace create PAPER_KV --preview",
    "secret:bot": "wrangler secret put TELEGRAM_BOT_TOKEN",
    test: "vitest run --passWithNoTests",
    typecheck: "tsc --noEmit",
    "release:bundle": "node scripts/release-bundle.mjs"
  },
  keywords: [
    "cloudflare-workers",
    "telegram-bot",
    "arxiv",
    "crossref",
    "semantic-scholar",
    "research-papers",
    "paper-digest"
  ],
  author: "mmd-kad",
  license: "MIT",
  private: true,
  devDependencies: {
    "@cloudflare/workers-types": "^5.20261103.1",
    typescript: "^5.6.0",
    vitest: "^2.1.0",
    wrangler: "^4.157.0"
  },
  engines: {
    node: ">=18"
  },
  cloudflare: {
    bindings: {
      PAPER_KV: {
        description: "Storage for the bot's settings, topic list, run history and votes. Created automatically."
      },
      TELEGRAM_BOT_TOKEN: {
        description: "From @BotFather: send /newbot, then copy the token it gives you."
      },
      OWNER_ID: {
        description: "Your Telegram numeric user ID. Open @userinfobot in Telegram, send /start, copy the Id number. Only this account can use the bot."
      },
      LOG_LEVEL: {
        description: "Log detail: debug, info, warn or error. Leave as info."
      }
    }
  }
};

// src/version.ts
var VERSION = package_default.version;

// config/taxonomy.ts
var TAXONOMY_KEY = "config:topics";
function roleForSection(section) {
  const name = section.toLowerCase();
  if (name === "include.keywords") return "keyword";
  if (name.startsWith("search.")) return "search";
  if (name.startsWith("exclude.hard")) return "hard_title";
  if (name.startsWith("exclude.soft")) return "soft_abstract";
  if (name.startsWith("exclude.title")) return "titles";
  if (name.startsWith("context.")) return "context";
  if (name.endsWith("weak_anchor")) return "weak_anchor";
  if (name.endsWith("conditional")) return "conditional";
  return "anchor";
}
__name(roleForSection, "roleForSection");
var SECTION_ORDER = [
  "include.keywords",
  "include.radar_core",
  "include.rf_microwave",
  "include.antennas",
  "include.electromagnetics",
  "include.weak_anchor",
  "include.conditional",
  "context.rf",
  "search.extra",
  "exclude.hard_title",
  "exclude.soft_abstract",
  "exclude.titles"
];
var DEFAULT_TAXONOMY = `# RF paper relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
# Edit from Telegram: /add <section> <term>, /remove <section> <term>
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   ML / 5G / generic methods; never enough on its own
# context.rf            the RF words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text
# search.extra          extra words used only to find papers (no effect on the filter)

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.radar_core]
radar
fmcw
pulse-doppler
doppler radar
mmwave radar
millimeter wave radar
terahertz radar
mimo radar
sar
isar
synthetic aperture radar
inverse synthetic aperture radar
automotive radar
radar signal processing
radar detection
radar tracking
radar imaging
radar cross section
radar sensor
passive radar
cognitive radar
polarimetric radar
quantum radar
gmti
stap
cfar
doa estimation
direction of arrival
micro-doppler
range-doppler
clutter suppression
isac
jcas
integrated sensing and communication
joint communication and sensing
rf sensing
microwave imaging
thz imaging
rf localization

[include.rf_microwave]
rf engineering
microwave engineering
millimeter wave technology
terahertz technology
rf front end
microwave circuit
mmic
rfic
rf integrated circuit
low noise amplifier
power amplifier
microwave mixer
rf oscillator
frequency synthesizer
microwave filter
waveguide component
rf transceiver

[include.antennas]
antenna design
antenna array
leaky wave antenna
reflectarray
transmitarray
antenna measurement
mimo antenna

[include.electromagnetics]
electromagnetic scattering
electromagnetic diffraction
electromagnetic theory
wave propagation
computational electromagnetics
fdtd
inverse scattering
electromagnetic simulation
frequency selective surface
electromagnetic band gap
electromagnetic absorber
reconfigurable intelligent surface

[include.weak_anchor]
phased array
beamforming
beam steering
beam forming
metamaterial
metasurface
metasurface antenna
reconfigurable antenna
rcs
fem
method of moments
guided wave
waveguide

[include.conditional]
5g
6g
machine learning
deep learning
artificial intelligence
neural network
biomedical radar
wireless channel
wireless propagation
compressed sensing

[context.rf]
rf
microwave
mm wave
millimeter
millimeter wave
terahertz
ghz
thz
electromagnetic
antenna
radar
waveguide
mmic
mimo
transceiver
circuit
propagation

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.
microwave
antenna
terahertz
thz
mixer
lna

[exclude.hard_title]
radar chart
radar plot
radar diagram
social radar
radar trial
search and rescue
specific absorption rate

[exclude.soft_abstract]
# Empty by default. Weather radar, ground penetrating radar and radar astronomy are
# real RF/EM sensing topics for this reader, so they are not penalised implicitly.
# "acoustic"/"ultrasonic" are deliberately NOT here either: SAW (surface acoustic wave)
# filters are legitimate RF components.
# To opt in: /add exclude.soft_abstract weather radar

[exclude.titles]
# Title fragments that must always be rejected, regardless of score. Example:
# A Survey of Radar Chart Visualization in Business
`;
var EXPORT_GUIDE_MARKER = "# ===== HOW TO EDIT THIS FILE =====";
var EXPORT_GUIDE = `${EXPORT_GUIDE_MARKER}
# 1. Put each keyword or phrase on its own line, under a [section] header.
# 2. The easiest place for your interests is [include.keywords]:
#    every word there is searched on every run, and a paper that mentions it
#    in the title or abstract is sent to you.
# 3. Other [include.*] sections: specific topics; a match makes a paper relevant.
#    [include.weak_anchor]: words that also mean other things; they only count
#    together with a word from a [context.*] section.
#    [include.conditional]: general words (e.g. "deep learning"); never enough alone.
# 4. To keep papers OUT: [exclude.hard_title] (word in the title = rejected),
#    [exclude.titles] (title fragment = rejected), [exclude.soft_abstract]
#    (word in the abstract lowers the score).
# 5. [search.extra]: extra words only used to find papers.
# 6. Lines starting with # are notes and are ignored. Capital letters don't matter.
# 7. Save the file as .txt and send it back to the bot. You'll get a summary of
#    what changed, and the new list is used from the next scan.
# ==================================
`;

// src/services/taxonomy.ts
function parseTaxonomy(raw) {
  const sections = {};
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      const name = header[1].trim().toLowerCase();
      if (!sections[name]) {
        sections[name] = { name, role: roleForSection(name), terms: [] };
      }
      current = sections[name];
      continue;
    }
    if (!current) continue;
    const term = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (!current.terms.includes(term)) current.terms.push(term);
  }
  return { sections, raw };
}
__name(parseTaxonomy, "parseTaxonomy");
function serializeTaxonomy(t) {
  const lines = [
    "# Paperboy relevance taxonomy \u2014 one term per line, [section] headers, # comments"
  ];
  for (const name of orderedSectionNames(t)) {
    lines.push("", "[" + name + "]");
    lines.push(...t.sections[name].terms);
  }
  return lines.join("\n") + "\n";
}
__name(serializeTaxonomy, "serializeTaxonomy");
function orderedSectionNames(t) {
  const known = SECTION_ORDER.filter((n) => t.sections[n]);
  const extra = Object.keys(t.sections).filter((n) => !SECTION_ORDER.includes(n)).sort();
  return [...known, ...extra];
}
__name(orderedSectionNames, "orderedSectionNames");
function defaultTaxonomy() {
  return parseTaxonomy(DEFAULT_TAXONOMY);
}
__name(defaultTaxonomy, "defaultTaxonomy");
function sectionCounts(t) {
  return orderedSectionNames(t).map((name) => ({
    name,
    role: t.sections[name].role,
    count: t.sections[name].terms.length
  }));
}
__name(sectionCounts, "sectionCounts");
async function loadTaxonomy(env) {
  const stored = await env.PAPER_KV.get(TAXONOMY_KEY);
  if (stored && stored.trim()) return parseTaxonomy(stored);
  const seed = defaultTaxonomy();
  await env.PAPER_KV.put(TAXONOMY_KEY, seed.raw);
  return seed;
}
__name(loadTaxonomy, "loadTaxonomy");
async function saveTaxonomy(env, t) {
  const raw = serializeTaxonomy(t);
  const next = { ...parseTaxonomy(raw), raw, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  await env.PAPER_KV.put(TAXONOMY_KEY, raw);
  return next;
}
__name(saveTaxonomy, "saveTaxonomy");
function resolveSectionName(t, section) {
  const name = section.trim().toLowerCase();
  if (name.includes(".")) return name;
  if (name === "keywords" || name === "keyword") return "include.keywords";
  const match = Object.keys(t.sections).find((n) => n.endsWith("." + name));
  return match || name;
}
__name(resolveSectionName, "resolveSectionName");
function addTerm(t, section, term) {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  if (!value) return { ok: false, message: "Empty term.", taxonomy: t };
  const target = t.sections[name] ?? { name, role: roleForSection(name), terms: [] };
  if (target.terms.includes(value)) {
    return { ok: false, message: "Already in [" + name + "].", taxonomy: t };
  }
  target.terms.push(value);
  return {
    ok: true,
    message: 'Added "' + value + '" to [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: target } }
  };
}
__name(addTerm, "addTerm");
function removeTerm(t, section, term) {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  const target = t.sections[name];
  if (!target) return { ok: false, message: "Unknown section [" + name + "].", taxonomy: t };
  const index = target.terms.indexOf(value);
  if (index === -1) return { ok: false, message: '"' + value + '" is not in [' + name + "].", taxonomy: t };
  const terms = target.terms.slice();
  terms.splice(index, 1);
  return {
    ok: true,
    message: 'Removed "' + value + '" from [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: { ...target, terms } } }
  };
}
__name(removeTerm, "removeTerm");
function diffTaxonomy(before, after) {
  const added = [];
  const removed = [];
  const sectionsAdded = [];
  const sectionsRemoved = [];
  for (const name of orderedSectionNames(after)) {
    if (!before.sections[name]) {
      sectionsAdded.push(name);
      for (const term of after.sections[name].terms) added.push({ section: name, term });
      continue;
    }
    const previous = new Set(before.sections[name].terms);
    for (const term of after.sections[name].terms) {
      if (!previous.has(term)) added.push({ section: name, term });
    }
  }
  for (const name of orderedSectionNames(before)) {
    if (!after.sections[name]) {
      sectionsRemoved.push(name);
      continue;
    }
    const current = new Set(after.sections[name].terms);
    for (const term of before.sections[name].terms) {
      if (!current.has(term)) removed.push({ section: name, term });
    }
  }
  const count = /* @__PURE__ */ __name((tax) => Object.values(tax.sections).reduce((sum, section) => sum + section.terms.length, 0), "count");
  return {
    added,
    removed,
    sectionsAdded,
    sectionsRemoved,
    termCount: count(after),
    previousTermCount: count(before)
  };
}
__name(diffTaxonomy, "diffTaxonomy");
function validateImportedTaxonomy(tax) {
  const names = Object.keys(tax.sections);
  if (names.length === 0) {
    return {
      ok: false,
      reason: "No [section] headers found. Put your keywords under a line that says [include.keywords] (use /export to get a file to start from)."
    };
  }
  const includeTerms = Object.values(tax.sections).filter((s) => s.role === "anchor" || s.role === "keyword").reduce((sum, s) => sum + s.terms.length, 0);
  if (includeTerms === 0) {
    return {
      ok: false,
      reason: "No keywords found. Add at least one line under [include.keywords] (or another [include.\u2026] section). Lines starting with # are ignored."
    };
  }
  return { ok: true };
}
__name(validateImportedTaxonomy, "validateImportedTaxonomy");
function exportTaxonomyText(t) {
  const body = t.raw && t.raw.trim() ? t.raw : serializeTaxonomy(t);
  if (body.includes(EXPORT_GUIDE_MARKER)) return body;
  const withKeywords = /^\s*\[include\.keywords\]\s*$/im.test(body) ? body : "[include.keywords]\n# Your own keywords, one per line.\n\n" + body;
  return EXPORT_GUIDE + "\n" + withKeywords;
}
__name(exportTaxonomyText, "exportTaxonomyText");
function anchorTermCount(t) {
  return Object.values(t.sections).filter((s) => s.role === "anchor" || s.role === "keyword").reduce((sum, s) => sum + s.terms.length, 0);
}
__name(anchorTermCount, "anchorTermCount");

// src/services/backup.ts
var BACKUP_FORMAT = "paperboy-backup";
var BACKUP_FORMAT_VERSION = 1;
var BACKUP_PENDING_KEY = "backup:pending";
var BACKUP_SOFT_LIMIT = 9e5;
var RESTORE_MAX_BYTES = 1e6;
var SETTING_FIELDS = {
  field: /* @__PURE__ */ __name((v) => typeof v === "string" && /^[a-z_]{1,20}$/.test(v), "field"),
  delivery: /* @__PURE__ */ __name((v) => v === "chat" || v === "channel", "delivery"),
  channelId: /* @__PURE__ */ __name((v) => typeof v === "number" && Number.isSafeInteger(v), "channelId"),
  channelTitle: /* @__PURE__ */ __name((v) => typeof v === "string" && v.length <= 256, "channelTitle"),
  utcOffsetMinutes: /* @__PURE__ */ __name((v) => typeof v === "number" && Number.isInteger(v) && v >= -720 && v <= 840, "utcOffsetMinutes"),
  hour: /* @__PURE__ */ __name((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23, "hour"),
  period: /* @__PURE__ */ __name((v) => v === "daily" || v === "twice" || v === "weekly", "period"),
  weekday: /* @__PURE__ */ __name((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6, "weekday"),
  maxPapers: /* @__PURE__ */ __name((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100, "maxPapers"),
  updateMethod: /* @__PURE__ */ __name((v) => v === "notify" || v === "cloudflare" || v === "github", "updateMethod"),
  topicsAsked: /* @__PURE__ */ __name((v) => typeof v === "boolean", "topicsAsked"),
  updatesAsked: /* @__PURE__ */ __name((v) => typeof v === "boolean", "updatesAsked")
};
function pickBackupSettings(s) {
  const out = {};
  for (const [k, ok] of Object.entries(SETTING_FIELDS)) {
    if (k in s && ok(s[k])) out[k] = s[k];
  }
  if ("allowedUserIds" in s) out.allowedUserIds = sanitizeAllowedUserIds(s.allowedUserIds);
  return out;
}
__name(pickBackupSettings, "pickBackupSettings");
function parseJson(raw) {
  if (!raw) return void 0;
  try {
    return JSON.parse(raw);
  } catch {
    return void 0;
  }
}
__name(parseJson, "parseJson");
async function buildBackup(env, now = /* @__PURE__ */ new Date()) {
  const [settingsRaw, topics, review, feedback] = await Promise.all([
    env.PAPER_KV.get(SETTINGS_KEY),
    env.PAPER_KV.get(TAXONOMY_KEY),
    env.PAPER_KV.get(REVIEW_KEY),
    env.PAPER_KV.get(FEEDBACK_AGG_KEY)
  ]);
  const settings = parseJson(settingsRaw);
  const backup = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    botVersion: VERSION,
    createdAt: now.toISOString(),
    settings: settings && typeof settings === "object" ? pickBackupSettings(settings) : {}
  };
  if (topics) backup.topics = topics;
  const r = parseJson(review);
  if (r !== void 0) backup.review = r;
  const f = parseJson(feedback);
  if (f !== void 0) backup.feedback = f;
  if (JSON.stringify(backup).length > BACKUP_SOFT_LIMIT) delete backup.review;
  if (JSON.stringify(backup).length > BACKUP_SOFT_LIMIT) delete backup.feedback;
  return backup;
}
__name(buildBackup, "buildBackup");
function backupFileName(backup) {
  return `paperboy-backup-${backup.botVersion}-${backup.createdAt.slice(0, 10)}.json`;
}
__name(backupFileName, "backupFileName");
function backupText(backup) {
  return JSON.stringify(backup, null, 2);
}
__name(backupText, "backupText");
function summarizeBackup(b) {
  let topicTerms;
  if (typeof b.topics === "string") topicTerms = anchorTermCount(parseTaxonomy(b.topics));
  return {
    botVersion: b.botVersion,
    createdAt: b.createdAt,
    settingsCount: Object.keys(b.settings).length,
    topicTerms,
    hasReview: b.review !== void 0,
    hasFeedback: b.feedback !== void 0
  };
}
__name(summarizeBackup, "summarizeBackup");
function parseBackup(text) {
  if (text.length > RESTORE_MAX_BYTES) return { ok: false, reason: "The file is too large to be a Paperboy backup." };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "That file isn't valid JSON." };
  }
  if (!raw || typeof raw !== "object" || raw.format !== BACKUP_FORMAT) return { ok: false, reason: "That isn't a Paperboy backup file." };
  if (typeof raw.formatVersion !== "number" || raw.formatVersion > BACKUP_FORMAT_VERSION) {
    return { ok: false, reason: "This backup was made by a newer Paperboy. Update the bot first (/update), then send it again." };
  }
  const backup = {
    format: BACKUP_FORMAT,
    formatVersion: raw.formatVersion,
    botVersion: typeof raw.botVersion === "string" ? raw.botVersion.slice(0, 20) : "?",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt.slice(0, 40) : "",
    settings: raw.settings && typeof raw.settings === "object" ? pickBackupSettings(raw.settings) : {}
  };
  if (typeof raw.topics === "string" && raw.topics.trim()) {
    if (Object.keys(parseTaxonomy(raw.topics).sections).length === 0) return { ok: false, reason: "The topic list in this backup is damaged." };
    backup.topics = raw.topics;
  }
  if (raw.review && typeof raw.review === "object") backup.review = raw.review;
  if (raw.feedback && typeof raw.feedback === "object") backup.feedback = raw.feedback;
  return { ok: true, backup };
}
__name(parseBackup, "parseBackup");
async function restoreBackup(env, backup, connected) {
  const current = await loadSettings(env);
  const patch = { ...backup.settings };
  if (patch.allowedUserIds) {
    patch.allowedUserIds = sanitizeAllowedUserIds(
      patch.allowedUserIds,
      typeof current.ownerId === "number" ? [current.ownerId] : []
    );
  }
  if (patch.updateMethod === "cloudflare" && !connected.cloudflare) delete patch.updateMethod;
  if (patch.updateMethod === "github" && !connected.github) delete patch.updateMethod;
  await saveSettings(env, { ...current, ...patch, ownerId: current.ownerId, awaiting: void 0, onboarded: current.onboarded === false ? true : current.onboarded });
  if (typeof backup.topics === "string") await env.PAPER_KV.put(TAXONOMY_KEY, backup.topics);
  if (backup.review !== void 0) await env.PAPER_KV.put(REVIEW_KEY, JSON.stringify(backup.review), { expirationTtl: 86400 * 7 });
  if (backup.feedback !== void 0) {
    await env.PAPER_KV.put(FEEDBACK_AGG_KEY, JSON.stringify(backup.feedback), { expirationTtl: 86400 * RUN_LOG_TTL_DAYS });
  }
}
__name(restoreBackup, "restoreBackup");

// src/services/update.ts
var UPDATE_NOTIFIED_KEY = "update:notified";
var UPDATE_PENDING_KEY = "update:pending";
var GITHUB_KEY = "secret:github_connection";
var REPO_CHOICES_KEY = "update:repo_choices";
var DEFAULT_UPSTREAM_REPO = "mmd-kad/PaperBoy";
var DEFAULT_UPSTREAM_BRANCH = "main";
var MANIFEST_PATH = "update/manifest.json";
var VERSION_PATH = "update/version.json";
var BUNDLE_PATH = "update/bundle.json";
var PENDING_HINT_AFTER_MS = 2 * 3600 * 1e3;
var PENDING_GIVE_UP_MS = 3 * 86400 * 1e3;
var GITHUB_API = "https://api.github.com";
var GITHUB_RAW = "https://raw.githubusercontent.com";
var USER_AGENT = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
var REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
var BRANCH_RE = /^[A-Za-z0-9_./-]+$/;
function parseVersion(v) {
  const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}
__name(parseVersion, "parseVersion");
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}
__name(compareVersions, "compareVersions");
function isNewer(remote, local = VERSION) {
  return compareVersions(remote, local) > 0;
}
__name(isNewer, "isNewer");
var WORKER_PATH = "update/worker.js";
function parseVersionInfo(raw) {
  const v = raw;
  if (!v || typeof v !== "object") return null;
  if (!parseVersion(v.version)) return null;
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) return null;
  if (v.bundle !== BUNDLE_PATH) return null;
  return {
    version: v.version,
    released: typeof v.released === "string" ? v.released : void 0,
    notes: Array.isArray(v.notes) ? v.notes.filter((n) => typeof n === "string").slice(0, 15) : [],
    bundle: v.bundle,
    sha256: v.sha256,
    aiModels: Array.isArray(v.aiModels) ? v.aiModels.filter((m) => typeof m === "string" && /^@cf\/[A-Za-z0-9_.\/-]{1,80}$/.test(m)).slice(0, 5) : void 0,
    wrangler_changes: Array.isArray(v.wrangler_changes) ? v.wrangler_changes.filter((n) => typeof n === "string").slice(0, 10) : void 0,
    ...v.worker === WORKER_PATH && typeof v.worker_sha256 === "string" && /^[0-9a-f]{64}$/.test(v.worker_sha256) ? {
      worker: v.worker,
      worker_sha256: v.worker_sha256,
      main_module: typeof v.main_module === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v.main_module) ? v.main_module : "worker.js",
      compatibility_date: typeof v.compatibility_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.compatibility_date) ? v.compatibility_date : void 0,
      compatibility_flags: Array.isArray(v.compatibility_flags) ? v.compatibility_flags.filter((f) => typeof f === "string" && /^[a-z0-9_]{1,64}$/.test(f)).slice(0, 20) : void 0
    } : {}
  };
}
__name(parseVersionInfo, "parseVersionInfo");
function upstreamOf(env) {
  const repo = String(env.UPSTREAM_REPO || "").trim();
  const branch = String(env.UPSTREAM_BRANCH || "").trim();
  return {
    repo: REPO_RE.test(repo) ? repo : DEFAULT_UPSTREAM_REPO,
    branch: BRANCH_RE.test(branch) ? branch : DEFAULT_UPSTREAM_BRANCH
  };
}
__name(upstreamOf, "upstreamOf");
async function fetchLatestVersion(env, ref) {
  const { repo, branch } = upstreamOf(env);
  try {
    const res = await fetch(`${GITHUB_RAW}/${repo}/${ref || branch}/${VERSION_PATH}`, {
      headers: { "User-Agent": USER_AGENT, "Cache-Control": "no-cache" }
    });
    if (!res.ok) return null;
    return parseVersionInfo(await res.json());
  } catch {
    return null;
  }
}
__name(fetchLatestVersion, "fetchLatestVersion");
function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
async function sha256Hex(bytes) {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}
__name(sha256Hex, "sha256Hex");
async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(header.length + body.length);
  all.set(header, 0);
  all.set(body, header.length);
  return toHex(await crypto.subtle.digest("SHA-1", all));
}
__name(gitBlobSha, "gitBlobSha");
function looksLikeGitHubToken(text) {
  return /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})$/.test(String(text || "").trim());
}
__name(looksLikeGitHubToken, "looksLikeGitHubToken");
function redactSecrets(text) {
  return String(text || "").replace(/(github_pat_|gh[pousr]_)[A-Za-z0-9_]{8,}/g, "$1[redacted]").replace(/[A-Za-z0-9_-]{36,}/g, "[redacted]");
}
__name(redactSecrets, "redactSecrets");
async function loadConnection(env) {
  const envToken = String(env.GITHUB_TOKEN || "").trim();
  const envRepo = String(env.GITHUB_REPO || "").trim();
  if (envToken && REPO_RE.test(envRepo)) return { token: envToken, repo: envRepo, source: "env" };
  const raw = await env.PAPER_KV.get(GITHUB_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && typeof c.repo === "string" && REPO_RE.test(c.repo)) {
      return { token: c.token, repo: c.repo, source: "kv", connectedAt: c.connectedAt };
    }
  } catch {
  }
  return null;
}
__name(loadConnection, "loadConnection");
async function saveConnection(env, token, repo) {
  await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token, repo, connectedAt: (/* @__PURE__ */ new Date()).toISOString() }));
}
__name(saveConnection, "saveConnection");
async function deleteConnection(env) {
  await env.PAPER_KV.delete(GITHUB_KEY);
  await env.PAPER_KV.delete(REPO_CHOICES_KEY);
}
__name(deleteConnection, "deleteConnection");
async function gh(token, method, path, body, accept = "application/vnd.github+json") {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
      ...body !== void 0 ? { "Content-Type": "application/json" } : {}
    },
    body: body !== void 0 ? JSON.stringify(body) : void 0
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
  }
  const rateLimited = res.status === 429 || res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(String(data?.message || "")));
  return { status: res.status, data, rateLimited };
}
__name(gh, "gh");
async function discoverRepos(token) {
  const list = await gh(token, "GET", "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator");
  if (list.status === 401) return { ok: false, code: "bad_token" };
  if (list.rateLimited) return { ok: false, code: "rate_limited" };
  if (list.status !== 200 || !Array.isArray(list.data)) return { ok: false, code: "error", detail: `GitHub said ${list.status}` };
  const names = list.data.map((r) => String(r.full_name || "")).filter((n) => REPO_RE.test(n));
  const likely = /* @__PURE__ */ __name((n) => /paper.?(sift|boy)/i.test(n) ? 0 : 1, "likely");
  const candidates = [...names].sort((a, b) => likely(a) - likely(b)).slice(0, 6);
  const found = [];
  for (const repo of candidates) {
    const pkg = await gh(token, "GET", `/repos/${repo}/contents/package.json`, void 0, "application/vnd.github.raw+json");
    if (pkg.rateLimited) break;
    if (pkg.status !== 200) continue;
    const parsed = typeof pkg.data === "string" ? safeJson(pkg.data) : pkg.data;
    if (parsed && (parsed.name === "paperboy" || parsed.name === "papersift")) found.push(repo);
  }
  return found.length ? { ok: true, repos: found } : { ok: false, code: "none_found" };
}
__name(discoverRepos, "discoverRepos");
function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
__name(safeJson, "safeJson");
async function checkWriteAccess(token, repo) {
  const r = await gh(token, "POST", `/repos/${repo}/git/blobs`, { content: "paperboy write check", encoding: "utf-8" });
  if (r.status === 201) return "ok";
  if (r.status === 401) return "bad_token";
  if (r.rateLimited) return "rate_limited";
  return "no_write";
}
__name(checkWriteAccess, "checkWriteAccess");
function isProtectedPath(path) {
  return path === "wrangler.toml" || path === "wrangler.jsonc" || path === "wrangler.json" || path.startsWith(".dev.vars") || path.startsWith(".github/") || path.startsWith(".git/") || path.includes("..") || path.startsWith("/");
}
__name(isProtectedPath, "isProtectedPath");
function planUpdate(args) {
  const existing = new Map(args.tree.filter((e) => e.type === "blob").map((e) => [e.path, e]));
  const entries = [];
  const changed = [];
  const added = [];
  const deleted = [];
  const newPaths = Object.keys(args.files).filter((p) => !isProtectedPath(p) && !p.startsWith("update/")).sort();
  for (const path of newPaths) {
    const current = existing.get(path);
    if (current && current.sha === args.blobShas[path]) continue;
    const mode = current?.mode === "100755" ? "100755" : "100644";
    entries.push({ path, mode, type: "blob", content: args.files[path] });
    (current ? changed : added).push(path);
  }
  const keep = new Set(newPaths);
  for (const path of args.previousManifest) {
    if (typeof path !== "string" || isProtectedPath(path) || path.startsWith("update/")) continue;
    if (keep.has(path) || !existing.has(path)) continue;
    entries.push({ path, mode: existing.get(path).mode || "100644", type: "blob", sha: null });
    deleted.push(path);
  }
  if (entries.length > 0) {
    entries.push({ path: MANIFEST_PATH, mode: "100644", type: "blob", content: JSON.stringify(newPaths, null, 2) + "\n" });
    entries.push({ path: VERSION_PATH, mode: "100644", type: "blob", content: args.versionText });
    if (existing.has(BUNDLE_PATH)) entries.push({ path: BUNDLE_PATH, mode: "100644", type: "blob", sha: null });
  }
  return { entries, changed, added, deleted };
}
__name(planUpdate, "planUpdate");
function ghFailure(r, what, notFound = "not_found") {
  if (r.status === 401) return { ok: false, code: "bad_token" };
  if (r.rateLimited) return { ok: false, code: "rate_limited" };
  if (r.status === 404) return { ok: false, code: notFound, detail: what };
  if (r.status === 403) return { ok: false, code: "no_access", detail: what };
  if (r.status === 409 || r.status === 422) return { ok: false, code: "conflict", detail: `${what}: ${r.data?.message || r.status}` };
  return { ok: false, code: "error", detail: `${what}: GitHub said ${r.status}` };
}
__name(ghFailure, "ghFailure");
async function applyUpdate(env, conn) {
  const { repo: upstream, branch: upstreamBranch } = upstreamOf(env);
  const token = conn.token;
  const head = await gh(token, "GET", `/repos/${upstream}/commits/${encodeURIComponent(upstreamBranch)}`);
  if (head.status !== 200 || typeof head.data?.sha !== "string") {
    const f = ghFailure(head, "upstream commit");
    return f.ok === false && (f.code === "bad_token" || f.code === "rate_limited") ? f : { ok: false, code: "upstream", detail: "could not read the Paperboy release" };
  }
  const pinned = head.data.sha;
  const info = await fetchLatestVersion(env, pinned);
  if (!info) return { ok: false, code: "upstream", detail: "no valid update/version.json in the release" };
  if (!isNewer(info.version)) return { ok: false, code: "up_to_date" };
  let bundleBytes;
  try {
    const res = await fetch(`${GITHUB_RAW}/${upstream}/${pinned}/${BUNDLE_PATH}`, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `bundle download failed (${res.status})` };
    bundleBytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return { ok: false, code: "upstream", detail: "bundle download failed" };
  }
  if (await sha256Hex(bundleBytes) !== info.sha256) return { ok: false, code: "hash_mismatch" };
  const bundle = safeJson(new TextDecoder().decode(bundleBytes));
  if (!bundle || bundle.version !== info.version || !bundle.files || typeof bundle.files !== "object") {
    return { ok: false, code: "upstream", detail: "bundle does not match version.json" };
  }
  const files = {};
  for (const [path, content] of Object.entries(bundle.files)) if (typeof content === "string") files[path] = content;
  const repoInfo = await gh(token, "GET", `/repos/${conn.repo}`);
  if (repoInfo.status !== 200) return ghFailure(repoInfo, "your repository");
  const branch = String(repoInfo.data?.default_branch || "main");
  const ref = await gh(token, "GET", `/repos/${conn.repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  if (ref.status !== 200) return ghFailure(ref, "your branch");
  const parent = String(ref.data?.object?.sha || "");
  const commit = await gh(token, "GET", `/repos/${conn.repo}/git/commits/${parent}`);
  if (commit.status !== 200) return ghFailure(commit, "your latest commit");
  const baseTree = String(commit.data?.tree?.sha || "");
  const tree = await gh(token, "GET", `/repos/${conn.repo}/git/trees/${baseTree}?recursive=1`);
  if (tree.status !== 200) return ghFailure(tree, "your files");
  if (tree.data?.truncated) return { ok: false, code: "error", detail: "your repository is too large to update automatically" };
  const entries = Array.isArray(tree.data?.tree) ? tree.data.tree : [];
  let previousManifest = [];
  const manifestEntry = entries.find((e) => e.path === MANIFEST_PATH && e.type === "blob");
  if (manifestEntry?.sha) {
    const blob = await gh(token, "GET", `/repos/${conn.repo}/git/blobs/${manifestEntry.sha}`);
    if (blob.status === 200 && typeof blob.data?.content === "string") {
      const parsed = safeJson(atob(blob.data.content.replace(/\s+/g, "")));
      if (Array.isArray(parsed)) previousManifest = parsed.filter((p) => typeof p === "string");
    }
  }
  const blobShas = {};
  for (const [path, content] of Object.entries(files)) blobShas[path] = await gitBlobSha(content);
  const versionText2 = JSON.stringify(info, null, 2) + "\n";
  const plan = planUpdate({ files, blobShas, tree: entries, previousManifest, versionText: versionText2 });
  if (plan.entries.length === 0) return { ok: false, code: "up_to_date" };
  const newTree = await gh(token, "POST", `/repos/${conn.repo}/git/trees`, { base_tree: baseTree, tree: plan.entries });
  if (newTree.status !== 201) return ghFailure(newTree, "writing files", "no_access");
  const newCommit = await gh(token, "POST", `/repos/${conn.repo}/git/commits`, {
    message: `Update Paperboy to v${info.version}`,
    tree: newTree.data.sha,
    parents: [parent]
  });
  if (newCommit.status !== 201) return ghFailure(newCommit, "creating the commit", "no_access");
  const moved = await gh(token, "PATCH", `/repos/${conn.repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    sha: newCommit.data.sha,
    force: false
  });
  if (moved.status !== 200) return ghFailure(moved, "updating your branch", "no_access");
  return {
    ok: true,
    version: info.version,
    commit: String(newCommit.data.sha),
    changed: plan.changed.length,
    added: plan.added.length,
    deleted: plan.deleted.length,
    wranglerChanges: info.wrangler_changes || []
  };
}
__name(applyUpdate, "applyUpdate");
async function setPendingUpdate(env, p) {
  await env.PAPER_KV.put(UPDATE_PENDING_KEY, JSON.stringify(p), { expirationTtl: 7 * 86400 });
}
__name(setPendingUpdate, "setPendingUpdate");
function decidePending(p, running, now) {
  if (!p) return { kind: "none" };
  if (compareVersions(running, p.target) >= 0) return { kind: "confirm", pending: p };
  if (now - p.requestedAt > PENDING_GIVE_UP_MS) return { kind: "expire", pending: p };
  if (!p.hinted && now - p.requestedAt > PENDING_HINT_AFTER_MS) return { kind: "hint", pending: p };
  return { kind: "none" };
}
__name(decidePending, "decidePending");
async function loadPending(env) {
  const raw = await env.PAPER_KV.get(UPDATE_PENDING_KEY);
  if (!raw) return null;
  const p = safeJson(raw);
  return p && typeof p.target === "string" && typeof p.chatId === "number" ? p : null;
}
__name(loadPending, "loadPending");
async function shouldNotify(env, info) {
  if (!info || !isNewer(info.version)) return false;
  return await env.PAPER_KV.get(UPDATE_NOTIFIED_KEY) !== info.version;
}
__name(shouldNotify, "shouldNotify");
async function markNotified(env, version) {
  await env.PAPER_KV.put(UPDATE_NOTIFIED_KEY, version, { expirationTtl: 180 * 86400 });
}
__name(markNotified, "markNotified");
function tokenCreationUrl() {
  const description = "Lets your Paperboy bot update its own code. Under Repository access choose Only select repositories and pick your Paperboy repository.";
  return `https://github.com/settings/personal-access-tokens/new?name=Paperboy+updates&description=${encodeURIComponent(description)}&expires_in=366&contents=write`;
}
__name(tokenCreationUrl, "tokenCreationUrl");

// src/services/cf_update.ts
var CF_KEY = "secret:cloudflare_connection";
var CF_CHOICES_KEY = "update:cf_choices";
var CF_API = "https://api.cloudflare.com/client/v4";
var GITHUB_RAW2 = "https://raw.githubusercontent.com";
var USER_AGENT2 = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
var ACCOUNT_RE = /^[0-9a-f]{32}$/;
var SCRIPT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
function looksLikeCloudflareToken(text) {
  return /^[A-Za-z0-9_-]{30,120}$/.test(String(text || "").trim());
}
__name(looksLikeCloudflareToken, "looksLikeCloudflareToken");
function cloudflareTokenUrl(kind = "update") {
  const keys = [{ key: "workers_scripts", type: "edit" }];
  if (kind === "install") keys.push({ key: "workers_kv_storage", type: "edit" });
  keys.push({ key: "account_settings", type: "read" });
  const perms = encodeURIComponent(JSON.stringify(keys));
  return `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${perms}&accountId=%2A&zoneId=all&name=${encodeURIComponent("Paperboy")}`;
}
__name(cloudflareTokenUrl, "cloudflareTokenUrl");
function scriptNameFromOrigin(origin) {
  try {
    const host = new URL(String(origin || "")).hostname.toLowerCase();
    const parts = host.split(".");
    if (parts.length === 4 && parts[2] === "workers" && parts[3] === "dev" && SCRIPT_RE.test(parts[0])) return parts[0];
  } catch {
  }
  return null;
}
__name(scriptNameFromOrigin, "scriptNameFromOrigin");
async function loadCfConnection(env) {
  const t = String(env.CF_API_TOKEN || "").trim();
  const a = String(env.CF_ACCOUNT_ID || "").trim();
  const s = String(env.CF_SCRIPT_NAME || "").trim();
  if (t && ACCOUNT_RE.test(a) && SCRIPT_RE.test(s)) return { token: t, accountId: a, scriptName: s, source: "env" };
  const raw = await env.PAPER_KV.get(CF_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && ACCOUNT_RE.test(c.accountId) && SCRIPT_RE.test(c.scriptName)) {
      return { token: c.token, accountId: c.accountId, scriptName: c.scriptName, source: "kv" };
    }
  } catch {
  }
  return null;
}
__name(loadCfConnection, "loadCfConnection");
async function saveCfConnection(env, c) {
  await env.PAPER_KV.put(CF_KEY, JSON.stringify({ ...c, connectedAt: (/* @__PURE__ */ new Date()).toISOString() }));
}
__name(saveCfConnection, "saveCfConnection");
async function deleteCfConnection(env) {
  await env.PAPER_KV.delete(CF_KEY);
  await env.PAPER_KV.delete(CF_CHOICES_KEY);
}
__name(deleteCfConnection, "deleteCfConnection");
async function forgetCfToken(env) {
  const conn = await loadCfConnection(env);
  await deleteCfConnection(env);
  if (!conn || conn.source !== "env") return { secret: "none" };
  const r = await cf(conn.token, "DELETE", `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/secrets/CF_API_TOKEN`);
  return { secret: r.status === 200 || r.status === 404 ? "deleted" : "failed" };
}
__name(forgetCfToken, "forgetCfToken");
async function cf(token, method, path, body, contentType) {
  const headers = { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT2 };
  if (contentType) headers["Content-Type"] = contentType;
  try {
    const res = await fetch(`${CF_API}${path}`, { method, headers, body: body ?? void 0 });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}
__name(cf, "cf");
function failure(r) {
  if (r.status === 401) return "bad_token";
  if (r.status === 403) return "no_access";
  if (r.status === 404) return "not_found";
  if (r.status === 429) return "rate_limited";
  return "error";
}
__name(failure, "failure");
async function discoverCfTarget(token, origin) {
  const accounts = await cf(token, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return { ok: false, code: failure(accounts) };
  const list = accounts.data.result.filter((a) => typeof a?.id === "string" && ACCOUNT_RE.test(a.id)).slice(0, 5);
  if (list.length === 0) return { ok: false, code: "none_found" };
  const guess = scriptNameFromOrigin(origin);
  const found = [];
  for (const a of list) {
    if (guess) {
      const s = await cf(token, "GET", `/accounts/${a.id}/workers/scripts/${guess}/settings`);
      if (s.status === 200 && hasPaperKv(s.data?.result)) {
        found.push({ accountId: a.id, scriptName: guess, label: `${guess} (${String(a.name || a.id).slice(0, 30)})` });
        continue;
      }
      if (s.status === 401) return { ok: false, code: "bad_token" };
    }
    const scripts = await cf(token, "GET", `/accounts/${a.id}/workers/scripts`);
    if (scripts.status === 200 && Array.isArray(scripts.data?.result)) {
      for (const sc of scripts.data.result.slice(0, 10)) {
        const name = String(sc?.id || "");
        if (SCRIPT_RE.test(name) && name !== guess) found.push({ accountId: a.id, scriptName: name, label: `${name} (${String(a.name || a.id).slice(0, 30)})` });
      }
    }
  }
  const exact = found.filter((f) => f.scriptName === guess);
  if (exact.length === 1) return { ok: true, accountId: exact[0].accountId, scriptName: exact[0].scriptName };
  if (found.length === 0) return { ok: false, code: "none_found" };
  return { ok: true, choose: found.slice(0, 8) };
}
__name(discoverCfTarget, "discoverCfTarget");
function hasPaperKv(settings) {
  return Array.isArray(settings?.bindings) && settings.bindings.some((b) => b?.name === "PAPER_KV");
}
__name(hasPaperKv, "hasPaperKv");
function buildUploadMetadata(info, currentSettings) {
  const bindings = (Array.isArray(currentSettings?.bindings) ? currentSettings.bindings : []).filter((b) => typeof b?.name === "string" && b.name).map((b) => ({ type: "inherit", name: b.name, version_id: "latest" }));
  if (!bindings.some((b) => b.name === "AI")) bindings.push({ type: "ai", name: "AI" });
  const meta = {
    main_module: info.main_module || "worker.js",
    bindings,
    compatibility_date: info.compatibility_date || currentSettings?.compatibility_date,
    compatibility_flags: info.compatibility_flags ?? currentSettings?.compatibility_flags ?? [],
    annotations: { "workers/message": `Paperboy ${info.version} (in-bot update)` }
  };
  for (const k of ["observability", "placement"]) {
    const v = currentSettings?.[k];
    if (v && typeof v === "object" && Object.keys(v).length) meta[k] = v;
  }
  if (Array.isArray(currentSettings?.tail_consumers) && currentSettings.tail_consumers.length) meta.tail_consumers = currentSettings.tail_consumers;
  if (typeof currentSettings?.logpush === "boolean") meta.logpush = currentSettings.logpush;
  return meta;
}
__name(buildUploadMetadata, "buildUploadMetadata");
async function applyCloudflareUpdate(env, conn) {
  const info = await fetchLatestVersion(env);
  if (!info) return { ok: false, code: "upstream", detail: "no valid update/version.json" };
  if (!isNewer(info.version)) return { ok: false, code: "up_to_date" };
  if (info.worker !== WORKER_PATH || !info.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return dl;
  const bytes = dl.bytes;
  const base = `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}`;
  const settings = await cf(conn.token, "GET", `${base}/settings`);
  if (settings.status !== 200) return { ok: false, code: failure(settings) };
  if (!hasPaperKv(settings.data?.result)) return { ok: false, code: "not_this_bot" };
  const before = await cf(conn.token, "GET", `${base}/schedules`);
  const crons = before.status === 200 && Array.isArray(before.data?.result?.schedules) ? before.data.result.schedules.filter((s) => typeof s?.cron === "string").map((s) => ({ cron: s.cron })) : [];
  const deps = await cf(conn.token, "GET", `${base}/deployments`);
  const previousVersionId = deps.status === 200 ? liveVersionId(deps.data) : void 0;
  const form = new FormData();
  const meta = buildUploadMetadata(info, settings.data.result);
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule = String(meta.main_module);
  form.append(mainModule, new File([bytes], mainModule, { type: "application/javascript+module" }));
  const put = await cf(conn.token, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const code = failure(put);
    const msg = Array.isArray(put.data?.errors) && put.data.errors[0]?.message ? String(put.data.errors[0].message).slice(0, 160) : void 0;
    return { ok: false, code, detail: msg };
  }
  let restoredCrons = false;
  if (crons.length) {
    const after = await cf(conn.token, "GET", `${base}/schedules`);
    const now = after.status === 200 && Array.isArray(after.data?.result?.schedules) ? after.data.result.schedules : null;
    if (now !== null && now.length === 0) {
      await cf(conn.token, "PUT", `${base}/schedules`, JSON.stringify(crons), "application/json");
      restoredCrons = true;
    }
  }
  return { ok: true, version: info.version, restoredCrons, previousVersionId };
}
__name(applyCloudflareUpdate, "applyCloudflareUpdate");
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function liveVersionId(data) {
  const list = Array.isArray(data?.result?.deployments) ? data.result.deployments : [];
  if (!list.length) return void 0;
  const newest = [...list].sort((a, b) => String(b?.created_on || "").localeCompare(String(a?.created_on || "")))[0];
  const versions = Array.isArray(newest?.versions) ? newest.versions : [];
  const full = versions.find((v) => Number(v?.percentage) === 100 && UUID_RE.test(String(v?.version_id || "")));
  return full ? String(full.version_id) : void 0;
}
__name(liveVersionId, "liveVersionId");
async function rollbackCloudflare(conn, versionId, message = "Paperboy: undo update") {
  if (!UUID_RE.test(versionId)) return { ok: false, code: "error", detail: "no earlier version recorded" };
  const r = await cf(
    conn.token,
    "POST",
    `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/deployments`,
    JSON.stringify({ strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], annotations: { "workers/message": message } }),
    "application/json"
  );
  if (r.status === 200 && r.data?.success !== false) return { ok: true };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : void 0;
  if (r.status === 400 && msg && /secret/i.test(msg)) return { ok: false, code: "secret_changed", detail: msg };
  return { ok: false, code: failure(r), detail: msg };
}
__name(rollbackCloudflare, "rollbackCloudflare");
async function downloadWorker(env, info) {
  if (info.worker !== WORKER_PATH || !info.worker_sha256) return { ok: false, code: "upstream", detail: "this release has no prebuilt worker" };
  const { repo, branch } = upstreamOf(env);
  let bytes;
  try {
    const res = await fetch(`${GITHUB_RAW2}/${repo}/${branch}/${WORKER_PATH}`, { headers: { "User-Agent": USER_AGENT2, "Cache-Control": "no-cache" } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `worker download failed (${res.status})` };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return { ok: false, code: "upstream", detail: "worker download failed" };
  }
  if (await sha256Hex(bytes) !== info.worker_sha256) return { ok: false, code: "hash_mismatch" };
  return { ok: true, bytes };
}
__name(downloadWorker, "downloadWorker");
function manualWorkerUrl(env) {
  const { repo, branch } = upstreamOf(env);
  return `https://github.com/${repo}/blob/${branch}/${WORKER_PATH}`;
}
__name(manualWorkerUrl, "manualWorkerUrl");

// src/handlers/backup_ui.ts
function backupMenuScreen() {
  return {
    text: "<b>Backup &amp; restore</b>\n\nA backup is one small file with your settings, your topic list (including phrases learned from /review), the review queue and your \u{1F44D}/\u{1F44E} tally. It never contains tokens or keys.\n\nI also send one automatically before every update.\n\n<b>To restore:</b> send a backup file (<code>paperboy-backup-\u2026.json</code>) back to me in this chat. I'll show what's in it before changing anything.",
    keyboard: {
      inline_keyboard: [
        [{ text: "\u{1F4E6} Send me a backup", callback_data: "b|send" }],
        [{ text: "\u2B05 Settings", callback_data: "s|m|menu" }]
      ]
    }
  };
}
__name(backupMenuScreen, "backupMenuScreen");
async function sendBackup(env, chatId, logger, why = "manual", targetVersion) {
  let backup;
  try {
    backup = await buildBackup(env);
  } catch (e) {
    logger.error("backup: could not read storage");
    return { ok: false, description: "could not read storage" };
  }
  const caption = why === "update" ? `\u{1F4E6} <b>Backup before updating${targetVersion ? ` to ${escapeHtml(targetVersion)}` : ""}.</b> Keep it: if anything goes wrong, send this file back to me to restore.` : "\u{1F4E6} <b>Your Paperboy backup.</b> Send this file back to me any time to restore it. It contains no tokens or keys.";
  const sent = await sendTelegramDocument(env.TELEGRAM_BOT_TOKEN, chatId, backupFileName(backup), backupText(backup), caption);
  if (!sent.ok) logger.warn(`backup: sendDocument failed: ${sent.description}`);
  else logger.info(`backup sent (${why})`);
  return sent;
}
__name(sendBackup, "sendBackup");
function restoreSummaryText(b) {
  const s = summarizeBackup(b);
  const lines = [
    "<b>Restore this backup?</b>",
    "",
    `Made by Paperboy ${escapeHtml(s.botVersion)}${s.createdAt ? ` on ${escapeHtml(s.createdAt.slice(0, 10))}` : ""}.`,
    `\u2022 Settings: ${s.settingsCount} (delivery, schedule, papers per delivery, updates)`
  ];
  if (s.topicTerms !== void 0) lines.push(`\u2022 Topic list: ${s.topicTerms} keywords and topics \u2014 replaces your current list`);
  if (s.hasReview) lines.push("\u2022 Review queue");
  if (s.hasFeedback) lines.push("\u2022 \u{1F44D}/\u{1F44E} tally");
  lines.push("", "Your owner, tokens and keys stay exactly as they are now.");
  return lines.join("\n");
}
__name(restoreSummaryText, "restoreSummaryText");
async function handleBackupDocument(env, chatId, doc, logger) {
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
    inline_keyboard: [[{ text: "\u267B\uFE0F Restore", callback_data: "b|ok" }, { text: "Cancel", callback_data: "b|no" }]]
  });
}
__name(handleBackupDocument, "handleBackupDocument");
async function handleBackupCallback(env, query, parts, logger) {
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
    await answerCallbackQuery(env, query.id, "Preparing\u2026", logger);
    const r = await sendBackup(env, chatId, logger, "manual");
    if (!r.ok) await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "I couldn't send the backup just now. Try again in a minute.", logger);
  } else if (action === "ok") {
    const raw = await env.PAPER_KV.get(BACKUP_PENDING_KEY);
    const parsed = raw ? parseBackup(raw) : null;
    if (!parsed || !parsed.ok) {
      await answerCallbackQuery(env, query.id, "Too late \u2014 send the file again.", logger);
      return new Response("OK");
    }
    await answerCallbackQuery(env, query.id, "Restoring\u2026", logger);
    await restoreBackup(env, parsed.backup, {
      cloudflare: !!await loadCfConnection(env),
      github: !!await loadConnection(env)
    });
    await env.PAPER_KV.delete(BACKUP_PENDING_KEY);
    const done = "\u2705 <b>Backup restored.</b> Check it with /settings.";
    if (messageId) await editMessage(env, chatId, messageId, done, void 0, logger);
    else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, done, logger);
    logger.info("backup restored");
  } else if (action === "no") {
    await env.PAPER_KV.delete(BACKUP_PENDING_KEY);
    await answerCallbackQuery(env, query.id, "Cancelled", logger);
    if (messageId) await editMessage(env, chatId, messageId, "Cancelled. Nothing was changed.", void 0, logger);
  } else {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  }
  return new Response("OK");
}
__name(handleBackupCallback, "handleBackupCallback");

// src/services/semantic.ts
var LEARN_KEY = "learn:centroid";
var SEMANTIC_RESCUE_MIN = 0.3;
var SEMANTIC_MAX_POINTS = 2;
var FEEDBACK_MAX_POINTS = 1.5;
var THRESHOLD_ADJ_MIN = -0.5;
var THRESHOLD_ADJ_MAX = 1.5;
var STOPWORDS = new Set(
  "a an the and or of for in on to with by from at as is are was were be been we our this that these those it its using use used based via per et al paper study results method approach proposed novel new analysis design system systems performance show shows shown demonstrate demonstrates however also can could may might than then into over under between two three one first second high low large small".split(" ")
);
function stemLite(word) {
  let w = word;
  if (w.length > 6 && w.endsWith("ation")) w = w.slice(0, -5) + "ate";
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length <= 3) return w;
  if (w.endsWith("ss") || w.endsWith("us") || w.endsWith("is") || w.endsWith("ics")) return w;
  if (w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}
__name(stemLite, "stemLite");
var CONCEPT_EXPANSIONS = /* @__PURE__ */ new Map([
  ["electronic", ["rf"]],
  ["electronically", ["rf"]],
  ["radiating", ["antenna"]],
  ["sidelobe", ["antenna", "array"]],
  ["sidelobes", ["antenna", "array"]]
]);
function tokenize(text) {
  if (!text) return [];
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ");
  const out = [];
  for (const raw of words) {
    if (!raw || STOPWORDS.has(raw)) continue;
    if (raw.length < 3 && !/\d/.test(raw) && raw !== "rf" && raw !== "ml" && raw !== "ai") continue;
    out.push(stemLite(raw));
    const expansion = CONCEPT_EXPANSIONS.get(raw);
    if (expansion) out.push(...expansion);
  }
  return out;
}
__name(tokenize, "tokenize");
function features(tokens) {
  const out = tokens.slice();
  for (let i = 0; i + 1 < tokens.length; i++) out.push(tokens[i] + "_" + tokens[i + 1]);
  return out;
}
__name(features, "features");
function addWeighted(vec, feats, weight) {
  for (const f of feats) vec.set(f, (vec.get(f) || 0) + weight);
}
__name(addWeighted, "addWeighted");
function paperVector(title, abstract, venue) {
  const vec = /* @__PURE__ */ new Map();
  addWeighted(vec, features(tokenize(title)), 3);
  addWeighted(vec, features(tokenize(abstract)), 1);
  if (venue) addWeighted(vec, features(tokenize(venue)), 0.5);
  for (const [k, v] of vec) vec.set(k, 1 + Math.log(v));
  return vec;
}
__name(paperVector, "paperVector");
var PROFILE_ROLES = /* @__PURE__ */ new Set(["anchor", "keyword", "weak_anchor", "conditional", "context"]);
function buildProfiles(taxonomy) {
  const docs = [];
  for (const section of Object.values(taxonomy.sections)) {
    if (!PROFILE_ROLES.has(section.role) || section.terms.length === 0) continue;
    const counts = /* @__PURE__ */ new Map();
    const w = section.role === "keyword" ? 2 : section.role === "conditional" ? 0.5 : 1;
    for (const term of section.terms) {
      const toks = tokenize(term);
      addWeighted(counts, features(toks), w);
      if (toks.length > 1) addWeighted(counts, [toks.join("_")], w);
    }
    if (counts.size) docs.push({ name: section.name, role: section.role, counts });
  }
  const df = /* @__PURE__ */ new Map();
  for (const doc of docs) for (const k of doc.counts.keys()) df.set(k, (df.get(k) || 0) + 1);
  const n = Math.max(docs.length, 1);
  const idf = /* @__PURE__ */ new Map();
  let maxIdf = 1;
  for (const [k, d] of df) {
    const v = Math.log(1 + n / d);
    idf.set(k, v);
    if (v > maxIdf) maxIdf = v;
  }
  const topics = docs.map((doc) => {
    const vec = /* @__PURE__ */ new Map();
    let norm = 0;
    for (const [k, c] of doc.counts) {
      const v = (1 + Math.log(c)) * (idf.get(k) || maxIdf);
      vec.set(k, v);
      norm += v * v;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [k, v] of vec) vec.set(k, v / norm);
    return { name: doc.name, role: doc.role, vec };
  });
  const contextVocab = /* @__PURE__ */ new Set();
  for (const doc of docs) {
    if (doc.role !== "context") continue;
    for (const k of doc.counts.keys()) if (!k.includes("_")) contextVocab.add(k);
  }
  return { topics, contextVocab, idf, maxIdf };
}
__name(buildProfiles, "buildProfiles");
function cosineWithIdf(paper, profile, idf, maxIdf) {
  let dot = 0;
  let paperNorm = 0;
  for (const [k, v] of paper) {
    const w = v * (idf.get(k) ?? maxIdf * 0.5);
    paperNorm += w * w;
    const p = profile.get(k);
    if (p) dot += w * p;
  }
  if (paperNorm === 0 || dot === 0) return 0;
  return dot / Math.sqrt(paperNorm);
}
__name(cosineWithIdf, "cosineWithIdf");
function semanticScore(title, abstract, venue, profiles) {
  if (profiles.topics.length === 0) return { score: 0, topic: "", second: 0, role: "", contextSignal: false };
  const vec = paperVector(title, abstract, venue);
  let best = 0;
  let second = 0;
  let topic = "";
  let role = "";
  for (const t of profiles.topics) {
    const cap = t.role === "context" || t.role === "conditional" ? 0.6 : 1;
    const s = Math.min(cosineWithIdf(vec, t.vec, profiles.idf, profiles.maxIdf), cap);
    if (s > best) {
      second = best;
      best = s;
      topic = t.name;
      role = t.role;
    } else if (s > second) {
      second = s;
    }
  }
  const combined = Math.min(1, best + 0.25 * second);
  const contextSignal = [...vec.keys()].some((k) => profiles.contextVocab.has(k));
  return { score: Math.round(combined * 1e3) / 1e3, topic, second, role, contextSignal };
}
__name(semanticScore, "semanticScore");
function emptyLearnState() {
  return { liked: {}, disliked: {}, up: 0, down: 0, thresholdAdj: 0 };
}
__name(emptyLearnState, "emptyLearnState");
async function loadLearnState(env) {
  try {
    const raw = await env.PAPER_KV.get(LEARN_KEY);
    if (!raw) return emptyLearnState();
    const p = JSON.parse(raw);
    return {
      liked: p.liked && typeof p.liked === "object" ? p.liked : {},
      disliked: p.disliked && typeof p.disliked === "object" ? p.disliked : {},
      up: Number(p.up) || 0,
      down: Number(p.down) || 0,
      thresholdAdj: clampAdj(Number(p.thresholdAdj) || 0),
      updatedAt: p.updatedAt
    };
  } catch {
    return emptyLearnState();
  }
}
__name(loadLearnState, "loadLearnState");
function clampAdj(v) {
  return Math.max(THRESHOLD_ADJ_MIN, Math.min(THRESHOLD_ADJ_MAX, Math.round(v * 100) / 100));
}
__name(clampAdj, "clampAdj");
var CENTROID_CAP = 300;
var CENTROID_DECAY = 0.98;
var CENTROID_LEARN_RATE = 0.35;
function pruneCentroid(c) {
  const entries = Object.entries(c).filter(([, v]) => Math.abs(v) > 0.01);
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return Object.fromEntries(entries.slice(0, CENTROID_CAP));
}
__name(pruneCentroid, "pruneCentroid");
function applyVote(state, vote, title, abstract) {
  const next = {
    liked: { ...state.liked },
    disliked: { ...state.disliked },
    up: state.up + (vote === "up" ? 1 : 0),
    down: state.down + (vote === "down" ? 1 : 0),
    thresholdAdj: state.thresholdAdj,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  for (const k of Object.keys(next.liked)) next.liked[k] *= CENTROID_DECAY;
  for (const k of Object.keys(next.disliked)) next.disliked[k] *= CENTROID_DECAY;
  const vec = paperVector(title, abstract || "");
  let norm = 0;
  for (const v of vec.values()) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  const target = vote === "up" ? next.liked : next.disliked;
  for (const [k, v] of vec) {
    target[k] = (target[k] || 0) + CENTROID_LEARN_RATE * (v / norm);
  }
  next.liked = pruneCentroid(next.liked);
  next.disliked = pruneCentroid(next.disliked);
  const total = next.up + next.down;
  if (total >= 8) {
    const precision = next.up / total;
    const goal = precision < 0.55 ? Math.min(THRESHOLD_ADJ_MAX, (0.55 - precision) * 3) : precision > 0.85 ? THRESHOLD_ADJ_MIN : 0;
    const step = Math.max(-0.03, Math.min(0.03, goal - next.thresholdAdj));
    next.thresholdAdj = clampAdj(next.thresholdAdj + step);
  }
  return next;
}
__name(applyVote, "applyVote");
async function recordVoteLearning(env, vote, title, abstract) {
  const next = applyVote(await loadLearnState(env), vote, title, abstract);
  await env.PAPER_KV.put(LEARN_KEY, JSON.stringify(next));
  return next;
}
__name(recordVoteLearning, "recordVoteLearning");
function centroidCosine(paper, centroid) {
  let dot = 0;
  let pn = 0;
  let cn = 0;
  for (const v of Object.values(centroid)) cn += v * v;
  if (cn === 0) return 0;
  for (const [k, v] of paper) {
    pn += v * v;
    const c = centroid[k];
    if (c) dot += v * c;
  }
  if (pn === 0 || dot === 0) return 0;
  return dot / (Math.sqrt(pn) * Math.sqrt(cn));
}
__name(centroidCosine, "centroidCosine");
function feedbackScore(title, abstract, state) {
  const votes = state ? state.up + state.down : 0;
  if (!state || votes === 0) return { score: 0, likedSim: 0, dislikedSim: 0, votes };
  const vec = paperVector(title, abstract);
  const likedSim = centroidCosine(vec, state.liked);
  const dislikedSim = centroidCosine(vec, state.disliked);
  const confidence = Math.min(1, votes / 12);
  const score = Math.max(-1, Math.min(1, (likedSim - dislikedSim) * confidence));
  return { score: Math.round(score * 1e3) / 1e3, likedSim, dislikedSim, votes };
}
__name(feedbackScore, "feedbackScore");

// src/services/history.ts
function feedbackRecordForPaper(paper) {
  return {
    code: shortCode(paper.id),
    id: paper.id,
    title: paper.title,
    score: paper.score ?? 0,
    decision: paper.decision ?? "unknown",
    matchedGroups: paper.matchedGroups || [],
    url: paper.url,
    abstract: paper.abstract || void 0,
    authors: paper.authors?.length ? paper.authors : void 0,
    venue: paper.journal || void 0,
    source: paper.source || void 0,
    category: paper.category || void 0,
    publishedAt: paper.publishedAt || void 0,
    doi: paper.doi || void 0,
    arxivId: paper.arxivId || void 0
  };
}
__name(feedbackRecordForPaper, "feedbackRecordForPaper");
function dayTag(date = /* @__PURE__ */ new Date()) {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}
__name(dayTag, "dayTag");
function shortCode(input) {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) + hash + input.charCodeAt(i) >>> 0;
  }
  return hash.toString(36).padStart(6, "0").slice(-6);
}
__name(shortCode, "shortCode");
async function saveReviewList(env, entries) {
  const payload = { updatedAt: (/* @__PURE__ */ new Date()).toISOString(), entries: entries.slice(0, REVIEW_LIST_CAP) };
  await env.PAPER_KV.put(REVIEW_KEY, JSON.stringify(payload), { expirationTtl: 86400 * 7 });
}
__name(saveReviewList, "saveReviewList");
async function getReviewList(env) {
  const raw = await env.PAPER_KV.get(REVIEW_KEY);
  if (!raw) return { entries: [] };
  try {
    const parsed = JSON.parse(raw);
    return { updatedAt: parsed.updatedAt, entries: parsed.entries || [] };
  } catch {
    return { entries: [] };
  }
}
__name(getReviewList, "getReviewList");
async function saveRunLog(env, log) {
  await env.PAPER_KV.put(RUN_LOG_PREFIX + log.date, JSON.stringify(log), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
}
__name(saveRunLog, "saveRunLog");
async function getRunLogs(env, days = 14) {
  const listed = await env.PAPER_KV.list({ prefix: RUN_LOG_PREFIX, limit: 200 });
  const names = (listed.keys || []).map((k) => k.name).sort().reverse().slice(0, days);
  const logs = [];
  for (const name of names) {
    const raw = await env.PAPER_KV.get(name);
    if (!raw) continue;
    try {
      logs.push(JSON.parse(raw));
    } catch {
    }
  }
  return logs;
}
__name(getRunLogs, "getRunLogs");
async function saveFeedbackMap(env, tag, records) {
  if (records.length === 0) return;
  let map = {};
  try {
    const prev = await env.PAPER_KV.get(FEEDBACK_MAP_PREFIX + tag);
    if (prev) map = JSON.parse(prev) || {};
  } catch {
    map = {};
  }
  for (const record of records) map[record.code] = record;
  await env.PAPER_KV.put(FEEDBACK_MAP_PREFIX + tag, JSON.stringify(map), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
}
__name(saveFeedbackMap, "saveFeedbackMap");
async function getFeedbackRecord(env, tag, code) {
  const raw = await env.PAPER_KV.get(FEEDBACK_MAP_PREFIX + tag);
  if (!raw) return null;
  try {
    const map = JSON.parse(raw);
    return map[code] || null;
  } catch {
    return null;
  }
}
__name(getFeedbackRecord, "getFeedbackRecord");
function emptySummary() {
  return { total: { up: 0, down: 0 }, byDecision: {}, byGroup: {}, recent: [] };
}
__name(emptySummary, "emptySummary");
async function getFeedbackSummary(env) {
  const raw = await env.PAPER_KV.get(FEEDBACK_AGG_KEY);
  if (!raw) return emptySummary();
  try {
    const parsed = JSON.parse(raw);
    return {
      updatedAt: parsed.updatedAt,
      total: parsed.total || { up: 0, down: 0 },
      byDecision: parsed.byDecision || {},
      byGroup: parsed.byGroup || {},
      recent: parsed.recent || []
    };
  } catch {
    return emptySummary();
  }
}
__name(getFeedbackSummary, "getFeedbackSummary");
function bump(map, key, vote) {
  if (!map[key]) map[key] = { up: 0, down: 0 };
  map[key][vote] += 1;
}
__name(bump, "bump");
async function recordFeedback(env, tag, code, vote, record, userId, opts = {}) {
  const at = (/* @__PURE__ */ new Date()).toISOString();
  const voteRecord = {
    vote,
    userId,
    code,
    title: record.title,
    score: record.score,
    decision: record.decision,
    matchedGroups: record.matchedGroups || [],
    at
  };
  await env.PAPER_KV.put(
    "fb:" + tag + ":" + code + ":" + Date.now().toString(36),
    JSON.stringify(voteRecord),
    { expirationTtl: 86400 * RUN_LOG_TTL_DAYS }
  );
  const summary = await getFeedbackSummary(env);
  summary.total[vote] += 1;
  bump(summary.byDecision, record.decision || "unknown", vote);
  for (const group of record.matchedGroups || []) bump(summary.byGroup, group, vote);
  summary.recent = [voteRecord, ...summary.recent].slice(0, FEEDBACK_RECENT_CAP);
  summary.updatedAt = at;
  await env.PAPER_KV.put(FEEDBACK_AGG_KEY, JSON.stringify(summary), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS
  });
  if (opts.learn) {
    try {
      await recordVoteLearning(env, vote, record.title, record.abstract);
    } catch {
    }
  }
  return summary;
}
__name(recordFeedback, "recordFeedback");
function bookmarksKey(userId) {
  return typeof userId === "number" ? `bookmarks:${userId}` : BOOKMARKS_KEY;
}
__name(bookmarksKey, "bookmarksKey");
function parseBookmarks(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((b) => b && b.id && b.title) : [];
  } catch {
    return [];
  }
}
__name(parseBookmarks, "parseBookmarks");
async function getBookmarks(env, userId, opts = {}) {
  const key = bookmarksKey(userId);
  const own = parseBookmarks(await env.PAPER_KV.get(key));
  if (own !== null) return own;
  if (typeof userId === "number" && opts.migrateLegacy) {
    const legacy = parseBookmarks(await env.PAPER_KV.get(BOOKMARKS_KEY));
    if (legacy !== null) {
      await env.PAPER_KV.put(key, JSON.stringify(legacy.slice(0, BOOKMARKS_CAP)));
      await env.PAPER_KV.delete(BOOKMARKS_KEY);
      return legacy;
    }
  }
  return [];
}
__name(getBookmarks, "getBookmarks");
async function saveBookmarks(env, bookmarks, userId) {
  await env.PAPER_KV.put(bookmarksKey(userId), JSON.stringify(bookmarks.slice(0, BOOKMARKS_CAP)));
}
__name(saveBookmarks, "saveBookmarks");
async function isBookmarked(env, paperId, userId, opts = {}) {
  return (await getBookmarks(env, userId, opts)).some((b) => b.id === paperId);
}
__name(isBookmarked, "isBookmarked");
async function toggleBookmark(env, record, userId, opts = {}) {
  const bookmarks = await getBookmarks(env, userId, opts);
  const existing = bookmarks.findIndex((b) => b.id === record.id);
  if (existing >= 0) {
    bookmarks.splice(existing, 1);
    await saveBookmarks(env, bookmarks, userId);
    return { saved: false, count: bookmarks.length };
  }
  if (bookmarks.length >= BOOKMARKS_CAP) {
    return { saved: false, full: true, count: bookmarks.length };
  }
  bookmarks.unshift({
    id: record.id,
    title: record.title,
    url: record.url,
    venue: record.venue,
    authors: record.authors,
    publishedAt: record.publishedAt,
    doi: record.doi,
    arxivId: record.arxivId,
    savedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  await saveBookmarks(env, bookmarks, userId);
  return { saved: true, count: bookmarks.length };
}
__name(toggleBookmark, "toggleBookmark");
async function clearBookmarks(env, userId, opts = {}) {
  const count = (await getBookmarks(env, userId, opts)).length;
  await env.PAPER_KV.delete(bookmarksKey(userId));
  if (typeof userId === "number" && opts.migrateLegacy) await env.PAPER_KV.delete(BOOKMARKS_KEY);
  return count;
}
__name(clearBookmarks, "clearBookmarks");

// src/services/chart_font.ts
var GLYPHS = [[10, 0, 0, 0, 0, ""], [14, 4, 6, 6, 22, "/////////+++eeeAA/////A="], [16, 2, 6, 11, 8, "ce49x7j3HuPce48="], [25, 2, 6, 22, 22, "AOHAA4cAHhwAePABw4AHDgP//4///j//+A4cAHhwAePABw4D//+P//4///gOHAA4cAHhwAePABw8AHDgAA=="], [21, 2, 6, 17, 26, "AcAA4ABwAf+D//P/+fc984b5wH7gH/AP/wP/4P/4B/4DvwHPwOf8d///7//h/8AHAAOAAcAA4AA="], [30, 0, 6, 30, 22, "D8AOAH+AeAPPAcAeHA4AeHh4AeHhwAeHjwAeHjgAeHHAAPPPAAH+OPwD8cf4AA888AA48eAB54eABx4eADh4eAHh4eAHA8eAOA88AeAf4AcAPwA="], [26, 1, 6, 24, 22, "AP4AA/+AB/+AD8OAD4CAD4AAD8AAB+AAB/AAD/A+H/g+P/w+fn48fD98fB/8fB/4fA/4fgfwPw/4H//8D//+A/x+"], [9, 2, 6, 5, 8, "c5znOc4="], [14, 2, 5, 10, 27, "B4Ph8HweD4Ph8HwfB8HwfB8HwfB8HwfB8D4PgeB8HwPgeA=="], [14, 2, 5, 10, 27, "eB8DwPg+B8HwfB+D4Pg+D4Pg+D4Pg+H4fB8Hw+D4PB8HgA=="], [16, 0, 6, 16, 14, "AYABgGGEcZ5//h/4B+AP4B/4f75xnmGEAYABgA=="], [25, 3, 9, 19, 19, "AOAAHAADgABwAA4AAcAAOAAHAP////////+AcAAOAAHAADgABwAA4AAcAAOAAA=="], [11, 1, 22, 8, 10, "Pj4+Pj4+fHh4cA=="], [12, 1, 17, 10, 4, "f9/3/f8="], [11, 3, 22, 6, 6, "++++++A="], [11, 0, 6, 11, 25, "AeA8BwDgPAcA4DwHAOA8BwDgPAeA4BwHgOAcB4DgHAeA4AA="], [21, 1, 6, 19, 22, "A/gB/8B//B//w/H4/B+fg/PgfnwH34D78B9+A+/AfPgPnwPz8H5+D8fj8P/+D/+A/+AH8AA="], [21, 3, 6, 16, 22, "H+D/4P/g/+Dn4AfgB+AH4AfgB+AH4AfgB+AH4AfgB+AH4Afg//////////8="], [21, 2, 6, 17, 22, "H/B//j//n//PB/YB+AD8AH4APwAfAB+AH4AfgD+AP4A/gD8APwA//9//7//3//g="], [21, 2, 6, 17, 22, "H/A//h//j//mB/AB+AD8AH4Afgf+A/4B/4D/8AP4APwAP4A/cD+//9//x//A/4A="], [21, 1, 6, 19, 22, "AH4AH8AH+AD/AD/gD/wB74B58B8+A8fA8Pg+HweD4eB8P////////////AD4AB8AA+AAfAA="], [21, 2, 6, 17, 22, "f/4//x//j//HwAPgAfAA/+B//D//H//OD+QD+AD8AH4AP4A/+D+//9//x//Af4A="], [21, 1, 6, 19, 22, "AfwA/+A//g//w/g4fgEPgAP34H//D//x//4/j+fg/PwPn4Hz8D4+D8fj+H/+D/+Af+AH8AA="], [21, 2, 6, 17, 22, "///////////gA/AB+AH4APwA/AB+AD4APwAfAB+AD4APwAfgB+AD8AHwAfgA+AA="], [21, 1, 6, 18, 22, "B/wH/8P/+P/+fx/fg/fg+Px+H/8D/4D/4P/+Px+fg/fAffAffg/fx/f/+P/+H/8B/wA="], [21, 1, 6, 18, 22, "A/AD/wP/4P/8fh+fB+fA+fA/fA/fB/fh/f//P//H//B+/AA+IB+OD8P/8P/4H/gB+AA="], [12, 3, 12, 6, 16, "//////AAAA//////"], [12, 1, 12, 8, 20, "Pz8/Pz8/AAAAAD8/Pz8/Pjx8eHA="], [25, 3, 10, 19, 17, "AABgADwAP4A/8D/4H/gf+Af4APwAH+AB/4AH/gA/+AD/wAP4AA8AAGA="], [25, 3, 14, 19, 9, "/////////4AAAAAAAAA/////////4A=="], [25, 3, 10, 19, 17, "wAAfAAP4AH/gA/+AD/4AP/AA/wAH4AP8A/8D/4P/gf+AP4AHwADAAAA="], [17, 2, 6, 14, 22, "/8P/z/+4foD4A+APgH4D+B/A/gPwH4B+AfAAAAAAfAHwB8AfAHwA"], [30, 2, 6, 26, 26, "AD+AAH/8AH//gD8D+B8AHw8AA8OAAHng+45wf+H4P/h+Hx4fh4eH4cDh+HA4fh4eO4eHnuD//xwf/4cD74DgAAA8ABAHwA4A/A+AH//gAf/gAB/gAA=="], [23, 0, 6, 24, 22, "AP4AAP8AAf8AAf8AAf+AA/+AA++AB+/AB+fAB8fgD8fgD8PgD4PwH4PwH//wP//4P//4P//4fgD8fgD8fAB+/AB+"], [23, 2, 6, 19, 22, "f/wP/+H//j//x8H8+B+fA/Pgfnwfj//x//w//8f//PgfnwH74D98B++B/f//P//n//j//AA="], [22, 1, 6, 20, 22, "AP8AP/4P/+H//j/A4/gCfwAH4AB+AAfgAPwAD8AAfgAH4AB+AAfwAD+AI/wOH//g//4D/+AP8A=="], [25, 2, 6, 22, 22, "f/gB//wH//wf//h8H+HwH8fAP58AfnwB+fAH58AfnwB+fAH58AfnwB+fAP58B/Hwf4f//h//8H//Af/gAA=="], [20, 2, 6, 17, 22, "f/8//5//z//nwAPgAfAA+AB8AD//H/+P/8f/4+AB8AD4AHwAPgAf/8//5//z//g="], [20, 2, 6, 16, 22, "f/9//3//f/98AHwAfAB8AHwAf/5//n/+f/58AHwAfAB8AHwAfAB8AHwAfAA="], [25, 1, 6, 22, 22, "AP+AD//A//+H//4/wHj+AGfwAB+AAH4AAfgAD8B/vwH+fgf5+B/n4A+fwD4/gPj/A+H//4P//gP/8AP+AA=="], [25, 2, 6, 21, 22, "fAHz4A+fAHz4A+fAHz4A+fAHz4A+fAHz//+f//z//+f//z4A+fAHz4A+fAHz4A+fAHz4A+fAHz4A+A=="], [11, 2, 6, 7, 22, "fPnz58+fPnz58+fPnz58+fPnz4A="], [11, -2, 6, 11, 28, "B8D4HwPgfA+B8D4HwPgfA+B8D4HwPgfA+B8D4Hwfg/D+/5/z/H4A"], [23, 2, 6, 23, 22, "fAP4+A/h8D+D4P4Hw/gPj+AfP4A//gB/+AD/4AH/gAP/gAf/gA//gB9/gD5/gHw/gPg/gfA/g+A/h8A/j4A/gA=="], [19, 2, 6, 17, 22, "fAA+AB8AD4AHwAPgAfAA+AB8AD4AHwAPgAfAA+AB8AD4AHwAPgAf/8//5//z//g="], [30, 2, 6, 26, 22, "fwA/n+Af5/gH+f4D/n/A/5/wP+f+H/n3h7598++fPPPnz3z58/8+fH+Pnx/j58Pw+fD8Pnw+D58Hg+fAAPnwAD58AA+fAAPg"], [25, 2, 6, 21, 22, "fgHz+A+fwHz/A+f4Hz/g+f+Hz/w+ffHz74+fPnz58+fH3z4e+fD/z4P+fB/z4H+fA/z4D+fAfz4B+A=="], [26, 1, 6, 23, 22, "AP8AD/+AP//A///D/D+H4D+fgD8/AD9+AH74AP/wAf/gA/fAB+/AD9+AH78Afj8B/H+H8H//4H//gH/8AB/gAA=="], [22, 2, 6, 19, 22, "f/wP/+H//j//58H8+B/fAfvgP3wP74P5//8//8f/8P/4HwAD4AB8AA+AAfAAPgAHwAD4AAA="], [26, 1, 6, 23, 26, "AP8AD/+AP//A///D/D+H4D+fgD8/AD9+AH74AP/wAf/gA/fAB+/AD9+AH78Afj8B/H+H8H//wH//AH/8AB/wAAHwAAHwAAHwAAPw"], [23, 2, 6, 21, 22, "f/wD//gf/+D//wfB/D4H4fA/D4H4fA+D4Pwf/8D//Af/4D//gfD+D4PwfA/D4H4fAfj4D8fAPz4B+A=="], [22, 2, 6, 18, 22, "B/wH/8f/8f/8/g8/AE+AA/AA/wAf/Af/4P/8D/+AH+AB+AA+wA++B+//+//8f/4D/gA="], [20, 0, 6, 21, 22, "///3//+///3//+AfgAD8AAfgAD8AAfgAD8AAfgAD8AAfgAD8AAfgAD8AAfgAD8AAfgAD8AAfgAD8AA=="], [24, 2, 6, 20, 22, "fAP3wD98A/fAP3wD98A/fAP3wD98A/fAP3wD98A/fAP3wD9+A/fgPn4H4/D+P//B//wP/wA/wA=="], [23, 0, 6, 24, 22, "/AB+fAB+fgD8fgD8PgD4PwH4PwH4H4HwH4PwD4PwD8PgD8fgB8fgB+fAB+/AA/+AA/+AAf+AAf8AAf8AAP8AAP4A"], [33, 0, 6, 33, 22, "fAPgHz8D+B+fgfwPx8D+B8PgfwPh+H/D8Pw94fg+HvD4Hw94fA/Hvn4H548/AfPHn4D548+AfvHnwD/wf+Af+D/wB/wf8AP+D/gB/gP8AP8B/gA/gP4AH8B/AA=="], [23, 0, 6, 23, 22, "fgD8fgPw/gfg/B+A/H4A/PwB+/AB/8AB/4AD/gAD+AAH8AAf8AB/8AD/8AP34A/H4B+H4H4PwfgPw/APz8AfgA=="], [22, -1, 6, 23, 22, "fgD+fgH4/gfg/A/A/D8B+PwB+fgB/+AD/8AD/wAD/AAH+AAH4AAPwAAfgAA/AAB+AAD8AAH4AAPwAAfgAA/AAA=="], [22, 1, 6, 20, 22, "f//n//5//+f//gAPwAH4AD+AB/AA/gAPwAH4AD+AB/AA/gAPwAH4AD+AB/AA///v//7//+///g=="], [14, 2, 5, 10, 27, "f9/3/fB8HwfB8HwfB8HwfB8HwfB8HwfB8HwfB8Hwf9/3/A=="], [11, 0, 6, 11, 25, "4B4BwDgHgHAOAeAcA4B4DwDgHAPAOAcA8A4BwDwDgHAPAeA="], [14, 2, 5, 10, 27, "/7/v+D4Pg+D4Pg+D4Pg+D4Pg+D4Pg+D4Pg+D4Pg+/7/v+A=="], [25, 3, 6, 20, 8, "AfAAP4AH/AD/4B+fA+D4fAfPAB4="], [15, 0, 32, 15, 3, "///////4"], [15, 1, 4, 9, 6, "eB4HA8DwOA=="], [20, 1, 12, 17, 16, "P/gf/w//xgPwAfh//P/+//9+D/4P/wf/g/fj+//8/z4/Hw=="], [21, 2, 5, 19, 23, "/AAfgAPwAH4AD8AB+AA/AAfj4P3+H//j/H5/B+/A/fgPvwH34D78B9+B+/g/f4/P//H7/D8fAA=="], [18, 1, 12, 15, 16, "A/gf/P/5+HfgL4A/AH4A/AH4AfAD8BPwZ//D/4H8"], [21, 1, 5, 18, 23, "AAfAAfAAfAAfAAfAAfAAfB8fH+fP//fx/fg/fA//Af/Af/Af/AffA/fg/fx/P//H+fB8fA=="], [20, 1, 12, 18, 16, "A/gD/4P/8fx+fg+fA+/A//////////fAAfACfweP/+D/+A/4"], [13, 0, 5, 14, 23, "A/g/4P+H4B+AfAHwH/5/+f/h8AfAHwB8AfAHwB8AfAHwB8AfAHwB8AA="], [21, 1, 12, 18, 22, "B8fH+fP//fx/fg/fA//A//Af/Af/A/fA/fg/fx/P//H+fB8fAA/IA+OD+P/8P/4D/gA="], [21, 2, 5, 18, 23, "/AA/AA/AA/AA/AA/AA/AA/Hw/f8//8/x+/h+/A+/A+/A+/A+/A+/A+/A+/A+/A+/A+/A+A=="], [10, 2, 5, 6, 23, "/////AA////////////////A"], [10, -1, 5, 9, 29, "H4/H4/H4AAA/H4/H4/H4/H4/H4/H4/H4/H4/H4+/38/A"], [20, 2, 5, 19, 23, "/AAfgAPwAH4AD8AB+AA/AAfg/Pw/H4/D8/B+/A//Af/AP/AH/wD/8B+/A/Pwfj8Pw/H4Pz8D8A=="], [10, 2, 5, 6, 23, "///////////////////////A"], [31, 2, 12, 27, 16, "/PgfH7/P8////38f4//h+H/4Pw//B8D/4Pgf/B8D/4Pgf/B8D/4Pgf/B8D/4Pgf/B8D/4Pgf"], [21, 2, 12, 18, 16, "/Hw/f8//8/x+/h+/A+/A+/A+/A+/A+/A+/A+/A+/A+/A+/A+"], [21, 1, 12, 19, 16, "A/gD/8D//D+Px+D8+B+/AffgPvwH34D58D8/B+fx+H/+B/+AH8A="], [21, 2, 12, 19, 22, "/Hwfv8P//H+Pz+D9+B+/AffgPvwH34D78D9/B+/x+f/+P3+H4+D8AB+AA/AAfgAPwAH4AAA="], [21, 1, 12, 18, 22, "B8fH+fP//fx/fg/fA//Af/Af/Af/AffA/fg/fx/P//H+fB8fAAfAAfAAfAAfAAfAAfA="], [15, 2, 12, 13, 16, "/P/v//////D/A/AfgPwH4D8B+A/AfgPwH4A="], [18, 1, 12, 16, 16, "D/g//H/8fBx4BHwAf8B/+B/+Af4APkA+cD5//n/8H/A="], [14, 0, 7, 14, 21, "HwB8AfAHwB8D//////8fAHwB8AfAHwB8AfAHwB8AfgH/g/4H+A=="], [21, 2, 12, 17, 16, "/A/+B/8D/4H/wP/gf/A/+B/8H/4P/wf/g/fj+//8/z4/Hw=="], [20, 0, 12, 20, 16, "fAPnwH5+B8Pg/D4PgfD4Hx+B+fAPnwD74Af+AH/gB/wAP8AD+AAfgA=="], [28, 1, 12, 26, 16, "+D4P/w/D58Pw+fD8Pnx/H5+f58Pn+fD53nw+874H/P+B/z/gf4/4H+H8A/h/AP4fwD8H8A=="], [19, 0, 12, 19, 16, "fgfHwfh8fg/fgP/gD/gA/wAfwAP4AP+AH/gH34H58H4/D4Pz4D8="], [20, 0, 12, 19, 22, "fAPvgPn4Hx8H4/D4Ph8Hx+B8+A+fAf/AH/gD/wA/wAf4AH4AD8AB+AA+AA/AD/AB/AA/AAA="], [17, 1, 12, 16, 16, "f/5//n/+AP4A/AH4A/gH8A/gH8A/gH8A/gD//v/+//4="], [21, 3, 5, 15, 28, "AP4D/A/4PwB+APgB8APgB8APgB8APgD8D/AfwD/AD8APgB8APgB8APgB8APwB+AH/A/4B/A="], [11, 3, 5, 5, 30, "c5znOc5znOc5znOc5znOc5znOA=="], [21, 3, 5, 15, 28, "fgD/Af8AfgB8APgB8APgB8APgB8APwB/AH/Af4H/B+APwB8APgB8APgB8APgD8D/gf4D8AA="], [25, 3, 15, 19, 7, "AAAD8AX/g////g/9AD4AAAA="]];

// src/services/stats.ts
var STATS_KEY = "stats:runs";
var STATS_KEEP_RUNS = 30;
function venueLabel(paper) {
  const journal = (paper.journal || "").trim();
  if (journal && !/^(crossref|semantic scholar|openalex|ieee)$/i.test(journal)) return journal;
  if (/^arxiv/i.test(paper.source)) return paper.category ? `arXiv ${paper.category}` : "arXiv";
  return "Other / no venue";
}
__name(venueLabel, "venueLabel");
function countBy(items, label) {
  const out = {};
  for (const item of items) {
    const key = label(item);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}
__name(countBy, "countBy");
async function loadRunStats(env) {
  try {
    const raw = await env.PAPER_KV.get(STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((r) => r && typeof r === "object") : [];
  } catch {
    return [];
  }
}
__name(loadRunStats, "loadRunStats");
async function recordRunStat(env, stat) {
  const runs = [...await loadRunStats(env), stat].slice(-STATS_KEEP_RUNS);
  await env.PAPER_KV.put(STATS_KEY, JSON.stringify(runs));
  return runs;
}
__name(recordRunStat, "recordRunStat");
function summarizeRuns(runs) {
  const venues = {};
  const sources = {};
  let checked = 0, matched = 0, delivered = 0;
  for (const run of runs) {
    checked += run.checked || 0;
    matched += run.matched || 0;
    delivered += run.delivered || 0;
    for (const [k, v] of Object.entries(run.venues || {})) venues[k] = (venues[k] || 0) + v;
    for (const [k, v] of Object.entries(run.sources || {})) sources[k] = (sources[k] || 0) + v;
  }
  const sorted = /* @__PURE__ */ __name((m) => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), "sorted");
  return { runs: runs.length, checked, matched, delivered, venues: sorted(venues), sources: sorted(sources) };
}
__name(summarizeRuns, "summarizeRuns");
var BG = [255, 255, 255];
var INK = [31, 41, 55];
var MUTED = [107, 114, 128];
var GRID = [229, 231, 235];
var BAR_COLORS = [
  [37, 99, 235],
  [8, 145, 178],
  [5, 150, 105],
  [217, 119, 6],
  [220, 38, 38],
  [124, 58, 237],
  [219, 39, 119],
  [75, 85, 99]
];
var Canvas = class {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) this.px.set(BG, i * 3);
  }
  w;
  h;
  static {
    __name(this, "Canvas");
  }
  px;
  set(x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px.set(c, (y * this.w + x) * 3);
  }
  rect(x, y, w, h, c) {
    for (let yy = Math.max(0, y); yy < Math.min(this.h, y + h); yy++)
      for (let xx = Math.max(0, x); xx < Math.min(this.w, x + w); xx++) this.set(xx, yy, c);
  }
  /** Horizontal bar with rounded right end. */
  bar(x, y, w, h, c) {
    const r = Math.min(h / 2, w);
    this.rect(x, y, Math.max(0, Math.round(w - r)), h, c);
    for (let yy = 0; yy < h; yy++)
      for (let xx = 0; xx < Math.ceil(r); xx++) {
        const dx = xx + 0.5, dy = yy + 0.5 - h / 2;
        if (dx * dx + dy * dy <= r * r) this.set(x + Math.round(w - r) + xx, y + yy, c);
      }
  }
  text(str, x, y, scale, c) {
    let cx = x;
    for (const ch of sanitize(str)) {
      const g = GLYPHS[ch.charCodeAt(0) - 32];
      if (!g) continue;
      const [adv, xo, yo, gw, gh2, b64] = g;
      if (gw && gh2) {
        const bits = base64Bytes(b64);
        for (let yy = 0; yy < gh2; yy++)
          for (let xx = 0; xx < gw; xx++) {
            const bit = yy * gw + xx;
            if (bits[bit >> 3] & 128 >> (bit & 7))
              this.rect(
                cx + Math.floor((xo + xx) * scale),
                y + Math.floor((yo + yy) * scale),
                Math.max(1, Math.ceil(scale)),
                Math.max(1, Math.ceil(scale)),
                c
              );
          }
      }
      cx += Math.round(adv * scale);
    }
    return cx - x;
  }
  textWidth(str, scale) {
    let w = 0;
    for (const ch of sanitize(str)) {
      const g = GLYPHS[ch.charCodeAt(0) - 32];
      if (g) w += Math.round(g[0] * scale);
    }
    return w;
  }
};
function sanitize(str) {
  return str.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[·•]/g, "-").replace(/→/g, "->").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').split("").map((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126 ? ch : "").join("");
}
__name(sanitize, "sanitize");
function base64Bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(base64Bytes, "base64Bytes");
async function renderHistogramPng(opts) {
  const top = opts.venues.slice(0, 8);
  const rest = opts.venues.slice(8).reduce((n, [, v]) => n + v, 0);
  if (rest > 0) top.push(["Other venues", rest]);
  const W = 1e3;
  const pad = 44;
  const labelW = 380;
  const rowH = 62;
  const headH = 128;
  const H = headH + top.length * rowH + 56;
  const c = new Canvas(W, H);
  c.text(opts.title, pad, 30, 1.25, INK);
  c.text(opts.subtitle, pad, 82, 0.82, MUTED);
  const chartX = pad + labelW;
  const chartW = W - chartX - pad - 64;
  const max = Math.max(1, ...top.map(([, v]) => v));
  const step = Math.max(1, Math.ceil(max / 6));
  for (let v = step; v <= max; v += step) {
    const x = chartX + Math.round(v / max * chartW);
    c.rect(x, headH - 8, 1, top.length * rowH + 8, GRID);
  }
  c.rect(chartX, headH - 8, 2, top.length * rowH + 8, GRID);
  top.forEach(([venue, count], i) => {
    const y = headH + i * rowH;
    const words = sanitize(venue).split(" ");
    const lines = [""];
    for (const word of words) {
      const trial = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (c.textWidth(trial, 0.74) <= labelW - 18 || lines.length >= 2) lines[lines.length - 1] = trial;
      else lines.push(word);
    }
    let last = lines[lines.length - 1];
    if (c.textWidth(last, 0.74) > labelW - 18) {
      while (last.length > 4 && c.textWidth(last + "..", 0.74) > labelW - 18) last = last.slice(0, -1).trimEnd();
      lines[lines.length - 1] = last + "..";
    }
    lines.forEach((line, li) => c.text(line, pad, y + (lines.length === 1 ? 9 : -3 + li * 27), 0.74, INK));
    const bw = Math.max(10, Math.round(count / max * chartW));
    c.bar(chartX + 6, y + 6, bw, 34, BAR_COLORS[i % BAR_COLORS.length]);
    c.text(String(count), chartX + 6 + bw + 12, y + 9, 0.9, INK);
  });
  c.text("Paperboy", W - pad - c.textWidth("Paperboy", 0.7), H - 42, 0.7, MUTED);
  return encodePng(c);
}
__name(renderHistogramPng, "renderHistogramPng");
var CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let v = n;
    for (let k = 0; k < 8; k++) v = v & 1 ? 3988292384 ^ v >>> 1 : v >>> 1;
    table[n] = v;
  }
  return table;
})();
function crc32(bytes) {
  let crc = 4294967295;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 255] ^ crc >>> 8;
  return (crc ^ 4294967295) >>> 0;
}
__name(crc32, "crc32");
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
__name(chunk, "chunk");
async function encodePng(c) {
  const raw = new Uint8Array(c.h * (1 + c.w * 3));
  for (let y = 0; y < c.h; y++) raw.set(c.px.subarray(y * c.w * 3, (y + 1) * c.w * 3), y * (1 + c.w * 3) + 1);
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  const idat = new Uint8Array(await new Response(stream).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, c.w);
  view.setUint32(4, c.h);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0))
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
__name(encodePng, "encodePng");

// src/services/digest.ts
var RICH_MESSAGE_LIMIT = 31e3;
var encoder = new TextEncoder();
function utf8Bytes(text) {
  return encoder.encode(text).length;
}
__name(utf8Bytes, "utf8Bytes");
var NEEDS_ESCAPE = /[\\`*_[\]~|<>]|^\s*[#>\-+]|^\s*\d+\./m;
function escapeMarkdown(text) {
  text = cleanInvisibleChars(text);
  if (!NEEDS_ESCAPE.test(text)) return text;
  return text.replace(/\\/g, "\\\\").replace(/([`*_[\]~|<>])/g, "\\$1").replace(/^(\s*)([#>\-+])/gm, "$1\\$2").replace(/^(\s*)(\d+)\./gm, "$1$2\\.");
}
__name(escapeMarkdown, "escapeMarkdown");
function markdownUrl(url) {
  return url.replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/</g, "%3C").replace(/>/g, "%3E");
}
__name(markdownUrl, "markdownUrl");
function link(label, url) {
  return url ? `[${escapeMarkdown(label)}](${markdownUrl(url)})` : escapeMarkdown(label);
}
__name(link, "link");
function buildRichHeader(paper, note) {
  const title = paper.title.replace(/\s+/g, " ").trim() || "Untitled paper";
  const head = [`# \u{1F4F0} ${link(title, paper.url)}`];
  const authors = (paper.authors || []).filter(Boolean);
  if (authors.length) {
    const shown = authors.length <= 20 ? authors.join(", ") : `${authors.slice(0, 20).join(", ")} et al.`;
    head.push(escapeMarkdown(shown));
  }
  const meta = [];
  const venue = venueLabel({ journal: paper.venue, source: paper.source || "", category: paper.category });
  if (venue && venue !== "Other / no venue") meta.push(`\u{1F3DB} ${venue}`);
  const date = (paper.publishedAt || "").slice(0, 10);
  if (date) meta.push(date);
  if (paper.category) meta.push(paper.category);
  if (paper.license) meta.push(`License: ${paper.license}`);
  if (meta.length) head.push(`*${escapeMarkdown(meta.join(" \xB7 "))}*`);
  if (paper.keywords?.length) head.push(`*Keywords: ${escapeMarkdown(paper.keywords.slice(0, 12).join(", "))}*`);
  const links = [];
  if (paper.url) links.push(`\u{1F517} ${link("Paper", paper.url)}`);
  if (paper.doi) links.push(link(`DOI: ${paper.doi}`, `https://doi.org/${paper.doi}`));
  if (paper.arxivId) links.push(link(`arXiv:${paper.arxivId}`, `https://arxiv.org/abs/${paper.arxivId}`));
  if (links.length) head.push(links.join(" \xB7 "));
  if (note) head.push(note);
  return head;
}
__name(buildRichHeader, "buildRichHeader");
function buildRichPaper(paper, note) {
  const head = buildRichHeader(paper, note);
  const abstract = (paper.abstract || "").replace(/\s+/g, " ").trim();
  const body = abstract ? ["## Abstract", escapeMarkdown(abstract)] : ["*No abstract available from the publisher \u2014 open the title link.*"];
  return chunkRichBlocks([...head, ...body], titleOf(paper));
}
__name(buildRichPaper, "buildRichPaper");
function titleOf(paper) {
  return paper.title.replace(/\s+/g, " ").trim() || "Untitled paper";
}
__name(titleOf, "titleOf");
var RICH_BLOCK_LIMIT = 400;
function blockWeight(block) {
  let weight = 1;
  for (const line of block.split("\n")) {
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line) || line.startsWith("|")) weight++;
  }
  return weight;
}
__name(blockWeight, "blockWeight");
function chunkRichBlocks(blocks, title, limit = RICH_MESSAGE_LIMIT) {
  const continued = `## \u{1F4F0} ${escapeMarkdown(title)} (continued)`;
  const parts = [];
  let current = "";
  let currentWeight = 0;
  const flush = /* @__PURE__ */ __name(() => {
    if (current) {
      parts.push(current);
      current = "";
      currentWeight = 0;
    }
  }, "flush");
  for (const block of blocks) {
    if (!block.trim()) continue;
    const candidate = current ? current + "\n\n" + block : block;
    if (utf8Bytes(candidate) <= limit && currentWeight + blockWeight(block) <= RICH_BLOCK_LIMIT) {
      current = candidate;
      currentWeight += blockWeight(block);
      continue;
    }
    flush();
    let rest = block;
    while (rest.length > 0) {
      const prefix = parts.length ? continued + "\n\n" : "";
      const room = limit - utf8Bytes(prefix);
      if (utf8Bytes(rest) <= room) {
        current = prefix + rest;
        currentWeight = blockWeight(current);
        rest = "";
        break;
      }
      let lo = 0, hi = rest.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (utf8Bytes(rest.slice(0, mid)) <= room) lo = mid;
        else hi = mid - 1;
      }
      let cut = rest.lastIndexOf("\n", lo);
      if (cut < lo / 2) cut = rest.lastIndexOf(" ", lo);
      if (cut < lo / 2) cut = lo;
      parts.push(prefix + rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
  }
  flush();
  return parts.length ? parts : [continued];
}
__name(chunkRichBlocks, "chunkRichBlocks");
var IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
function isSvgUrl(url) {
  return /\.svg(\?|#|$)/i.test(url);
}
__name(isSvgUrl, "isSvgUrl");
function isWsrvPngUrl(url) {
  return /^https:\/\/wsrv\.nl\/\?/i.test(url) && /[?&]output=png(&|$)/i.test(url);
}
__name(isWsrvPngUrl, "isWsrvPngUrl");
function tableCells(line) {
  const cells = [];
  let cur = "";
  const body = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cur += "\\|";
      i++;
      continue;
    }
    if (body[i] === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += body[i];
  }
  cells.push(cur.trim());
  return cells;
}
__name(tableCells, "tableCells");
var isTableRow = /* @__PURE__ */ __name((line) => /^\s*\|.*\|\s*$/.test(line), "isTableRow");
var isTableSeparator = /* @__PURE__ */ __name((line) => /^\s*\|[\s:|-]+\|\s*$/.test(line) && line.includes("-"), "isTableSeparator");
function validateRichMarkdown(md) {
  let out = md.replace(IMAGE_RE, (whole, alt, url) => {
    if (/^https?:\/\//i.test(url) && (isWsrvPngUrl(url) || !isSvgUrl(url))) return whole;
    const label = alt.trim() || "Figure";
    return /^https?:\/\//i.test(url) ? `[\u{1F5BC} ${label}](${url})` : `\u{1F5BC} ${label}`;
  });
  const lines = out.split("\n");
  const fixed = [];
  for (let i = 0; i < lines.length; i++) {
    if (isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const width = Math.max(1, tableCells(lines[i]).length);
      const render = /* @__PURE__ */ __name((cells) => `| ${[...cells, ...Array(width).fill(" ")].slice(0, width).map((c) => c || " ").join(" | ")} |`, "render");
      fixed.push(render(tableCells(lines[i])));
      fixed.push(`| ${Array(width).fill("---").join(" | ")} |`);
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        fixed.push(render(tableCells(lines[i])));
        i++;
      }
      i--;
      continue;
    }
    fixed.push(lines[i]);
  }
  out = fixed.join("\n");
  const opens = (out.match(/<details\b[^>]*>/gi) || []).length;
  const closes = (out.match(/<\/details>/gi) || []).length;
  if (opens > closes) out += "\n" + "</details>".repeat(opens - closes);
  else if (closes > opens) {
    let excess = closes - opens;
    out = out.replace(/<\/details>/gi, (m) => excess-- > 0 ? "" : m);
  }
  return out;
}
__name(validateRichMarkdown, "validateRichMarkdown");
function simplifyRichMarkdown(md) {
  let out = md.replace(IMAGE_RE, (_w, alt, url) => isWsrvPngUrl(url) ? "" : /^https?:\/\//i.test(url) ? `[\u{1F5BC} ${alt.trim() || "Figure"}](${url})` : `\u{1F5BC} ${alt.trim() || "Figure"}`);
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, (_w, tex) => `$${tex.replace(/\s+/g, " ").trim()}$`);
  out = out.replace(/<\/?details\b[^>]*>|<\/?summary\b[^>]*>/gi, "");
  const lines = [];
  for (const line of out.split("\n")) {
    if (isTableSeparator(line)) continue;
    if (isTableRow(line)) {
      const cells = tableCells(line).map((c) => c.replace(/\\\|/g, "|")).filter(Boolean);
      if (cells.length) lines.push(cells.join(" \xB7 "));
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
__name(simplifyRichMarkdown, "simplifyRichMarkdown");
function richToClassicChunks(md, limit = 3500) {
  const plain = simplifyRichMarkdown(md);
  const htmlLines = [];
  for (const rawLine of plain.split("\n")) {
    let line = rawLine;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) line = heading[1];
    const links = [];
    line = line.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_w, text, url) => {
      links.push(`<a href="${escapeHtml(url)}">${escapeHtml(text.replace(/\\(.)/g, "$1"))}</a>`);
      return `${links.length - 1}`;
    });
    line = escapeHtml(line).replace(/\\([`*_[\]~|<>#])/g, "$1").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*\n]+)\*/g, "<i>$1</i>").replace(/`([^`]+)`/g, "<code>$1</code>");
    line = line.replace(/\u0001(\d+)\u0002/g, (_w, n) => links[Number(n)] || "");
    htmlLines.push(heading && line.trim() ? `<b>${line.trim()}</b>` : line);
  }
  const chunks = [];
  let current = "";
  const pushLine = /* @__PURE__ */ __name((line) => {
    if (line.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      let rest = line;
      while (rest.length > limit) {
        let cut = rest.lastIndexOf(" ", limit);
        if (cut < limit / 2) cut = limit;
        chunks.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
      }
      if (rest) pushLine(rest);
      return;
    }
    const candidate = current ? current + "\n" + line : line;
    if (candidate.length <= limit) {
      current = candidate;
      return;
    }
    if (current) chunks.push(current);
    current = line;
  }, "pushLine");
  for (const line of htmlLines) pushLine(line);
  if (current.trim()) chunks.push(current);
  return chunks.length ? chunks : ["(empty)"];
}
__name(richToClassicChunks, "richToClassicChunks");

// src/services/fulltext.ts
var UA = "paperboy/1.6 (+https://github.com/mmd-kad/PaperBoy)";
var FETCH_TIMEOUT_MS = 8e3;
var MAX_FULLTEXT_BYTES = 12e5;
var MAX_EQUATIONS = 1200;
var MAX_FIGURES = 30;
var MAX_BODY_CHARS = 24e4;
var CACHE_PREFIX = "fulltext:";
var CACHE_TTL_SECONDS = 30 * 86400;
var CACHE_MAX_BYTES = 2e6;
var VOID_TAGS = /* @__PURE__ */ new Set(["img", "br", "hr", "meta", "link", "input", "graphic", "inline-graphic", "col", "embed"]);
var TOKEN_RE = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|</g;
var ATTR_RE = /([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
var CLOSE_SCRIPT_RE = /<\/script/gi;
var CLOSE_STYLE_RE = /<\/style/gi;
function parseMarkup(markup) {
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  const token = TOKEN_RE;
  token.lastIndex = 0;
  let m;
  while ((m = token.exec(markup)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== void 0) {
      top.children.push(m[1]);
      continue;
    }
    if (m[6] !== void 0) {
      top.children.push(decodeHtmlEntities(m[6]));
      continue;
    }
    if (m[0] === "<") {
      top.children.push("<");
      continue;
    }
    if (!m[3]) continue;
    const tag = m[3].toLowerCase();
    if (m[2] === "/") {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const attrs = {};
    if (m[4]) {
      const attrRe = ATTR_RE;
      attrRe.lastIndex = 0;
      let a;
      while ((a = attrRe.exec(m[4])) !== null) {
        attrs[a[1].toLowerCase()] = decodeHtmlEntities(a[2] ?? a[3] ?? a[4] ?? "");
      }
    }
    const node = { tag, attrs, children: [] };
    top.children.push(node);
    if (m[5] === "/" || VOID_TAGS.has(tag)) continue;
    if (tag === "script" || tag === "style") {
      const closeRe = tag === "script" ? CLOSE_SCRIPT_RE : CLOSE_STYLE_RE;
      closeRe.lastIndex = token.lastIndex;
      const close = closeRe.exec(markup);
      token.lastIndex = close ? close.index : markup.length;
      continue;
    }
    stack.push(node);
  }
  return root;
}
__name(parseMarkup, "parseMarkup");
var classSets = /* @__PURE__ */ new WeakMap();
function hasClass(node, name) {
  let set = classSets.get(node);
  if (!set) {
    set = new Set((node.attrs.class || "").split(/\s+/).filter(Boolean));
    classSets.set(node, set);
  }
  return set.has(name);
}
__name(hasClass, "hasClass");
function findFirst(node, pred) {
  if (pred(node)) return node;
  for (const c of node.children) {
    if (typeof c !== "string") {
      const hit = findFirst(c, pred);
      if (hit) return hit;
    }
  }
  return null;
}
__name(findFirst, "findFirst");
function plainText(node) {
  const parts = [];
  const collect = /* @__PURE__ */ __name((n) => {
    for (const c of n.children) {
      if (typeof c === "string") parts.push(c);
      else collect(c);
    }
  }, "collect");
  collect(node);
  return cleanInvisibleChars(parts.join("")).replace(/\s+/g, " ").trim();
}
__name(plainText, "plainText");
function mathMarkdown(node, ctx, display) {
  let mathNode = node.tag === "math" || node.tag === "mml:math" ? node : null;
  let annotation = null;
  let texMath = null;
  const scan = /* @__PURE__ */ __name((n) => {
    if (mathNode && annotation && texMath) return;
    if (!mathNode && (n.tag === "math" || n.tag === "mml:math")) mathNode = n;
    else if (!annotation && n.tag === "annotation") annotation = n;
    else if (!texMath && n.tag === "tex-math") texMath = n;
    for (const c of n.children) {
      if (typeof c !== "string") scan(c);
      if (mathNode && annotation && texMath) return;
    }
  }, "scan");
  scan(node);
  const tex = cleanInvisibleChars(node.attrs.alttext || mathNode?.attrs.alttext || (annotation ? plainText(annotation) : "") || (texMath ? plainText(texMath) : "") || (mathNode ? plainText(mathNode) : "")).replace(/\s+/g, " ").trim().slice(0, 500);
  if (!tex) return "";
  return display ? `

$$${tex}$$

` : `$${tex}$`;
}
__name(mathMarkdown, "mathMarkdown");
function resolveUrl(href, baseUrl) {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}
__name(resolveUrl, "resolveUrl");
function inline(node, ctx) {
  if (typeof node === "string") return escapeMarkdown(node);
  const tag = node.tag;
  const inner = /* @__PURE__ */ __name(() => node.children.map((c) => inline(c, ctx)).join(""), "inner");
  if (tag === "math" || tag === "mml:math" || tag === "inline-formula" || tag === "disp-formula") {
    return mathMarkdown(node, ctx, node.attrs.display === "block" || tag === "disp-formula");
  }
  if (tag === "annotation" || tag === "semantics") return tag === "semantics" ? "" : "";
  if (tag === "a" || tag === "xref" || tag === "ext-link") {
    const href = node.attrs.href || node.attrs["xlink:href"] || "";
    const text = inner().trim();
    if (!text) return "";
    if (!href || href.startsWith("#")) return text;
    return `[${text}](${markdownUrl(resolveUrl(href, ctx.baseUrl))})`;
  }
  if (tag === "strong" || tag === "b") {
    const t = inner().trim();
    return t ? `**${t}**` : "";
  }
  if (tag === "em" || tag === "i" || tag === "italic") {
    const t = inner().trim();
    return t ? `*${t}*` : "";
  }
  if (tag === "code" || tag === "tt" || tag === "monospace") {
    const t = plainText(node);
    return t ? `\`${t.replace(/`/g, "'")}\`` : "";
  }
  if (tag === "br") return " ";
  if (tag === "img" || tag === "graphic" || tag === "inline-graphic" || tag === "object" || tag === "embed") return "";
  if (hasClass(node, "ltx_tag")) return inner().trim() + " ";
  return inner();
}
__name(inline, "inline");
function inlineText(node, ctx) {
  return node.children.map((c) => inline(c, ctx)).join("").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}
__name(inlineText, "inlineText");
var IMAGE_EXT = /\.(svg|png|jpe?g|gif|webp)(\?|#|$)/i;
function imageSrc(node) {
  const src = node.attrs.src || node.attrs.data || node.attrs["data-src"] || (node.attrs.srcset || "").split(",")[0]?.trim().split(/\s+/)[0] || node.attrs["xlink:href"] || "";
  if (!src) return "";
  const type = (node.attrs.type || "").toLowerCase();
  if (type && !type.startsWith("image/")) return "";
  if ((node.tag === "object" || node.tag === "embed") && !type && !IMAGE_EXT.test(src)) return "";
  return src;
}
__name(imageSrc, "imageSrc");
function figureBlocks(node, ctx) {
  const blocks = [];
  const imgs = [];
  const collect = /* @__PURE__ */ __name((n) => {
    if (["img", "graphic", "object", "embed"].includes(n.tag) && imageSrc(n)) imgs.push(n);
    if (n.tag === "object" && imageSrc(n)) return;
    for (const c of n.children) if (typeof c !== "string") collect(c);
  }, "collect");
  collect(node);
  const captionNode = findFirst(node, (n) => n.tag === "figcaption" || n.tag === "caption" || hasClass(n, "ltx_caption"));
  const caption = captionNode ? inlineText(captionNode, ctx) : "";
  const svgLinks = [];
  for (const img of imgs) {
    const src = imageSrc(img);
    if (!src || src.includes("arxiv-logo")) continue;
    if (img.attrs["content-type"] === "thumb") continue;
    const url = resolveUrl(src, ctx.baseUrl);
    if (ctx.figures < MAX_FIGURES) {
      ctx.figures++;
      const alt = caption.replace(/\$/g, "").replace(/\\(.)/g, "$1").replace(/[\[\]]/g, "").slice(0, 200);
      const isSvg = /\.svg(\?|#|$)/i.test(url) || (img.attrs.type || "").includes("svg");
      const shown = isSvg ? `https://wsrv.nl/?url=${encodeURIComponent(url)}&output=png&w=1600&bg=white` : url;
      blocks.push(`![${alt || "Figure"}](${markdownUrl(shown)})`);
      if (isSvg) svgLinks.push(url);
    }
  }
  if (caption || svgLinks.length) {
    const links = svgLinks.map((u) => `[open figure](${markdownUrl(u)})`).join(" \xB7 ");
    blocks.push(`*${caption}${caption && links ? " \u2014 " : ""}${links}*`);
  }
  if (imgs.length && ctx.figures >= MAX_FIGURES && caption) {
    blocks.push("*More figures in the original paper (link at top).*");
  }
  return blocks;
}
__name(figureBlocks, "figureBlocks");
var MAX_TABLE_COLS = 12;
function tableBlock(node, ctx) {
  if (hasClass(node, "ltx_equation") || hasClass(node, "ltx_eqn_table")) {
    const maths = [];
    const collect = /* @__PURE__ */ __name((n) => {
      if (n.tag === "math" || n.tag === "mml:math") {
        maths.push(n);
        return;
      }
      for (const c of n.children) if (typeof c !== "string") collect(c);
    }, "collect");
    collect(node);
    return maths.map((m) => mathMarkdown(m, ctx, true).trim()).filter(Boolean);
  }
  const rows = [];
  const carried = /* @__PURE__ */ new Map();
  const collectRows = /* @__PURE__ */ __name((n, inThead) => {
    if (n.tag === "tr") {
      const cellNodes = n.children.filter(
        (c) => typeof c !== "string" && (c.tag === "td" || c.tag === "th")
      );
      const header2 = inThead || cellNodes.length > 0 && cellNodes.every((c) => c.tag === "th");
      const cells = [];
      let col = 0;
      const fillCarried = /* @__PURE__ */ __name(() => {
        while ((carried.get(col) || 0) > 0) {
          cells[col] = " ";
          col++;
        }
      }, "fillCarried");
      for (const c of cellNodes) {
        fillCarried();
        const colspan = Math.min(Math.max(parseInt(c.attrs.colspan || "1", 10) || 1, 1), 16);
        const rowspan = Math.min(Math.max(parseInt(c.attrs.rowspan || "1", 10) || 1, 1), 60);
        const text = inlineText(c, ctx).replace(/(?<!\\)\|/g, "\\|").replace(/\n/g, " ") || " ";
        cells[col] = text;
        for (let k = 1; k < colspan; k++) cells[col + k] = header2 ? text : " ";
        if (rowspan > 1) {
          for (let k = 0; k < colspan; k++) carried.set(col + k, rowspan);
        }
        col += colspan;
      }
      fillCarried();
      for (const [c, left] of carried) {
        if (left <= 1) carried.delete(c);
        else carried.set(c, left - 1);
      }
      if (cells.length) rows.push({ cells, header: header2 });
      return;
    }
    if (n !== node && n.tag === "table") return;
    for (const c of n.children) if (typeof c !== "string") collectRows(c, inThead || n.tag === "thead");
  }, "collectRows");
  collectRows(node, false);
  if (!rows.length) return [];
  const width = Math.max(...rows.map((r) => r.cells.length));
  const grid = rows.map((r) => [...r.cells, ...Array(width).fill(" ")].slice(0, width));
  let headerRows = 0;
  while (headerRows < rows.length && rows[headerRows].header) headerRows++;
  if (headerRows === rows.length) headerRows = Math.max(0, rows.length - 1);
  const header = [];
  for (let col = 0; col < width; col++) {
    const pieces = [];
    for (let r = 0; r < Math.max(headerRows, 1); r++) {
      const piece = (grid[r][col] || "").trim();
      if (piece && pieces[pieces.length - 1] !== piece) pieces.push(piece);
    }
    header.push(pieces.join(" / ") || " ");
  }
  const dataRows = grid.slice(Math.max(headerRows, 1));
  if (width > MAX_TABLE_COLS) {
    const blocks = [];
    for (const row of dataRows.slice(0, 60)) {
      const lines2 = [];
      row.forEach((cell, i) => {
        const value = cell.trim();
        if (!value) return;
        const key = header[i].trim();
        lines2.push(key && key !== value ? `- **${key}:** ${value}` : `- ${value}`);
      });
      if (lines2.length) blocks.push(lines2.join("\n"));
    }
    if (dataRows.length > 60) blocks.push("*Table trimmed \u2014 full table in the original paper.*");
    return blocks.length ? blocks : [];
  }
  const capped = dataRows.slice(0, 60);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${Array(width).fill("---").join(" | ")} |`,
    ...capped.map((r) => `| ${r.join(" | ")} |`)
  ];
  if (dataRows.length > 60) {
    lines.push("", "*Table trimmed \u2014 full table in the original paper.*");
  }
  return [lines.join("\n")];
}
__name(tableBlock, "tableBlock");
var SKIP_CLASSES = [
  "ltx_page_navbar",
  "ltx_toclist",
  "ltx_authors",
  "ltx_dates",
  "ltx_title_document",
  "ltx_page_logo",
  "ltx_page_footer",
  "ltx_pagination",
  "ltx_role_affiliation"
];
var SKIP_TAGS = /* @__PURE__ */ new Set(["script", "style", "nav", "header", "footer", "form", "button", "svg", "head"]);
function walk(node, ctx, blocks, secDepth) {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const tag = child.tag;
    if (SKIP_TAGS.has(tag) || SKIP_CLASSES.some((c) => hasClass(child, c))) continue;
    if (hasClass(child, "ltx_abstract") || tag === "abstract") {
      if (!ctx.abstract) ctx.abstract = plainText(child).replace(/^Abstract\.?\s*/i, "");
      continue;
    }
    if (/^h[2-6]$/.test(tag) || tag === "title" && secDepth > 0) {
      const level = tag === "title" ? Math.min(secDepth + 1, 4) : Math.min(Number(tag[1]), 4);
      const text = inlineText(child, ctx);
      const dupReferences = /references|bibliography/i.test(text) && ctx.toc.some((t) => /references|bibliography/i.test(t.text));
      if (text && !dupReferences) {
        blocks.push(`${"#".repeat(level)} ${text}`);
        if (level <= 3) ctx.toc.push({ level, text: text.replace(/\\(.)/g, "$1").replace(/[*`]/g, "") });
        if (/references|bibliography/i.test(text)) ctx.inReferences = true;
      }
      continue;
    }
    if (tag === "h1") continue;
    if (tag === "p" || tag === "para") {
      const text = inlineText(child, ctx);
      if (text) blocks.push(text);
      continue;
    }
    if (tag === "figure" || tag === "fig" || hasClass(child, "ltx_figure") || hasClass(child, "ltx_table")) {
      blocks.push(...figureBlocks(child, ctx));
      const table = findFirst(child, (n) => n.tag === "table");
      if (table) blocks.push(...tableBlock(table, ctx));
      continue;
    }
    if (tag === "table" || tag === "table-wrap") {
      const captionNode = findFirst(child, (n) => n.tag === "caption" || hasClass(n, "ltx_caption"));
      if (captionNode) {
        const cap = inlineText(captionNode, ctx);
        if (cap) blocks.push(`*${cap}*`);
      }
      const table = tag === "table" ? child : findFirst(child, (n) => n.tag === "table");
      if (table) blocks.push(...tableBlock(table, ctx));
      continue;
    }
    if (tag === "img" || tag === "graphic" || tag === "object" || tag === "embed") {
      blocks.push(...figureBlocks(child, ctx));
      continue;
    }
    if (tag === "ul" || tag === "ol" || tag === "list" || tag === "itemize" || tag === "enumerate") {
      const items = [];
      let n = 0;
      for (const li of child.children) {
        if (typeof li === "string" || li.tag !== "li" && li.tag !== "list-item" && li.tag !== "item") continue;
        n++;
        const text = inlineText(li, ctx);
        if (text) items.push(tag === "ol" || tag === "enumerate" ? `${n}. ${text}` : `- ${text}`);
      }
      if (items.length) blocks.push(items.join("\n"));
      continue;
    }
    if (tag === "pre" || tag === "code-block" || hasClass(child, "ltx_listing")) {
      const text = plainText(child).slice(0, 6e3);
      if (text) blocks.push("```\n" + text.replace(/```/g, "'''") + "\n```");
      continue;
    }
    if (tag === "blockquote" || tag === "quote" || tag === "boxed-text") {
      const text = inlineText(child, ctx);
      if (text) blocks.push(text.split("\n").map((l) => `> ${l}`).join("\n"));
      continue;
    }
    if (tag === "hr") {
      blocks.push("---");
      continue;
    }
    if (tag === "math" || tag === "mml:math" || tag === "disp-formula") {
      const text = inline(child, ctx).trim();
      if (text) blocks.push(text);
      continue;
    }
    if (tag === "ref-list" || hasClass(child, "ltx_bibliography")) {
      if (!ctx.inReferences && !ctx.toc.some((t) => /references|bibliography/i.test(t.text))) {
        blocks.push("## References");
        ctx.toc.push({ level: 2, text: "References" });
      }
      ctx.inReferences = true;
      walk(child, ctx, blocks, secDepth);
      continue;
    }
    if (tag === "ref" || hasClass(child, "ltx_bibitem")) {
      const text = inlineText(child, ctx);
      if (text && ctx.referenceChars < 1e4) {
        ctx.referenceChars += text.length;
        blocks.push(`- ${text.slice(0, 500)}`);
      }
      continue;
    }
    if (tag === "sec") {
      walk(child, ctx, blocks, secDepth + 1);
      continue;
    }
    if (tag === "front" || tag === "article-meta" || tag === "journal-meta") continue;
    walk(child, ctx, blocks, secDepth);
  }
}
__name(walk, "walk");
function convertFullText(markup, baseUrl) {
  const root = parseMarkup(markup.slice(0, MAX_FULLTEXT_BYTES));
  const article = findFirst(root, (n) => n.tag === "article" || n.tag === "body") || root;
  const ctx = { baseUrl, toc: [], figures: 0, inReferences: false, referenceChars: 0 };
  const blocks = [];
  walk(article, ctx, blocks, 0);
  const deduped = blocks.filter((b, i) => b !== blocks[i - 1]);
  return { blocks: deduped, toc: ctx.toc, figures: ctx.figures, abstract: ctx.abstract };
}
__name(convertFullText, "convertFullText");
async function fetchMarkup(url, accept) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "follow"
    });
    if (!res.ok) return null;
    const declared = Number(res.headers?.get?.("content-length") || 0);
    if (declared > MAX_FULLTEXT_BYTES) {
      try {
        await res.body?.cancel();
      } catch {
      }
      return { tooLarge: true };
    }
    const reader = res.body?.getReader?.();
    if (!reader) {
      const text2 = await res.text();
      if (new TextEncoder().encode(text2).length > MAX_FULLTEXT_BYTES) return { tooLarge: true };
      return text2.length > 200 ? { text: text2 } : null;
    }
    const chunks = [];
    let total = 0;
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > MAX_FULLTEXT_BYTES) {
        try {
          await reader.cancel();
        } catch {
        }
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk2 of chunks) {
      bytes.set(chunk2, offset);
      offset += chunk2.length;
    }
    const text = new TextDecoder().decode(bytes);
    return text.length > 200 ? { text } : null;
  } catch {
    return null;
  }
}
__name(fetchMarkup, "fetchMarkup");
function countOccurrences(haystack, needle) {
  let count = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    count++;
    if (count > MAX_EQUATIONS) return count;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return count;
}
__name(countOccurrences, "countOccurrences");
function tryConvert(markup, baseUrl, logger) {
  if (countOccurrences(markup, "<math") + countOccurrences(markup, "<mml:math") > MAX_EQUATIONS) {
    return "too-large";
  }
  try {
    const converted = convertFullText(markup, baseUrl);
    return converted.blocks.length >= 3 ? converted : null;
  } catch (e) {
    logger.warn(`read-now conversion failed, trying next source: ${e}`);
    return null;
  }
}
__name(tryConvert, "tryConvert");
async function fetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
__name(fetchJson, "fetchJson");
async function crossrefEnrichment(doi) {
  const data = await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  const work = data?.message;
  if (!work) return {};
  const links = Array.isArray(work.link) ? work.link : [];
  const tdm = links.find((l) => /text\/(html|xml)|application\/xml/.test(l["content-type"] || "") && l.URL);
  const license = Array.isArray(work.license) && work.license[0]?.URL ? String(work.license[0].URL).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : void 0;
  return {
    tdmUrl: tdm?.URL,
    license,
    keywords: Array.isArray(work.subject) ? work.subject.slice(0, 12) : void 0,
    abstract: typeof work.abstract === "string" ? decodeHtmlEntities(work.abstract.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim() || void 0 : void 0
  };
}
__name(crossrefEnrichment, "crossrefEnrichment");
async function semanticScholarEnrichment(paper) {
  const id = paper.doi ? `DOI:${paper.doi}` : paper.arxivId ? `arXiv:${paper.arxivId}` : null;
  if (!id) return {};
  const data = await fetchJson(
    `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}?fields=openAccessPdf,externalIds`
  );
  if (!data) return {};
  return {
    arxivId: data.externalIds?.ArXiv || void 0,
    openAccessPdf: data.openAccessPdf?.url || void 0
  };
}
__name(semanticScholarEnrichment, "semanticScholarEnrichment");
async function europePmcFullText(doi) {
  const search = await fetchJson(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`DOI:"${doi}"`)}&format=json&resultType=core&pageSize=1`
  );
  const hit = search?.resultList?.result?.[0];
  const pmcid = hit?.pmcid || hit?.fullTextIdList?.fullTextId?.[0];
  if (!pmcid) return null;
  const fetched = await fetchMarkup(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`,
    "application/xml"
  );
  if (!fetched) return null;
  return "tooLarge" in fetched ? { tooLarge: true, pmcid } : { xml: fetched.text, pmcid };
}
__name(europePmcFullText, "europePmcFullText");
function buildReadParts(paper, converted, sourceNote) {
  const enriched = {
    ...paper,
    abstract: paper.abstract || converted.abstract
  };
  const body = [];
  let used = 0;
  let truncated = false;
  for (let i = 0; i < converted.blocks.length; i++) {
    const block = converted.blocks[i];
    if (/^##\s+Abstract\b/i.test(block)) {
      if (!enriched.abstract && converted.blocks[i + 1] && !/^#{1,6}\s/.test(converted.blocks[i + 1])) {
        enriched.abstract = converted.blocks[i + 1].replace(/\\(.)/g, "$1");
        i++;
      } else if (converted.blocks[i + 1] && !/^#{1,6}\s/.test(converted.blocks[i + 1])) {
        i++;
      }
      continue;
    }
    if (used + block.length > MAX_BODY_CHARS) {
      truncated = true;
      break;
    }
    used += block.length;
    body.push(block);
  }
  if (truncated) {
    body.push("*\u2026the rest of this very long paper is in the original (link at top).*");
  }
  const front = buildRichHeader(enriched, sourceNote);
  if (enriched.abstract) {
    front.push("## Abstract", escapeMarkdown(enriched.abstract.replace(/\s+/g, " ").trim()));
  } else {
    front.push("## Abstract", "*No abstract available from the publisher \u2014 open the title link.*");
  }
  if (converted.toc.length >= 2) {
    const toc = converted.toc.slice(0, 60).map((t) => `${"  ".repeat(Math.max(0, t.level - 2))}- ${escapeMarkdown(t.text)}`).join("\n");
    front.push("## Contents", toc);
  }
  return chunkRichBlocks([...front, ...body], enriched.title).map((markdown, i) => ({
    title: i === 0 ? "Front matter" : `${enriched.title} (continued)`,
    markdown
  }));
}
__name(buildReadParts, "buildReadParts");
function assemble(paper, converted, sourceNote) {
  return { parts: buildReadParts(paper, converted, sourceNote) };
}
__name(assemble, "assemble");
async function peekCachedReadNow(env, paperId) {
  if (!paperId) return null;
  try {
    const cached = await env.PAPER_KV.get(CACHE_PREFIX + paperId);
    if (!cached) return null;
    const parsed = JSON.parse(cached);
    if (parsed.v !== 8) return null;
    return Array.isArray(parsed.parts) && parsed.parts.length ? parsed : null;
  } catch {
    return null;
  }
}
__name(peekCachedReadNow, "peekCachedReadNow");
async function buildReadNow(env, paper, logger) {
  const cacheKey = paper.id ? CACHE_PREFIX + paper.id : null;
  const cached = await peekCachedReadNow(env, paper.id);
  if (cached) return cached;
  const finish = /* @__PURE__ */ __name(async (result) => {
    result = { ...result, v: 8 };
    if (cacheKey && result.source !== "abstract") {
      try {
        const value = JSON.stringify(result);
        if (value.length <= CACHE_MAX_BYTES) {
          await env.PAPER_KV.put(cacheKey, value, { expirationTtl: CACHE_TTL_SECONDS });
        }
      } catch {
      }
    }
    return result;
  }, "finish");
  let enrichment = {};
  let tooLargeUrl;
  try {
    let arxivId = paper.arxivId?.replace(/v\d+$/, "");
    if (!arxivId && paper.doi) {
      const [s2, crossref] = await Promise.all([
        semanticScholarEnrichment(paper),
        crossrefEnrichment(paper.doi)
      ]);
      enrichment = { ...crossref, ...s2 };
      arxivId = s2.arxivId?.replace(/v\d+$/, "");
    }
    if (arxivId) {
      const fetched = await fetchMarkup(`https://arxiv.org/html/${arxivId}`, "text/html");
      if (fetched && "tooLarge" in fetched) {
        tooLargeUrl = `https://arxiv.org/html/${arxivId}`;
      } else if (fetched && /ltx_|<article|<section/i.test(fetched.text)) {
        const converted = tryConvert(fetched.text, "https://arxiv.org/html/", logger);
        if (converted === "too-large") {
          tooLargeUrl = `https://arxiv.org/html/${arxivId}`;
        } else if (converted) {
          return finish({
            ...assemble(
              { ...paper, arxivId, ...pickMeta(enrichment) },
              converted,
              `\u{1F4D6} *Full text from [arXiv HTML](https://arxiv.org/abs/${arxivId}) \u2014 figures, tables and references included.*`
            ),
            source: "arxiv-html"
          });
        }
      }
    }
    if (paper.doi) {
      const [epmc, crossref] = await Promise.all([
        europePmcFullText(paper.doi),
        enrichment.tdmUrl || enrichment.license ? Promise.resolve(enrichment) : crossrefEnrichment(paper.doi)
      ]);
      enrichment = { ...crossref, ...enrichment };
      if (epmc && "tooLarge" in epmc) {
        tooLargeUrl = tooLargeUrl || `https://europepmc.org/article/MED/${epmc.pmcid}`;
      } else if (epmc) {
        const converted = tryConvert(epmc.xml, `https://europepmc.org/articles/${epmc.pmcid}/bin/`, logger);
        if (converted === "too-large") {
          tooLargeUrl = tooLargeUrl || `https://europepmc.org/article/MED/${epmc.pmcid}`;
        } else if (converted) {
          return finish({
            ...assemble(
              { ...paper, ...pickMeta(enrichment) },
              converted,
              `\u{1F4D6} *Open-access full text from [Europe PMC](https://europepmc.org/article/MED/${epmc.pmcid}) \u2014 figures, tables and references included.*`
            ),
            source: "europepmc"
          });
        }
      }
      if (enrichment.tdmUrl) {
        const fetched = await fetchMarkup(enrichment.tdmUrl, "text/html,application/xml");
        if (fetched && "tooLarge" in fetched) {
          tooLargeUrl = tooLargeUrl || enrichment.tdmUrl;
        } else if (fetched) {
          const converted = tryConvert(fetched.text, enrichment.tdmUrl, logger);
          if (converted === "too-large") {
            tooLargeUrl = tooLargeUrl || enrichment.tdmUrl;
          } else if (converted) {
            return finish({
              ...assemble(
                { ...paper, ...pickMeta(enrichment) },
                converted,
                "\u{1F4D6} *Publisher open full text \u2014 figures, tables and references included where provided.*"
              ),
              source: "crossref-tdm"
            });
          }
        }
      }
      if (!enrichment.openAccessPdf) {
        const s2 = await semanticScholarEnrichment(paper);
        enrichment = { ...enrichment, ...s2 };
      }
    }
  } catch (e) {
    logger.warn(`read-now full text failed, abstract fallback: ${e}`);
  }
  if (tooLargeUrl) {
    const note2 = `\u{1F4DA} *This paper is very large \u2014 converting it here could exceed the Worker's CPU limit, so here's the abstract. [Read the full text](${markdownUrl(tooLargeUrl)}).*`;
    return finish({
      parts: buildRichPaper({ ...paper, ...pickMeta(enrichment), abstract: paper.abstract || enrichment.abstract }, note2).map((markdown) => ({ title: "Abstract", markdown })),
      source: "too-large"
    });
  }
  const pdf = enrichment.openAccessPdf;
  const note = pdf ? `\u{1F4C4} *No open HTML full text found \u2014 [open-access PDF](${markdownUrl(pdf)}) is available; abstract below.*` : "\u{1F4C4} *No open full text found (publisher copy may be paywalled) \u2014 abstract and links below.*";
  return {
    parts: buildRichPaper({ ...paper, ...pickMeta(enrichment), abstract: paper.abstract || enrichment.abstract }, note).map((markdown) => ({ title: "Abstract", markdown })),
    source: "abstract"
  };
}
__name(buildReadNow, "buildReadNow");
function pickMeta(e) {
  const out = {};
  if (e.license) out.license = e.license;
  if (e.keywords?.length) out.keywords = e.keywords;
  return out;
}
__name(pickMeta, "pickMeta");

// src/services/bibtex.ts
function bibEscape(s) {
  return s.replace(/\\/g, "\\\\").replace(/[{}$&#^_~%]/g, (c) => "\\" + c);
}
__name(bibEscape, "bibEscape");
function citeKey(b, used) {
  const author = b.authors && b.authors[0] || "anon";
  const last = author.trim().split(/\s+/).pop() || "anon";
  const year = (b.publishedAt || "").slice(0, 4) || "nd";
  const word = (b.title.toLowerCase().match(/[a-z]{3,}/) || ["paper"])[0];
  let key = (last + year + word).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!key) key = "paper";
  let candidate = key;
  let n = 2;
  while (used.has(candidate)) candidate = key + n++;
  used.add(candidate);
  return candidate;
}
__name(citeKey, "citeKey");
function bookmarksToBibtex(bookmarks) {
  const used = /* @__PURE__ */ new Set();
  const entries = bookmarks.map((b) => {
    const type = b.arxivId && !b.venue ? "misc" : "article";
    const fields = [["title", b.title]];
    if (b.authors?.length) fields.push(["author", b.authors.join(" and ")]);
    if (b.venue) fields.push([type === "article" ? "journal" : "howpublished", b.venue]);
    const year = (b.publishedAt || "").slice(0, 4);
    if (/^\d{4}$/.test(year)) fields.push(["year", year]);
    if (b.doi) fields.push(["doi", b.doi]);
    if (b.arxivId) {
      fields.push(["eprint", b.arxivId.replace(/v\d+$/, "")]);
      fields.push(["archivePrefix", "arXiv"]);
      if (!b.url) fields.push(["url", `https://arxiv.org/abs/${b.arxivId.replace(/v\d+$/, "")}`]);
    }
    if (b.url) fields.push(["url", b.url]);
    const body = fields.map(([k, v]) => `  ${k} = {${bibEscape(v)}}`).join(",\n");
    return `@${type}{${citeKey(b, used)},
${body}
}`;
  });
  return entries.join("\n\n") + (entries.length ? "\n" : "");
}
__name(bookmarksToBibtex, "bookmarksToBibtex");

// src/services/ai_rescue.ts
var AI_CONFIG_KEY = "ai:config";
var AI_HEALTH_KEY = "ai:health";
var AI_PROFILES_KEY = "ai:profiles";
var DEFAULT_AI_MODELS = [
  "@cf/baai/bge-m3",
  "@cf/baai/bge-base-en-v1.5",
  "@cf/baai/bge-small-en-v1.5"
];
var AI_RESCUE_MIN = 0.55;
var AI_RESCUE_WEAK_MIN = 0.62;
var AI_DAILY_PAPER_CAP = 300;
var AI_BREAKER_COOLDOWN_MS = 24 * 3600 * 1e3;
var EMBED_BATCH = 25;
var MODEL_RE = /^@cf\/[A-Za-z0-9_.\/-]{1,80}$/;
function sanitizeAiModels(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const m of raw) {
    if (typeof m === "string" && MODEL_RE.test(m.trim()) && !out.includes(m.trim())) out.push(m.trim());
    if (out.length >= 5) break;
  }
  return out;
}
__name(sanitizeAiModels, "sanitizeAiModels");
async function loadAiConfig(env) {
  try {
    const raw = await env.PAPER_KV.get(AI_CONFIG_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const models = sanitizeAiModels(p?.models);
      return { models: models.length ? models : [...DEFAULT_AI_MODELS], enabled: p?.enabled !== false };
    }
  } catch {
  }
  return { models: [...DEFAULT_AI_MODELS], enabled: true };
}
__name(loadAiConfig, "loadAiConfig");
async function loadAiHealth(env) {
  const empty = { rescuesOffered: 0, rescuesAccepted: 0, embeddedToday: 0 };
  try {
    const raw = await env.PAPER_KV.get(AI_HEALTH_KEY);
    if (!raw) return empty;
    const p = JSON.parse(raw);
    return {
      model: typeof p?.model === "string" ? p.model : void 0,
      breakerUntil: Number(p?.breakerUntil) || void 0,
      notified: p?.notified === true,
      rescuesOffered: Number(p?.rescuesOffered) || 0,
      rescuesAccepted: Number(p?.rescuesAccepted) || 0,
      day: typeof p?.day === "string" ? p.day : void 0,
      embeddedToday: Number(p?.embeddedToday) || 0,
      lastError: typeof p?.lastError === "string" ? p.lastError : void 0
    };
  } catch {
    return empty;
  }
}
__name(loadAiHealth, "loadAiHealth");
async function saveAiHealth(env, health) {
  await env.PAPER_KV.put(AI_HEALTH_KEY, JSON.stringify(health));
}
__name(saveAiHealth, "saveAiHealth");
async function adoptAiModels(env, rawModels) {
  const models = sanitizeAiModels(rawModels);
  if (!models.length) return false;
  const current = await loadAiConfig(env);
  if (JSON.stringify(current.models) === JSON.stringify(models)) return false;
  await env.PAPER_KV.put(AI_CONFIG_KEY, JSON.stringify({ models, enabled: current.enabled }));
  const health = await loadAiHealth(env);
  if (health.breakerUntil || health.notified) {
    health.breakerUntil = void 0;
    health.notified = false;
    await saveAiHealth(env, health);
  }
  return true;
}
__name(adoptAiModels, "adoptAiModels");
async function aiStatusLine(env, now = Date.now()) {
  const health = await loadAiHealth(env);
  const counts = `rescues offered ${health.rescuesOffered}, accepted ${health.rescuesAccepted}`;
  if (!env.AI) return `
\u{1F916} AI rescue: off (no Workers AI binding) \xB7 ${counts}`;
  const config = await loadAiConfig(env);
  if (!config.enabled) return `
\u{1F916} AI rescue: off (disabled) \xB7 ${counts}`;
  if (health.breakerUntil && health.breakerUntil > now) {
    const until = new Date(health.breakerUntil).toISOString().slice(0, 16).replace("T", " ");
    return `
\u{1F916} AI rescue: paused until ${until} UTC (model problem) \u2014 keyword system unaffected \xB7 ${counts}`;
  }
  const model = health.model || config.models[0];
  return `
\u{1F916} AI rescue: on (${model}) \xB7 ${counts}`;
}
__name(aiStatusLine, "aiStatusLine");
async function recordAiRescueAccepted(env) {
  const health = await loadAiHealth(env);
  health.rescuesAccepted++;
  await saveAiHealth(env, health);
}
__name(recordAiRescueAccepted, "recordAiRescueAccepted");
var PROFILE_ROLES2 = /* @__PURE__ */ new Set(["anchor", "keyword", "weak_anchor"]);
function aiProfiles(taxonomy) {
  const out = [];
  for (const section of Object.values(taxonomy.sections)) {
    if (!PROFILE_ROLES2.has(section.role) || section.terms.length === 0) continue;
    const label = section.name.replace(/^include\./, "").replace(/_/g, " ");
    const text = (label + ": " + section.terms.slice(0, 80).join(", ")).slice(0, 2e3);
    out.push({ name: section.name, role: section.role, text });
  }
  return out;
}
__name(aiProfiles, "aiProfiles");
function taxonomyProfileHash(profiles) {
  let h = 5381;
  const s = profiles.map((p) => p.name + "|" + p.role + "|" + p.text).join("\n");
  for (let i = 0; i < s.length; i++) h = (h << 5) + h + s.charCodeAt(i) >>> 0;
  return h.toString(36);
}
__name(taxonomyProfileHash, "taxonomyProfileHash");
async function loadCachedProfiles(env, hash) {
  try {
    const raw = await env.PAPER_KV.get(AI_PROFILES_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (p?.hash !== hash || typeof p?.model !== "string" || !Array.isArray(p?.vectors)) return null;
    return p;
  } catch {
    return null;
  }
}
__name(loadCachedProfiles, "loadCachedProfiles");
function extractVectors(res, expected) {
  const data = res?.data ?? res?.result?.data;
  if (!Array.isArray(data) || data.length !== expected) return null;
  const vecs = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length === 0 || row.some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
    vecs.push(row);
  }
  const dim = vecs[0].length;
  if (vecs.some((v) => v.length !== dim)) return null;
  return vecs;
}
__name(extractVectors, "extractVectors");
async function embedWithModel(ai, model, texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const res = await ai.run(model, { text: batch });
    const vecs = extractVectors(res, batch.length);
    if (!vecs) throw new Error(`model ${model} returned no usable embeddings`);
    out.push(...vecs);
  }
  return out;
}
__name(embedWithModel, "embedWithModel");
async function embedWithChain(ai, models, texts) {
  let lastError = "no models configured";
  for (const model of models) {
    try {
      return { vectors: await embedWithModel(ai, model, texts), model };
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 200);
    }
  }
  return { error: lastError };
}
__name(embedWithChain, "embedWithChain");
function cosine(a, b) {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
__name(cosine, "cosine");
function isAiRescueCandidate(p) {
  if (p.decision !== "reject") return false;
  const reason = p.reason || "";
  if (reason.startsWith("hard negative") || reason.startsWith("excluded title")) return false;
  return !!(p.title || p.abstract);
}
__name(isAiRescueCandidate, "isAiRescueCandidate");
async function aiRescue(env, taxonomy, candidates, now = Date.now()) {
  const none = /* @__PURE__ */ __name((state) => ({ rescued: [], breakerJustOpened: false, state }), "none");
  if (!env.AI || candidates.length === 0) return none("off");
  const config = await loadAiConfig(env);
  if (!config.enabled || config.models.length === 0) return none("off");
  const health = await loadAiHealth(env);
  if (health.breakerUntil && health.breakerUntil > now) return none("paused");
  const profiles = aiProfiles(taxonomy);
  if (profiles.length === 0) return none("off");
  const today = new Date(now).toISOString().slice(0, 10);
  if (health.day !== today) {
    health.day = today;
    health.embeddedToday = 0;
  }
  const room = AI_DAILY_PAPER_CAP - health.embeddedToday;
  if (room <= 0) return none("quota");
  const batch = candidates.slice(0, room);
  health.embeddedToday += batch.length;
  const paperTexts = batch.map((p) => (p.title + "\n" + (p.abstract || "")).slice(0, 2e3));
  const hash = taxonomyProfileHash(profiles);
  const cached = await loadCachedProfiles(env, hash);
  let profileVecs;
  let paperVecs;
  let usedModel;
  if (cached) {
    const chain = [cached.model, ...config.models.filter((m) => m !== cached.model)];
    const got = await embedWithChain(env.AI, chain, paperTexts);
    if ("error" in got) return openBreaker(env, health, got.error, now);
    paperVecs = got.vectors;
    usedModel = got.model;
    if (usedModel === cached.model) {
      profileVecs = cached.vectors;
    } else {
      try {
        const vecs = await embedWithModel(env.AI, usedModel, profiles.map((p) => p.text));
        profileVecs = profiles.map((p, i) => ({ name: p.name, role: p.role, vec: vecs[i] }));
        await env.PAPER_KV.put(AI_PROFILES_KEY, JSON.stringify({ hash, model: usedModel, vectors: profileVecs }));
      } catch (e) {
        return openBreaker(env, health, String(e?.message || e).slice(0, 200), now);
      }
    }
  } else {
    const got = await embedWithChain(env.AI, config.models, [...profiles.map((p) => p.text), ...paperTexts]);
    if ("error" in got) return openBreaker(env, health, got.error, now);
    usedModel = got.model;
    profileVecs = profiles.map((p, i) => ({ name: p.name, role: p.role, vec: got.vectors[i] }));
    paperVecs = got.vectors.slice(profiles.length);
    await env.PAPER_KV.put(AI_PROFILES_KEY, JSON.stringify({ hash, model: usedModel, vectors: profileVecs }));
  }
  const rescued = [];
  batch.forEach((paper, i) => {
    let best = 0;
    let bestProfile = null;
    for (const profile of profileVecs) {
      const sim = cosine(paperVecs[i], profile.vec);
      if (sim > best) {
        best = sim;
        bestProfile = profile;
      }
    }
    if (!bestProfile) return;
    const threshold = bestProfile.role === "weak_anchor" ? AI_RESCUE_WEAK_MIN : AI_RESCUE_MIN;
    if (best < threshold) return;
    const topic = bestProfile.name.replace(/^include\./, "");
    rescued.push({
      ...paper,
      // Review tier only, capped below accept: AI can never auto-deliver.
      score: Math.min(Math.max(paper.score ?? 0, 3), 4.9),
      decision: "review",
      reason: `AI rescue: similar to ${topic} (${best.toFixed(2)}) \u2014 keyword system didn't match, needs your OK`,
      aiScore: Math.round(best * 1e3) / 1e3,
      aiTopic: bestProfile.name
    });
  });
  health.model = usedModel;
  health.breakerUntil = void 0;
  health.notified = false;
  health.lastError = void 0;
  health.rescuesOffered += rescued.length;
  await saveAiHealth(env, health);
  return { rescued, breakerJustOpened: false, state: "ok" };
}
__name(aiRescue, "aiRescue");
async function openBreaker(env, health, error, now) {
  const wasOpen = !!(health.breakerUntil && health.breakerUntil > now);
  health.breakerUntil = now + AI_BREAKER_COOLDOWN_MS;
  health.lastError = error;
  const breakerJustOpened = !wasOpen && !health.notified;
  if (breakerJustOpened) health.notified = true;
  await saveAiHealth(env, health);
  return { rescued: [], breakerJustOpened, state: "error" };
}
__name(openBreaker, "openBreaker");

// config/presets.ts
var RF_CATEGORY_POLICY = {
  priority: ["eess.sp", "eess.iv", "cs.it"],
  conditional: [
    "cs.lg",
    "cs.ai",
    "physics.app-ph",
    "physics.optics",
    "physics.comp-ph",
    "math.na",
    "eess.sy",
    "physics.ins-det",
    "physics.acc-ph"
  ]
};
var ML_TAXONOMY = `# Machine learning relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   application areas; never enough on their own
# context.ml            the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.ml_core]
machine learning
deep learning
neural network
deep neural network
reinforcement learning
representation learning
self-supervised learning
contrastive learning
large language model
llm
diffusion model
generative model
graph neural network
federated learning
meta-learning
few-shot learning
transfer learning
domain adaptation
continual learning
variational autoencoder
generative adversarial network
knowledge distillation
in-context learning
vision transformer
foundation model

[include.ml_methods]
stochastic gradient descent
gradient descent
backpropagation
attention mechanism
mixture of experts
fine-tuning
instruction tuning
reinforcement learning from human feedback
policy gradient
q-learning
bayesian optimization
gaussian process
kernel method
support vector machine
random forest
gradient boosting
dimensionality reduction
hyperparameter optimization
neural architecture search
model compression
quantization aware training
pruning neural network

[include.ml_theory]
generalization bound
pac learning
sample complexity
statistical learning theory
neural tangent kernel
implicit regularization
optimization landscape
convergence analysis of sgd
double descent
scaling law

[include.weak_anchor]
transformer
embedding
pretraining
classification
regression
clustering
benchmark
dataset
optimization
inference
agent
alignment

[include.conditional]
computer vision
natural language processing
speech recognition
robotics
recommender system
time series forecasting
medical imaging
autonomous driving
drug discovery
anomaly detection

[context.ml]
learning
learned
neural
network
model
training
trained
supervised
unsupervised
gradient
loss function
deep
language model

[exclude.hard_title]
power transformer
distribution transformer
erratum
corrigendum
retraction

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;
var BIOMEDICAL_TAXONOMY = `# Biomedical engineering relevance taxonomy
# Lines starting with # are comments. Blank lines are ignored.
# Section headers are in [brackets]; one term per line.
#
# include.*             specific anchors (a match makes the paper relevant on its own)
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   methods; never enough on their own
# context.bio           the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# Your own keywords, one per line. Always searched first; a paper that mentions
# one of them in its title or abstract is delivered. Empty by default.

[include.biomed_core]
biomedical engineering
biomedical signal
biomedical imaging
medical imaging
medical device
biosensor
wearable sensor
physiological signal
electrocardiogram
ecg
electroencephalography
eeg
electromyography
emg
photoplethysmography
ppg
magnetic resonance imaging
mri
computed tomography
ultrasound imaging
positron emission tomography
optical coherence tomography
brain-computer interface
neural interface
prosthesis
implantable device

[include.biomed_applications]
tissue engineering
biomaterial
drug delivery
medical image segmentation
computer-aided diagnosis
digital pathology
radiology
cardiac imaging
neuroimaging
rehabilitation engineering
surgical robot
point-of-care diagnostics
lab-on-a-chip
microfluidic device
blood pressure estimation
heart rate monitoring
sleep staging
seizure detection
glucose monitoring
cancer detection

[include.weak_anchor]
segmentation
sensor
imaging
implant
monitoring
diagnosis
detection
signal processing
wearable
tissue

[include.conditional]
machine learning
deep learning
neural network
artificial intelligence
convolutional neural network
transformer
federated learning
explainable ai

[context.bio]
patient
clinical
medical
biomedical
physiological
health
disease
tissue
cell
brain
heart
cardiac
blood
hospital
in vivo
in vitro

[exclude.hard_title]
erratum
corrigendum
retraction
study protocol

[exclude.soft_abstract]
# Empty by default.

[exclude.titles]
# Title fragments that must always be rejected, regardless of score.
`;
var BLANK_TAXONOMY = `# Paperboy relevance taxonomy (blank)
# No topics yet. Pick a preset with /settings, or fill this file in and send it
# back to the bot as a .txt (/export gives you the current file).
#
# Lines starting with # are comments. Section headers are in [brackets];
# one term per line.
#
# include.keywords      YOUR keywords: always searched; one match in title/abstract delivers
# include.<name>        specific anchors (a match makes the paper relevant on its own).
#                       A section whose name ends in _core also earns a bonus.
# include.weak_anchor   ambiguous across fields; only counts with a context term present
# include.conditional   generic methods; never enough on their own
# context.<name>        the words that legitimise a weak anchor
# exclude.hard_title    reject if found in the title
# exclude.soft_abstract penalty if found in the abstract
# exclude.titles        reject if the title contains this text

[include.keywords]
# The simplest start: list your keywords here, one per line, e.g.
#   graph neural network
#   protein folding
# A paper that mentions one of them in its title or abstract is delivered.

[include.core]

[include.weak_anchor]

[include.conditional]

[context.field]

[search.extra]
# Extra words used only to find papers; a match alone does not make a paper relevant.

[exclude.hard_title]

[exclude.soft_abstract]

[exclude.titles]
`;
var PRESETS = {
  rf: {
    id: "rf",
    name: "RF / microwave / radar",
    description: "Radar, antennas, RF circuits and electromagnetics",
    text: DEFAULT_TAXONOMY,
    arxivCategories: ARXIV_CATEGORIES,
    categoryPolicy: RF_CATEGORY_POLICY
  },
  ml: {
    id: "ml",
    name: "Machine learning",
    description: "Deep learning, LLMs, RL, learning theory",
    text: ML_TAXONOMY,
    arxivCategories: ["cs.LG", "stat.ML"],
    categoryPolicy: {
      priority: ["cs.lg", "stat.ml", "cs.ai", "cs.cv", "cs.cl", "cs.ne"],
      conditional: ["cs.ro", "cs.ir", "eess.sp", "eess.iv", "math.oc", "cs.ma"]
    }
  },
  biomedical: {
    id: "biomedical",
    name: "Biomedical engineering",
    description: "Medical imaging, biosignals, devices, biosensors",
    text: BIOMEDICAL_TAXONOMY,
    arxivCategories: ["physics.med-ph", "q-bio.QM", "q-bio.TO", "eess.IV"],
    categoryPolicy: {
      priority: ["physics.med-ph", "q-bio.qm", "q-bio.to", "q-bio.nc", "q-bio.bm", "eess.iv", "eess.sp"],
      conditional: ["cs.lg", "cs.cv", "cs.ai", "physics.bio-ph", "q-bio.gn", "cs.ro"]
    }
  },
  blank: {
    id: "blank",
    name: "Blank",
    description: "Start empty and import your own topic file",
    text: BLANK_TAXONOMY,
    arxivCategories: [],
    categoryPolicy: null
  }
};
var PRESET_IDS = ["rf", "ml", "biomedical", "blank"];
function isPresetId(value) {
  return PRESET_IDS.includes(value);
}
__name(isPresetId, "isPresetId");
function categoryPolicyFor(field) {
  if (!field || field === "rf") return RF_CATEGORY_POLICY;
  if (field === "custom") return null;
  return PRESETS[field].categoryPolicy;
}
__name(categoryPolicyFor, "categoryPolicyFor");

// src/services/relevance.ts
var FIELD_WEIGHT_TITLE = 3;
var FIELD_WEIGHT_ABSTRACT = 2;
var FIELD_WEIGHT_VENUE = 0.5;
var CORE_BONUS = 2;
var DISTINCT_TERM_BONUS = 0.5;
var MAX_GROUP_SCORE = 5;
var SOFT_PENALTY_PER_TERM = 3;
var SOFT_PENALTY_CAP = 6;
var THRESHOLD_STRONG = 8;
var THRESHOLD_ACCEPT = 5;
var THRESHOLD_REVIEW = 3;
var EMPTY_ABSTRACT_PENALTY = 1;
var STRICT_ARXIV_SCORE = 9;
var KEYWORD_FLOOR = THRESHOLD_ACCEPT;
var WORD_SYNONYM_LIST = {
  mmwave: "mm wave",
  millimetre: "millimeter",
  micrometre: "micrometer",
  metre: "meter",
  centre: "center",
  fibre: "fiber",
  modelling: "modeling",
  optimisation: "optimization",
  analyse: "analyze",
  thz: "terahertz",
  tHz: "terahertz"
};
var WORD_SYNONYMS = new Map(Object.entries(WORD_SYNONYM_LIST));
function stemWord(word) {
  if (word.length <= 3) return word;
  if (word.endsWith("ss") || word.endsWith("us") || word.endsWith("is") || word.endsWith("ics")) return word;
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}
__name(stemWord, "stemWord");
function normalizeText(input) {
  if (!input) return " ";
  const cleaned = input.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!cleaned) return " ";
  const words = cleaned.split(" ");
  for (let i = 0; i < words.length; i++) {
    const synonym = WORD_SYNONYMS.get(words[i]);
    words[i] = synonym === void 0 ? stemWord(words[i]) : synonym.split(" ").map(stemWord).join(" ");
  }
  return " " + words.join(" ") + " ";
}
__name(normalizeText, "normalizeText");
function phraseMatch(term, normalizedText) {
  return normalizedText.includes(" " + term + " ");
}
__name(phraseMatch, "phraseMatch");
function indexText(raw) {
  const text = normalizeText(raw);
  return { text, words: new Set(text.split(" ")) };
}
__name(indexText, "indexText");
function termIn(term, field) {
  if (!term.text || !field.words.has(term.first)) return false;
  return phraseMatch(term.text, field.text);
}
__name(termIn, "termIn");
function isCoreSection(name) {
  return name.startsWith("include.") && name.endsWith("_core");
}
__name(isCoreSection, "isCoreSection");
function compileTerms(section) {
  if (!section) return [];
  return section.terms.map((term) => {
    const text = normalizeText(term).trim();
    return { raw: term, text, first: text.split(" ")[0] };
  });
}
__name(compileTerms, "compileTerms");
function compileTaxonomy(taxonomy, categoryPolicy = RF_CATEGORY_POLICY) {
  const groups = [];
  const context = [];
  let hardTitle = [];
  let softAbstract = [];
  let excludedTitles = [];
  for (const section of Object.values(taxonomy.sections)) {
    switch (section.role) {
      case "context":
        context.push(...compileTerms(section));
        break;
      case "hard_title":
        hardTitle = hardTitle.concat(compileTerms(section));
        break;
      case "soft_abstract":
        softAbstract = softAbstract.concat(compileTerms(section));
        break;
      case "titles":
        excludedTitles = excludedTitles.concat(compileTerms(section));
        break;
      case "search":
        break;
      default:
        groups.push({ name: section.name, role: section.role, terms: compileTerms(section) });
    }
  }
  return {
    groups,
    context,
    hardTitle,
    softAbstract,
    excludedTitles,
    priorityArxiv: categoryPolicy ? new Set(categoryPolicy.priority.map((c) => c.toLowerCase())) : null,
    conditionalArxiv: categoryPolicy ? new Set(categoryPolicy.conditional.map((c) => c.toLowerCase())) : null,
    semantic: buildProfiles(taxonomy)
  };
}
__name(compileTaxonomy, "compileTaxonomy");
function bestFieldWeight(term, title, abstract, venue) {
  let weight = 0;
  if (termIn(term, title)) weight = Math.max(weight, FIELD_WEIGHT_TITLE);
  if (termIn(term, abstract)) weight = Math.max(weight, FIELD_WEIGHT_ABSTRACT);
  if (termIn(term, venue)) weight = Math.max(weight, FIELD_WEIGHT_VENUE);
  return weight;
}
__name(bestFieldWeight, "bestFieldWeight");
function scorePaper(paper, compiled, opts = {}) {
  const title = indexText(paper.title);
  const abstract = indexText(paper.abstract);
  const venue = indexText(paper.journal || paper.source);
  for (const term of compiled.hardTitle) {
    if (termIn(term, title)) {
      return reject(paper, 0, [], "hard negative in title: " + term.raw);
    }
  }
  for (const term of compiled.excludedTitles) {
    if (title.text.includes(term.text)) {
      return reject(paper, 0, [], "excluded title: " + term.raw);
    }
  }
  const rfContext = compiled.context.some((term) => termIn(term, title)) || compiled.context.some((term) => termIn(term, abstract)) || compiled.context.some((term) => termIn(term, venue));
  const groupScores = [];
  let anchorFound = false;
  let coreInTitleOrAbstract = false;
  let conditionalMatched = false;
  let keywordHit = false;
  for (const group of compiled.groups) {
    const isWeak = group.role === "weak_anchor";
    if (isWeak && !rfContext) continue;
    const matched = [];
    let best = 0;
    for (const term of group.terms) {
      const weight = bestFieldWeight(term, title, abstract, venue);
      if (weight > 0) {
        matched.push(term.raw);
        best = Math.max(best, weight);
        if (isCoreSection(group.name) && weight >= FIELD_WEIGHT_ABSTRACT) {
          coreInTitleOrAbstract = true;
        }
      }
    }
    if (best === 0) continue;
    if (group.role === "conditional") {
      conditionalMatched = true;
    } else {
      if (group.role === "keyword" && best >= FIELD_WEIGHT_ABSTRACT) keywordHit = true;
      anchorFound = true;
    }
    const bonus = matched.length >= 2 ? DISTINCT_TERM_BONUS : 0;
    groupScores.push({
      name: group.name,
      score: Math.min(best + bonus, MAX_GROUP_SCORE),
      matched
    });
  }
  const sem = semanticScore(paper.title, paper.abstract, paper.journal || paper.source, compiled.semantic);
  const fb = feedbackScore(paper.title, paper.abstract, opts.learn);
  const softHitsEarly = compiled.softAbstract.filter((term) => termIn(term, abstract));
  if (!anchorFound) {
    const rescuePoints = sem.score * SEMANTIC_MAX_POINTS + fb.score * FEEDBACK_MAX_POINTS - Math.min(SOFT_PENALTY_PER_TERM * softHitsEarly.length, SOFT_PENALTY_CAP);
    const rescuableTopic = sem.role === "anchor" || sem.role === "keyword" || sem.role === "weak_anchor" && (rfContext || sem.contextSignal);
    if (rescuableTopic && sem.score >= SEMANTIC_RESCUE_MIN && rescuePoints >= 0.4) {
      const proven = sem.score >= 0.45 && fb.score >= 0.35;
      const score = Math.round((THRESHOLD_REVIEW + Math.max(0, rescuePoints)) * 10) / 10;
      return {
        ...paper,
        score: proven ? Math.max(score, THRESHOLD_ACCEPT) : Math.min(score, THRESHOLD_ACCEPT - 0.1),
        decision: proven ? "accept" : "review",
        matchedGroups: [],
        reason: `semantic match ${sem.topic.replace(/^include\./, "")} (${sem.score.toFixed(2)})` + (fb.votes ? `, feedback ${fb.score >= 0 ? "+" : ""}${fb.score.toFixed(2)}` : "") + (proven ? "" : " \u2014 no exact anchor, needs your OK"),
        keywordScore: 0,
        semanticScore: sem.score,
        semanticTopic: sem.topic,
        feedbackScore: fb.score
      };
    }
    return {
      ...reject(
        paper,
        0,
        [],
        conditionalMatched ? "only conditional topics matched, no specific anchor" : "no specific anchor matched"
      ),
      keywordScore: 0,
      semanticScore: sem.score,
      semanticTopic: sem.topic,
      feedbackScore: fb.score
    };
  }
  let total = groupScores.reduce((sum, group) => sum + group.score, 0);
  if (coreInTitleOrAbstract) total += CORE_BONUS;
  if (keywordHit) total = Math.max(total, KEYWORD_FLOOR);
  const softHits = softHitsEarly;
  if (softHits.length > 0) {
    total -= Math.min(SOFT_PENALTY_PER_TERM * softHits.length, SOFT_PENALTY_CAP);
  }
  const keywordScore = Math.round(total * 10) / 10;
  total += sem.score * SEMANTIC_MAX_POINTS + fb.score * FEEDBACK_MAX_POINTS;
  if (keywordHit) total = Math.max(total, KEYWORD_FLOOR);
  total = Math.round(total * 10) / 10;
  const matchedGroups = groupScores.map((group) => group.name.replace(/^include\./, ""));
  const category = (paper.category || "").toLowerCase();
  const gate = compiled.priorityArxiv && compiled.conditionalArxiv;
  const isArxiv = !!gate && paper.source.toLowerCase().includes("arxiv") && !!category;
  const isStrictCategory = isArxiv && !compiled.priorityArxiv.has(category) && !compiled.conditionalArxiv.has(category);
  const strongBlocked = isArxiv && compiled.conditionalArxiv.has(category) && !coreInTitleOrAbstract;
  let acceptThreshold = THRESHOLD_ACCEPT + (opts.learn?.thresholdAdj || 0);
  if (paper.abstract.trim() === "") acceptThreshold += EMPTY_ABSTRACT_PENALTY;
  if (strongBlocked) acceptThreshold = Math.max(acceptThreshold, THRESHOLD_STRONG);
  let decision;
  if (total >= THRESHOLD_STRONG) decision = "strong_accept";
  else if (total >= acceptThreshold) decision = "accept";
  else if (total >= THRESHOLD_REVIEW) decision = "review";
  else decision = "reject";
  if (strongBlocked && decision === "strong_accept") decision = "accept";
  if (isStrictCategory && total < STRICT_ARXIV_SCORE) {
    decision = total >= THRESHOLD_REVIEW ? "review" : "reject";
  }
  if (keywordHit && total >= KEYWORD_FLOOR && (decision === "review" || decision === "reject")) {
    decision = "accept";
  }
  const breakdown = ` [kw ${keywordScore.toFixed(1)} + sem ${sem.score.toFixed(2)}` + (fb.votes ? ` + fb ${fb.score >= 0 ? "+" : ""}${fb.score.toFixed(2)}` : "") + "]";
  const reason = decision === "reject" ? "low score" + breakdown : matchedGroups.join(", ") + (softHits.length ? " (penalty: " + softHits.map((t) => t.raw).join(", ") + ")" : "") + breakdown;
  return {
    ...paper,
    score: total,
    decision,
    matchedGroups,
    reason,
    keywordScore,
    semanticScore: sem.score,
    semanticTopic: sem.topic,
    feedbackScore: fb.score
  };
}
__name(scorePaper, "scorePaper");
function reject(paper, score, matchedGroups, reason) {
  return { ...paper, score, decision: "reject", matchedGroups, reason };
}
__name(reject, "reject");
function isSendable(scored) {
  return scored.decision === "strong_accept" || scored.decision === "accept";
}
__name(isSendable, "isSendable");

// src/services/review.ts
var STOPWORDS2 = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "using",
  "based",
  "via",
  "this",
  "that",
  "these",
  "those",
  "their",
  "its",
  "our",
  "new",
  "novel",
  "toward",
  "towards",
  "study",
  "analysis",
  "approach",
  "method",
  "methods",
  "results",
  "paper",
  "design",
  "performance",
  "system",
  "systems",
  "application",
  "applications",
  "review",
  "using",
  "can",
  "may",
  "are",
  "was",
  "were",
  "has",
  "have",
  "been",
  "not",
  "but"
]);
function isContentWord(word) {
  return word.length >= 3 && !STOPWORDS2.has(word) && !/^\d+$/.test(word);
}
__name(isContentWord, "isContentWord");
function extractCandidateTerms(paper, taxonomy, limit = 3) {
  const existing = /* @__PURE__ */ new Set();
  for (const section of Object.values(taxonomy.sections)) {
    for (const term of section.terms) {
      const normalised = normalizeText(term).trim();
      if (normalised) existing.add(normalised);
    }
  }
  const titleWords = normalizeText(paper.title).trim().split(" ").filter(Boolean);
  const abstractText = " " + normalizeText(paper.abstract).trim() + " ";
  const counts = /* @__PURE__ */ new Map();
  for (let size = 2; size <= 3; size++) {
    for (let i = 0; i + size <= titleWords.length; i++) {
      const words = titleWords.slice(i, i + size);
      if (!words.every(isContentWord)) continue;
      const phrase = words.join(" ");
      if (phrase.length < 8) continue;
      if (existing.has(phrase)) continue;
      let covered = false;
      for (const term of existing) {
        if (term.includes(phrase) || phrase.includes(term)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      const occurrences = abstractText.split(" " + phrase + " ").length - 1;
      if (occurrences < 1) continue;
      counts.set(phrase, size * 10 + occurrences);
    }
  }
  const preferred = paper.matchedGroups && paper.matchedGroups.length > 0 ? "include." + paper.matchedGroups[0] : fallbackSection(taxonomy);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, limit).map(([term, score]) => ({ term, section: preferred, score }));
}
__name(extractCandidateTerms, "extractCandidateTerms");
function fallbackSection(taxonomy) {
  const anchors = Object.values(taxonomy.sections).filter((s) => s.role === "anchor").map((s) => s.name);
  return anchors.find((n) => n.endsWith("_core")) || anchors[0] || "include.core";
}
__name(fallbackSection, "fallbackSection");
function buildReviewCard(paper, index, total, body) {
  const score = typeof paper.score === "number" ? paper.score.toFixed(1) : "?";
  const header = `\u{1F50E} <b>Review ${index + 1}/${total}</b> \xB7 score ${score} \xB7 <i>not sent</i>`;
  const nav = [];
  if (index > 0) nav.push({ text: "\u25C0", callback_data: `rc|${index - 1}` });
  nav.push({ text: `${index + 1}/${total}`, callback_data: "noop" });
  if (index < total - 1) nav.push({ text: "\u25B6", callback_data: `rc|${index + 1}` });
  return {
    header,
    keyboard: {
      inline_keyboard: [
        [
          { text: "\u{1F44D} Publish", callback_data: `rv|1|${index}` },
          { text: "\u{1F44E} Keep out", callback_data: `rv|0|${index}` }
        ],
        nav
      ]
    }
  };
}
__name(buildReviewCard, "buildReviewCard");

// src/handlers/settings_ui.ts
var ONBOARDING_STEPS = 5;
function nextOnboardingStep(settings) {
  if (!settings.updatesAsked) return "updates";
  if (!settings.topicsAsked) return "topics";
  if (!settings.delivery) return "delivery";
  if (!settings.period) return "period";
  if (settings.period === "weekly" && typeof settings.weekday !== "number") return "weekday";
  if (typeof settings.utcOffsetMinutes !== "number") return "offset";
  if (typeof settings.hour !== "number") return "hour";
  if (typeof settings.maxPapers !== "number") return "max";
  return "done";
}
__name(nextOnboardingStep, "nextOnboardingStep");
function stepNumber(step) {
  if (step === "updates") return 1;
  if (step === "topics") return 2;
  if (step === "delivery") return 3;
  if (step === "max") return 5;
  return 4;
}
__name(stepNumber, "stepNumber");
var BACK_CLEARS = {
  updates: ["updatesAsked"],
  topics: ["topicsAsked"],
  delivery: ["delivery"],
  period: ["period", "weekday"],
  offset: ["utcOffsetMinutes"],
  hour: ["hour"]
};
function stepTitle(step, title) {
  return step ? `<b>Step ${stepNumber(step)} of ${ONBOARDING_STEPS} \xB7 ${title}</b>
` : `<b>${title}</b>
`;
}
__name(stepTitle, "stepTitle");
function backRow(onboarding, to) {
  return onboarding ? [[{ text: "\u2B05 Back", callback_data: `s|bk|${to}` }]] : [[{ text: "\u2B05 Settings", callback_data: "s|m|menu" }]];
}
__name(backRow, "backRow");
var COMMON_OFFSETS = [-480, -300, -180, 0, 60, 120, 180, 210, 240, 270, 330, 480];
function fieldLabel(field) {
  if (!field) return "RF / microwave / radar (default)";
  if (field === "custom") return "Your own list (topics.txt)";
  return PRESETS[field].name;
}
__name(fieldLabel, "fieldLabel");
function topicsScreen(onboarding, keywordCount) {
  const current = !onboarding && typeof keywordCount === "number" ? `<b>Topic terms now:</b> ${keywordCount}

` : "";
  const rows = [
    [
      { text: "RF / radar", callback_data: "s|p|rf" },
      { text: "Machine learning", callback_data: "s|p|ml" },
      { text: "Biomedical", callback_data: "s|p|biomedical" }
    ]
  ];
  if (onboarding) {
    rows.push([{ text: "Skip for now", callback_data: "s|tskip" }]);
    rows.push(...backRow(true, "updates"));
  } else {
    rows.push([{ text: "\u{1F4C4} Send me my topic file", callback_data: "s|tx" }]);
    rows.push([{ text: "Start empty (Blank)", callback_data: "s|p|blank" }]);
    rows.push(...backRow(false, ""));
  }
  return {
    text: stepTitle(onboarding ? "topics" : void 0, "Your topics") + current + (onboarding ? "I've sent you a topics file (<b>topics.txt</b>). Open it, write your keywords under <b>[include.keywords]</b>, one per line, and <b>send the file back</b> here.\n\n" : "To change your topics, send me an edited <b>.txt</b> file at any time. Tap below to get your current one.\n\n") + "Or start from a ready list (I'll send it as a .txt so you can edit it):",
    keyboard: { inline_keyboard: rows }
  };
}
__name(topicsScreen, "topicsScreen");
function presetConfirmScreen(presetId, currentTerms) {
  const name = PRESETS[presetId]?.name || presetId;
  return {
    text: `Switch to <b>${escapeHtml(name)}</b>?

This replaces your current topic list (${currentTerms} terms). Send /export first if you want to keep a copy.`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Replace it", callback_data: `s|pc|${presetId}` },
          { text: "Cancel", callback_data: "s|m|menu" }
        ]
      ]
    }
  };
}
__name(presetConfirmScreen, "presetConfirmScreen");
function deliveryScreen(onboarding, channelTitle) {
  const prefix = stepTitle(onboarding ? "delivery" : void 0, "Where to send papers");
  const channelLine = channelTitle ? `
<i>Channel already connected: ${escapeHtml(channelTitle)}</i>` : "";
  return {
    text: prefix + "\u2022 <b>This chat</b> \u2014 I send papers right here. Nothing else to set up.\n\u2022 <b>A channel</b> \u2014 I post to a Telegram channel you own (handy for sharing with a group)." + channelLine,
    keyboard: {
      inline_keyboard: [
        [
          { text: "This chat", callback_data: "s|d|chat" },
          { text: "A channel", callback_data: "s|d|channel" }
        ],
        ...backRow(onboarding, "topics")
      ]
    }
  };
}
__name(deliveryScreen, "deliveryScreen");
function periodScreen(onboarding) {
  return {
    text: stepTitle(onboarding ? "period" : void 0, "How often") + "How often should I send you new papers?",
    keyboard: {
      inline_keyboard: [
        [
          { text: "Every day", callback_data: "s|pr|daily" },
          { text: "Twice a day", callback_data: "s|pr|twice" },
          { text: "Every week", callback_data: "s|pr|weekly" }
        ],
        ...backRow(onboarding, "delivery")
      ]
    }
  };
}
__name(periodScreen, "periodScreen");
function weekdayScreen(onboarding) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  return {
    text: stepTitle(onboarding ? "weekday" : void 0, "Which day") + "Which day of the week?",
    keyboard: {
      inline_keyboard: [
        order.slice(0, 4).map((d) => ({ text: WEEKDAY_NAMES[d].slice(0, 3), callback_data: `s|wd|${d}` })),
        order.slice(4).map((d) => ({ text: WEEKDAY_NAMES[d].slice(0, 3), callback_data: `s|wd|${d}` })),
        ...backRow(onboarding, "period")
      ]
    }
  };
}
__name(weekdayScreen, "weekdayScreen");
function channelInstructions(botUsername2) {
  const who = botUsername2 ? `@${escapeHtml(botUsername2)}` : "this bot";
  return `\u{1F4E2} <b>Connect your channel</b>
Open your channel \u2192 <b>Administrators</b> \u2192 <b>Add admin</b> \u2192 search ${who} \u2192 allow <b>Post messages</b>.

I'll notice it automatically and confirm here \u2014 no channel ID needed. Until then, papers come to this chat.`;
}
__name(channelInstructions, "channelInstructions");
function offsetScreen(onboarding = false) {
  const prefix = stepTitle(onboarding ? "offset" : void 0, "Your time zone");
  const rows = [];
  for (let i = 0; i < COMMON_OFFSETS.length; i += 4) {
    rows.push(
      COMMON_OFFSETS.slice(i, i + 4).map((min) => ({
        text: min === 0 ? "UTC" : formatUtcOffset(min).replace("UTC", ""),
        callback_data: `s|o|${min}`
      }))
    );
  }
  return {
    text: prefix + "Your time zone (UTC offset).\n<i>Not listed? Type it, e.g. <code>+3:30</code>, <code>-5</code> or <code>+5:45</code>.</i>",
    keyboard: { inline_keyboard: [...rows, ...backRow(onboarding, "period")] }
  };
}
__name(offsetScreen, "offsetScreen");
function hourScreen(offsetMinutes, settings = {}, onboarding = false) {
  const rows = [];
  for (let start = 0; start < 24; start += 6) {
    const row = [];
    for (let h = start; h < start + 6; h++) {
      row.push({ text: `${String(h).padStart(2, "0")}:00`, callback_data: `s|h|${h}` });
    }
    rows.push(row);
  }
  const what = settings.period === "twice" ? "the <b>first</b> delivery time; the second comes 12 hours later" : settings.period === "weekly" ? `the time on ${escapeHtml(WEEKDAY_NAMES[scheduleOf(settings).weekday])}` : "the time of day";
  return {
    text: stepTitle(onboarding ? "hour" : void 0, "Delivery time") + `Pick ${what} (your time, ${escapeHtml(formatUtcOffset(offsetMinutes))}):`,
    keyboard: { inline_keyboard: [...rows, ...backRow(onboarding, "offset")] }
  };
}
__name(hourScreen, "hourScreen");
function maxPapersScreen(onboarding) {
  return {
    text: stepTitle(onboarding ? "max" : void 0, "Papers per delivery") + "At most how many papers per delivery? The best matches come first; the rest wait for the next one.",
    keyboard: {
      inline_keyboard: [
        [
          { text: "10", callback_data: "s|mx|10" },
          { text: "20", callback_data: "s|mx|20" },
          { text: "All", callback_data: "s|mx|0" }
        ],
        ...backRow(onboarding, "hour")
      ]
    }
  };
}
__name(maxPapersScreen, "maxPapersScreen");
function describeDelivery(settings, target) {
  if (!target) return "nowhere yet (claim the bot first)";
  if (target.kind === "channel") return settings.channelTitle ? `channel \u201C${escapeHtml(settings.channelTitle)}\u201D` : "your channel";
  if (target.fallback) return "this chat (waiting for you to add me to a channel)";
  return "this chat";
}
__name(describeDelivery, "describeDelivery");
function describeSchedule(settings) {
  const { offset, period, weekday } = scheduleOf(settings);
  const times = deliveryHours(settings).map((h) => `${String(h).padStart(2, "0")}:00`).join(" and ");
  const when = period === "weekly" ? `every ${WEEKDAY_NAMES[weekday]} at ${times}` : period === "twice" ? `twice a day, ${times}` : `every day at ${times}`;
  return `${when} (${formatUtcOffset(offset)})`;
}
__name(describeSchedule, "describeSchedule");
function describeMaxPapers(settings) {
  return settings.maxPapers ? `up to ${settings.maxPapers}` : "all (up to the free-plan limit)";
}
__name(describeMaxPapers, "describeMaxPapers");
function settingsMenu(settings, target, note = "") {
  return {
    text: (note ? note + "\n\n" : "") + `\u2699\uFE0F <b>Settings</b>
<b>Topics:</b> ${escapeHtml(fieldLabel(settings.field))}
<b>Papers go to:</b> ${describeDelivery(settings, target)}
<b>Schedule:</b> ${escapeHtml(describeSchedule(settings))}
<b>Per delivery:</b> ${escapeHtml(describeMaxPapers(settings))}
<b>Allowed users:</b> ${sanitizeAllowedUserIds(settings.allowedUserIds).length} of ${MAX_ALLOWED_USERS}`,
    keyboard: {
      inline_keyboard: [
        [
          { text: "Topics", callback_data: "s|m|field" },
          { text: "Delivery", callback_data: "s|m|delivery" }
        ],
        [
          { text: "Schedule", callback_data: "s|m|time" },
          { text: "Papers per delivery", callback_data: "s|m|max" }
        ],
        [{ text: "\u{1F465} Allowed users", callback_data: "s|m|users" }],
        [{ text: "\u{1F50D} Run a scan now", callback_data: "s|scan" }],
        [{ text: "\u{1F4E6} Backup & restore", callback_data: "b|menu" }]
      ]
    }
  };
}
__name(settingsMenu, "settingsMenu");
function updatesStepScreen(connected) {
  if (connected) {
    return {
      text: stepTitle("updates", "Updates") + "When I get a new version, I can install it myself with one tap, using the Cloudflare token you gave at install.\n\nKeep one-tap updates on?\n\n<i>If you say no, I forget the token and only tell you when a new version is out. You can turn it back on in /settings \u2192 Updates.</i>",
      keyboard: {
        inline_keyboard: [
          [{ text: "Yes, keep it", callback_data: "s|upd|keep" }],
          [{ text: "No, just notify me", callback_data: "s|upd|drop" }]
        ]
      }
    };
  }
  return {
    text: stepTitle("updates", "Updates") + "Want new versions installed with one tap? Send me a Cloudflare API token once.\n\n1. Tap <b>Create token on Cloudflare</b> (log in if asked). Everything is pre-filled.\n2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n3. Copy the token and paste it here. I delete your message right away.\n\n<i>The token can only edit your Workers. Skip this and I'll just tell you when there's a new version; you can turn it on later in /settings \u2192 Updates.</i>",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on Cloudflare", url: cloudflareTokenUrl("update") }],
        [{ text: "Skip for now", callback_data: "s|upd|skip" }]
      ]
    }
  };
}
__name(updatesStepScreen, "updatesStepScreen");
function doneScreen(settings, target, info) {
  const summary = `\u2705 <b>All set! Here's your setup:</b>
<b>Updates:</b> ${escapeHtml(info.updates)}
<b>Topics:</b> ${escapeHtml(fieldLabel(settings.field))}${info.keywords ? ` \xB7 ${info.keywords} terms` : ""}
<b>Papers go to:</b> ${describeDelivery(settings, target)}
<b>Schedule:</b> ${escapeHtml(describeSchedule(settings))}
<b>Per delivery:</b> ${escapeHtml(describeMaxPapers(settings))}

Change any of this with /settings. /help lists every command.`;
  const change = [{ text: "Change something", callback_data: "s|m|menu" }];
  if (info.blank) {
    return {
      text: summary + "\n\n<b>No topics yet.</b> Send me a .txt with your keywords, or pick a ready list in /settings \u2192 Topics.",
      keyboard: { inline_keyboard: [change] }
    };
  }
  return {
    text: summary,
    keyboard: { inline_keyboard: [[{ text: "\u{1F50D} Run first scan", callback_data: "s|scan" }], change] }
  };
}
__name(doneScreen, "doneScreen");
var NO_TOPICS_MESSAGE = "\u{1F4ED} <b>No topics yet.</b>\nPick a ready list in /settings \u2192 Topics, or /export the topic file, fill it in and send it back as a .txt.";
function allowedUsersScreen(settings, note = "") {
  const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
  const rows = [];
  for (const id of ids) {
    rows.push([{ text: `\u{1F5D1} Remove ${id}`, callback_data: `s|au|rm|${id}` }]);
  }
  if (ids.length < MAX_ALLOWED_USERS) {
    rows.push([{ text: "\u2795 Add a user", callback_data: "s|au|add" }]);
  }
  rows.push(...backRow(false, ""));
  const list = ids.length ? ids.map((id) => `\u2022 <code>${id}</code>`).join("\n") : "<i>Nobody yet \u2014 only you can use the bot.</i>";
  return {
    text: (note ? note + "\n\n" : "") + "\u{1F465} <b>Allowed users</b> (" + ids.length + " of " + MAX_ALLOWED_USERS + ")\n\nPeople you add can tap \u{1F44D} \u{1F44E} \u2795 \u2B50 \u{1F4F0} under papers (in your channel too) and use /saved (their own list), /recent, /stats, /version and /help. They <b>cannot</b> change topics or settings, run scans, update, back up, or add people \u2014 that stays yours alone. Everyone else still gets no reply at all.\n\n" + list + `

<i>At most ${MAX_ALLOWED_USERS} people plus you: each tap is only a few Worker/KV operations, so that stays comfortably inside the free plan.</i>`,
    keyboard: { inline_keyboard: rows }
  };
}
__name(allowedUsersScreen, "allowedUsersScreen");

// src/services/query.ts
var MAX_QUERY_KEYWORDS = 20;
var MAX_QUERY_CHUNKS_PER_RUN = 3;
var QUERY_STATE_KEY = "query:state";
function clean(term) {
  return term.trim().replace(/\s+/g, " ");
}
__name(clean, "clean");
function pushUnique(list, seen, term) {
  const t = clean(term);
  if (t.length < 2 || seen.has(t)) return;
  seen.add(t);
  list.push(t);
}
__name(pushUnique, "pushUnique");
function searchUniverse(taxonomy) {
  const sections = Object.values(taxonomy.sections);
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const role of ["keyword", "anchor", "weak_anchor", "search"]) {
    for (const s of sections.filter((x) => x.role === role)) for (const term of s.terms) pushUnique(out, seen, term);
  }
  return out;
}
__name(searchUniverse, "searchUniverse");
function sectionHeads(taxonomy) {
  const lists = Object.values(taxonomy.sections).filter((s) => s.role === "anchor" || s.role === "search").map((s) => s.terms.map(clean));
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) pushUnique(out, seen, l[i]);
  return out;
}
__name(sectionHeads, "sectionHeads");
function chunkTerms(terms, size = MAX_QUERY_KEYWORDS) {
  const chunks = [];
  for (let i = 0; i < terms.length; i += size) chunks.push(terms.slice(i, i + size));
  return chunks;
}
__name(chunkTerms, "chunkTerms");
function categoriesFor(field) {
  if (!field || field === "rf") return PRESETS.rf.arxivCategories;
  if (field === "custom" || field === "blank") return [];
  return PRESETS[field].arxivCategories;
}
__name(categoriesFor, "categoriesFor");
function buildFetchPlan(taxonomy, field, state = null, maxChunks = MAX_QUERY_CHUNKS_PER_RUN) {
  const universe = searchUniverse(taxonomy);
  const categories = categoriesFor(field);
  const known = new Set(state?.known ?? universe);
  const all = chunkTerms(universe);
  if (all.length <= maxChunks) {
    return {
      chunks: all,
      categories,
      keywords: universe,
      totalTerms: universe.length,
      cycleRuns: 1,
      nextState: { cursor: 0, known: universe }
    };
  }
  const priority = [];
  const seen = /* @__PURE__ */ new Set();
  const keywordTerms = Object.values(taxonomy.sections).filter((s) => s.role === "keyword").flatMap((s) => s.terms);
  for (const t of keywordTerms) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);
  for (const t of universe) if (priority.length < MAX_QUERY_KEYWORDS && !known.has(t)) pushUnique(priority, seen, t);
  for (const t of sectionHeads(taxonomy)) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);
  const rest = universe.filter((t) => !seen.has(t));
  const restChunks = chunkTerms(rest);
  const perRun = Math.max(1, maxChunks - 1);
  const start = restChunks.length ? ((state?.cursor ?? 0) % restChunks.length + restChunks.length) % restChunks.length : 0;
  const rotating = [];
  for (let i = 0; i < Math.min(perRun, restChunks.length); i++) rotating.push(restChunks[(start + i) % restChunks.length]);
  const chunks = [priority, ...rotating].filter((c) => c.length > 0);
  return {
    chunks,
    categories,
    keywords: chunks.flat(),
    totalTerms: universe.length,
    cycleRuns: Math.max(1, Math.ceil(restChunks.length / perRun)),
    nextState: { cursor: restChunks.length ? (start + perRun) % restChunks.length : 0, known: universe }
  };
}
__name(buildFetchPlan, "buildFetchPlan");
async function loadQueryState(env) {
  const raw = await env.PAPER_KV.get(QUERY_STATE_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s && typeof s.cursor === "number" && Array.isArray(s.known)) return s;
  } catch {
  }
  return null;
}
__name(loadQueryState, "loadQueryState");
async function saveQueryState(env, state) {
  await env.PAPER_KV.put(QUERY_STATE_KEY, JSON.stringify(state));
}
__name(saveQueryState, "saveQueryState");
function describeCoverage(plan) {
  if (plan.totalTerms === 0) return "No search terms yet.";
  if (plan.cycleRuns <= 1) return `All ${plan.totalTerms} terms are searched on every run.`;
  return `${plan.totalTerms} terms: your keywords, new terms and each section's first terms are searched every run; the rest rotate, so every term is searched at least once every ${plan.cycleRuns} runs.`;
}
__name(describeCoverage, "describeCoverage");

// src/bot_wiring.ts
var BOT_COMMANDS = [
  { command: "scan", description: "Run a scan now \u2014 fetch and deliver new papers immediately" },
  { command: "settings", description: "Topics, delivery, schedule, updates" },
  { command: "review", description: "Review cards for papers scored 3.0\u20135.0 (\u{1F44D} sends, \u{1F44E} keeps out)" },
  { command: "report", description: "Run history for the last N days (default 14)" },
  { command: "feedback", description: "\u{1F44D}/\u{1F44E} tallies collected from the buttons" },
  { command: "topics", description: "Show the relevance taxonomy (optionally one section)" },
  { command: "add", description: "Add a term: /add <section> <term>" },
  { command: "remove", description: "Remove a term: /remove <section> <term>" },
  { command: "config", description: "Section sizes and when the taxonomy was last edited" },
  { command: "reset", description: "Restore the default taxonomy (/reset confirm)" },
  { command: "export", description: "Send the taxonomy as a .txt file" },
  { command: "import", description: "Send a .txt taxonomy file to replace the current one" },
  { command: "recent", description: "Re-post papers from last run (default 5, max 10)" },
  { command: "stats", description: "Venue histogram and totals for the last 30 runs" },
  { command: "saved", description: "\u2B50 Bookmarked papers (tap \u2795 under a paper to save it)" },
  { command: "bib", description: "\u{1F4DA} Export bookmarked papers as a BibTeX (.bib) file" },
  { command: "status", description: "Show last run status and statistics" },
  { command: "update", description: "Check for a new Paperboy version and update in one tap" },
  { command: "version", description: "Show the running version" },
  { command: "backup", description: "Get a backup of your settings and topics (send it back to restore)" },
  { command: "help", description: "Show available commands" }
];
var WEBHOOK_MARKER_KEY = "setup:webhook";
var ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];
async function sha256Hex2(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex2, "sha256Hex");
async function webhookMarker(webhookUrl, secret) {
  return (await sha256Hex2(`${webhookUrl}|${secret}|${ALLOWED_UPDATES.join(",")}`)).slice(0, 32);
}
__name(webhookMarker, "webhookMarker");

// src/handlers/update_ui.ts
var UNDO_KEY = "update:undo";
var UNDO_TTL_SECONDS = 7 * 86400;
async function loadUndo(env, now = Date.now()) {
  const raw = await env.PAPER_KV.get(UNDO_KEY);
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (typeof r?.versionId === "string" && typeof r?.from === "string" && typeof r?.to === "string" && now - Number(r.at) < UNDO_TTL_SECONDS * 1e3) return r;
  } catch {
  }
  return null;
}
__name(loadUndo, "loadUndo");
function undoButton(u) {
  return [{ text: `\u21A9\uFE0F Undo update (back to ${u.from})`, callback_data: "u|undo" }];
}
__name(undoButton, "undoButton");
function updateAvailableScreen(info, method = "github") {
  let text = `\u{1F195} <b>${BOT_NAME} ${escapeHtml(info.version)} is available</b> (you have ${escapeHtml(VERSION)})`;
  if (info.notes.length) text += "\n\n" + info.notes.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
  if (info.wrangler_changes?.length) {
    text += "\n\n<b>One manual step after updating</b> (Cloudflare dashboard \u2192 your Worker \u2192 Settings):\n" + info.wrangler_changes.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
  }
  if (method === "notify") {
    return {
      text,
      keyboard: {
        inline_keyboard: [
          [{ text: "How to update", callback_data: "u|manual" }],
          [{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }],
          [{ text: "Later", callback_data: "u|later" }]
        ]
      }
    };
  }
  text += "\n\n<i>Nothing changes until you tap Update now. I'll send you a backup file first.</i>";
  return {
    text,
    keyboard: {
      inline_keyboard: [
        [{ text: "\u2B06\uFE0F Update now", callback_data: "u|go" }],
        [{ text: "Later", callback_data: "u|later" }]
      ]
    }
  };
}
__name(updateAvailableScreen, "updateAvailableScreen");
async function effectiveUpdateMethod(env, settings) {
  const s = settings ?? await loadSettings(env);
  if (s.updateMethod) return s.updateMethod;
  if (await loadCfConnection(env)) return "cloudflare";
  if (await loadConnection(env)) return "github";
  return "notify";
}
__name(effectiveUpdateMethod, "effectiveUpdateMethod");
function methodLabel(m) {
  return m === "cloudflare" ? "one tap (Cloudflare key)" : m === "github" ? "one tap (GitHub)" : "tell me only";
}
__name(methodLabel, "methodLabel");
function methodScreen(current) {
  const mark = /* @__PURE__ */ __name((m) => m === current ? "\u2705 " : "", "mark");
  return {
    text: `<b>How should I install updates?</b>

<b>Cloudflare key</b> (recommended): the token from the setup page, or a new one pasted here once. Every update is one tap. No GitHub needed.

<b>GitHub</b> (developers): if your Worker is built from your own GitHub repository (Worker \u2192 Settings \u2192 Build). Needs a GitHub token for that one repository.

<b>Just tell me</b>: no keys at all. I only tell you when there's a new version and show you the manual steps.

Now: <b>${escapeHtml(methodLabel(current))}</b>`,
    keyboard: {
      inline_keyboard: [
        [{ text: mark("cloudflare") + "Cloudflare key (recommended)", callback_data: "u|m|cloudflare" }],
        [{ text: mark("github") + "GitHub (developers)", callback_data: "u|m|github" }],
        [{ text: mark("notify") + "Just tell me", callback_data: "u|m|notify" }]
      ]
    }
  };
}
__name(methodScreen, "methodScreen");
function cloudflareConnectScreen() {
  return {
    text: "<b>Create a Cloudflare key once so I can update myself</b>\n\n1. Tap <b>Create key on Cloudflare</b> (you may need to log in). The permissions (<b>Workers Scripts: Edit</b>, <b>Account Settings: Read</b>) and the name are already filled in.\n2. Scroll down, tap <b>Continue to summary</b>, then <b>Create Token</b>.\n3. Copy the token and paste it here. That's the only time: after this, every update is one tap.\n\nIf the page opens empty: <b>Create Token \u2192 Edit Cloudflare Workers</b> template also works.\n\nThe key can edit your Workers, nothing else. I delete your message right away and keep the key only in your own Cloudflare storage. Revoke it any time on that same Cloudflare page, or tap Disconnect in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create key on Cloudflare", url: cloudflareTokenUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    }
  };
}
__name(cloudflareConnectScreen, "cloudflareConnectScreen");
function manualStepsText(env) {
  return `<b>Updating by hand</b>

<b>No terminal (works for everyone):</b>
1. Open <a href="${manualWorkerUrl(env)}">update/worker.js</a> and tap <b>Copy raw file</b>.
2. Cloudflare dashboard \u2192 <b>Workers &amp; Pages</b> \u2192 your bot's Worker \u2192 <b>Edit code</b>.
3. Select everything in the editor, paste, and tap <b>Deploy</b>.
Your settings, keys and stored topics stay; they live outside the code.
<b>Terminal setup (developers):</b> <code>git pull &amp;&amp; npm run deploy</code> in your copy.`;
}
__name(manualStepsText, "manualStepsText");
function versionText(env) {
  const { repo, branch } = upstreamOf(env);
  return `${BOT_NAME} <b>${escapeHtml(VERSION)}</b>
Updates come from github.com/${escapeHtml(repo)} (${escapeHtml(branch)}).
Use /update to check for a newer version.`;
}
__name(versionText, "versionText");
function connectScreen() {
  return {
    text: "<b>Connect GitHub once so I can update myself</b>\n\nIf your Worker is built from your own GitHub repository (Worker \u2192 Settings \u2192 Build), Cloudflare redeploys me whenever that repository changes. To update, I write the new version into that copy. For that I need a GitHub token that can only touch that one repository.\n\n1. Tap <b>Create token</b> (name, permission and 1-year expiry are already filled in).\n2. Under <b>Repository access</b> choose <b>Only select repositories</b> and pick your Paperboy repository.\n3. Tap <b>Generate token</b>, copy it and paste it here.\n\nI delete your message right away and keep the token only in your own Cloudflare storage. You can disconnect any time in /settings.",
    keyboard: {
      inline_keyboard: [
        [{ text: "Create token on GitHub", url: tokenCreationUrl() }],
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    }
  };
}
__name(connectScreen, "connectScreen");
async function send(env, chatId, text, logger, keyboard) {
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, text, logger, keyboard);
}
__name(send, "send");
async function showUpdateCheck(env, chatId, logger, edit) {
  const info = await fetchLatestVersion(env);
  if (info?.aiModels) await adoptAiModels(env, info.aiModels).catch(() => void 0);
  let screen;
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
__name(showUpdateCheck, "showUpdateCheck");
async function notifyIfUpdateAvailable(env, chatId, logger) {
  const info = await fetchLatestVersion(env);
  if (info?.aiModels) await adoptAiModels(env, info.aiModels).catch(() => void 0);
  if (!chatId) return;
  if (!await shouldNotify(env, info)) return;
  const screen = updateAvailableScreen(info, await effectiveUpdateMethod(env));
  await send(env, chatId, screen.text, logger, screen.keyboard);
  await markNotified(env, info.version);
  logger.info(`update notice sent for ${info.version}`);
}
__name(notifyIfUpdateAvailable, "notifyIfUpdateAvailable");
async function checkPendingUpdate(env, logger, now = Date.now()) {
  const pending = await loadPending(env);
  const action = decidePending(pending, VERSION, now);
  if (action.kind === "none") return;
  if (action.kind === "confirm") {
    await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
    const cmds = await callTelegram(env.TELEGRAM_BOT_TOKEN, "setMyCommands", { commands: BOT_COMMANDS });
    if (!cmds?.ok) logger.warn("update: could not refresh the command menu");
    const undo = action.pending.method === "cloudflare" ? await loadUndo(env) : null;
    const canUndo = !!undo && undo.to === VERSION;
    await send(
      env,
      action.pending.chatId,
      `\u2705 ${BOT_NAME} is now running <b>${escapeHtml(VERSION)}</b>.` + (canUndo ? `

Something wrong? <b>Undo update</b> goes back to ${escapeHtml(undo.from)} (available for 7 days, also in /settings). Your settings and topics aren't affected.` : ""),
      logger,
      canUndo ? { inline_keyboard: [undoButton(undo)] } : void 0
    );
  } else if (action.kind === "hint" && action.pending.method === "cloudflare") {
    await setPendingUpdate(env, { ...action.pending, hinted: true });
    await send(
      env,
      action.pending.chatId,
      `I uploaded version ${escapeHtml(action.pending.target)}, but I'm still running ${escapeHtml(VERSION)}. Something may have redeployed the old code (for example a build from your GitHub copy). Tap /update to try again, or see the manual steps there.`,
      logger
    );
  } else if (action.kind === "hint") {
    await setPendingUpdate(env, { ...action.pending, hinted: true });
    await send(
      env,
      action.pending.chatId,
      `I'm still running ${escapeHtml(VERSION)}, although version ${escapeHtml(action.pending.target)} was written to your GitHub repository.

If your Worker is built from that repository, check Cloudflare \u2192 Workers &amp; Pages \u2192 your Worker \u2192 <b>Deployments</b> for a failed build.
If you set me up from a terminal, your Worker isn't linked to GitHub: run <code>git pull &amp;&amp; npm run deploy</code> in your copy, or link the repository under your Worker's Settings \u2192 Build.`,
      logger
    );
  } else {
    await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
  }
}
__name(checkPendingUpdate, "checkPendingUpdate");
async function backupBeforeUpdate(env, chatId, logger) {
  const info = await fetchLatestVersion(env);
  const sent = await sendBackup(env, chatId, logger, "update", info?.version);
  if (sent.ok) return true;
  await send(env, chatId, "\u26A0\uFE0F I couldn't send you a backup file, so I didn't update anything.", logger, {
    inline_keyboard: [
      [{ text: "Try again", callback_data: "u|go" }],
      [{ text: "Update without backup", callback_data: "u|gonb" }],
      [{ text: "Later", callback_data: "u|later" }]
    ]
  });
  return false;
}
__name(backupBeforeUpdate, "backupBeforeUpdate");
async function runUpdate(env, chatId, logger, skipBackup = false) {
  const method = await effectiveUpdateMethod(env);
  if (method === "cloudflare") return runCloudflareUpdate(env, chatId, logger, skipBackup);
  if (method === "notify") {
    await send(env, chatId, manualStepsText(env), logger, {
      inline_keyboard: [[{ text: "\u26A1 Set up one-tap updates", callback_data: "u|m" }]]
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
  if (!skipBackup && !await backupBeforeUpdate(env, chatId, logger)) return;
  await send(env, chatId, "\u23F3 Updating\u2026 this takes a few seconds.", logger);
  let result;
  try {
    result = await applyUpdate(env, conn);
  } catch (e) {
    logger.error(`update failed: ${redactSecrets(String(e))}`);
    result = { ok: false, code: "error", detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env, { target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    let text = `\u2705 <b>Updated to ${escapeHtml(result.version)}</b> in your GitHub repository (${result.changed} changed, ${result.added} new, ${result.deleted} removed).

Cloudflare is rebuilding your bot; it takes a minute or two. I'll tell you when the new version is running.`;
    if (result.wranglerChanges.length) {
      text += "\n\n<b>One manual step:</b>\n" + result.wranglerChanges.map((n) => "\u2022 " + escapeHtml(n)).join("\n");
    }
    await send(env, chatId, text, logger);
    logger.info(`update committed: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages = {
    bad_token: "GitHub says the token has expired or was revoked. Tap Update now again to connect a new one.",
    no_access: "The token can't write to your repository. Create a new one with <b>Contents: Read and write</b> for your Paperboy repository, then tap Update now again.",
    not_found: "I can't find your Paperboy repository any more (renamed or deleted?). Tap Update now again to reconnect.",
    rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again later.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
    conflict: "Your repository changed while I was updating it. Nothing was overwritten; just tap Update now again.",
    up_to_date: `\u2705 Your repository already has the latest version. If I still say ${escapeHtml(VERSION)}, Cloudflare is probably still rebuilding.`,
    error: "Something went wrong while updating. Nothing was changed."
  };
  if (result.code === "bad_token" || result.code === "not_found") {
    if (conn.source === "kv") await deleteConnection(env);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send(env, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`update not applied: ${result.code}`);
}
__name(runUpdate, "runUpdate");
async function runCloudflareUpdate(env, chatId, logger, skipBackup = false) {
  const conn = await loadCfConnection(env);
  if (!conn) {
    await updateSettings(env, { awaiting: "cloudflare_token" });
    const s = cloudflareConnectScreen();
    await send(env, chatId, s.text, logger, s.keyboard);
    return;
  }
  if (!skipBackup && !await backupBeforeUpdate(env, chatId, logger)) return;
  await send(env, chatId, "\u23F3 Updating\u2026 this takes a few seconds.", logger);
  let result;
  try {
    result = await applyCloudflareUpdate(env, conn);
  } catch (e) {
    logger.error(`cloudflare update failed: ${redactSecrets(String(e))}`);
    result = { ok: false, code: "error", detail: "unexpected error" };
  }
  if (result.ok) {
    await setPendingUpdate(env, { method: "cloudflare", target: result.version, from: VERSION, requestedAt: Date.now(), chatId });
    if (result.previousVersionId) {
      const undo = { versionId: result.previousVersionId, from: VERSION, to: result.version, at: Date.now() };
      await env.PAPER_KV.put(UNDO_KEY, JSON.stringify(undo), { expirationTtl: UNDO_TTL_SECONDS });
    }
    await send(
      env,
      chatId,
      `\u2705 <b>Version ${escapeHtml(result.version)} is installed.</b> It takes effect within a few seconds; I'll confirm on my next message.` + (result.restoredCrons ? "\n<i>I also put your schedule back.</i>" : ""),
      logger
    );
    logger.info(`cloudflare update uploaded: ${VERSION} -> ${result.version}`);
    return;
  }
  const messages = {
    bad_token: "Cloudflare didn't accept the key (expired or revoked?). Tap Update now again to paste a new one.",
    no_access: "The key isn't allowed to edit Workers. Create one with <b>Workers Scripts: Edit</b>, then tap Update now again.",
    not_found: "I can't find my Worker in your Cloudflare account any more (renamed?). Tap Update now again to reconnect.",
    not_this_bot: "The connected Worker doesn't look like this bot. Tap Update now again to reconnect.",
    rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
    hash_mismatch: "The downloaded update didn't pass its integrity check, so I changed nothing. Try again in a few minutes.",
    upstream: `I couldn't download the update from the ${BOT_NAME} repository. Try again later.`,
    up_to_date: `\u2705 You're already on the latest version (<b>${escapeHtml(VERSION)}</b>).`,
    error: "Something went wrong while updating. Nothing was changed."
  };
  if ((result.code === "bad_token" || result.code === "not_found" || result.code === "not_this_bot") && conn.source === "kv") {
    await deleteCfConnection(env);
  }
  const extra = result.code === "error" && result.detail ? ` (${escapeHtml(result.detail)})` : "";
  await send(env, chatId, (messages[result.code] || messages.error) + extra, logger);
  logger.warn(`cloudflare update not applied: ${result.code}`);
}
__name(runCloudflareUpdate, "runCloudflareUpdate");
async function handleCloudflareTokenMessage(env, message, logger) {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });
  if (!looksLikeCloudflareToken(token)) {
    await send(env, chatId, "That doesn't look like a Cloudflare API token. Paste it again, or tap Cancel.", logger, {
      inline_keyboard: [[{ text: "Cancel", callback_data: "u|cancel" }]]
    });
    return;
  }
  const found = await discoverCfTarget(token, await env.PAPER_KV.get(ORIGIN_KEY));
  if (!found.ok) {
    const why = {
      bad_token: "Cloudflare didn't accept that key. Copy it again (it's shown only once; create a new one if needed).",
      no_access: "That key can't see your Workers. Create one with <b>Workers Scripts: Edit</b> and paste it again.",
      rate_limited: "Cloudflare is rate limiting requests right now. Try again in a few minutes.",
      none_found: "That key can't see this bot's Worker. Make sure it covers the account the bot runs in, and paste it again.",
      not_found: "That key can't see this bot's Worker. Paste a key for the right account.",
      error: "I couldn't talk to Cloudflare just now. Try again in a few minutes."
    };
    await send(env, chatId, why[found.code] || why.error, logger);
    return;
  }
  if ("choose" in found) {
    await env.PAPER_KV.put(CF_CHOICES_KEY, JSON.stringify({ token, choices: found.choose }), { expirationTtl: 600 });
    await send(env, chatId, "Which Worker is this bot?", logger, {
      inline_keyboard: [
        ...found.choose.map((c, i) => [{ text: c.label, callback_data: `u|cfw|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    });
    return;
  }
  await finishCfConnect(env, chatId, token, found.accountId, found.scriptName, logger);
}
__name(handleCloudflareTokenMessage, "handleCloudflareTokenMessage");
async function finishCfConnect(env, chatId, token, accountId, scriptName, logger) {
  await saveCfConnection(env, { token, accountId, scriptName });
  await env.PAPER_KV.delete(CF_CHOICES_KEY);
  await updateSettings(env, { awaiting: void 0, updateMethod: "cloudflare" });
  await send(env, chatId, `\u{1F511} Connected to your Worker <b>${escapeHtml(scriptName)}</b>. Updates are now one tap.`, logger);
  logger.info("Cloudflare connected for updates");
  await offerUpdateIfAvailable(env, chatId, logger);
}
__name(finishCfConnect, "finishCfConnect");
async function offerUpdateIfAvailable(env, chatId, logger) {
  const info = await fetchLatestVersion(env);
  if (!info || !isNewer(info.version)) return;
  const screen = updateAvailableScreen(info, await effectiveUpdateMethod(env));
  await send(env, chatId, screen.text, logger, screen.keyboard);
  await markNotified(env, info.version);
}
__name(offerUpdateIfAvailable, "offerUpdateIfAvailable");
async function handleTokenMessage(env, message, logger) {
  const chatId = message.chat.id;
  const token = String(message.text || "").trim();
  await callTelegram(env.TELEGRAM_BOT_TOKEN, "deleteMessage", { chat_id: chatId, message_id: message.message_id });
  if (!looksLikeGitHubToken(token)) {
    await send(env, chatId, "That doesn't look like a GitHub token (they start with <code>github_pat_</code>). Paste it again, or tap Cancel.", logger);
    return;
  }
  const found = await discoverRepos(token);
  if (!found.ok) {
    const why = {
      bad_token: "GitHub didn't accept that token. Check you copied all of it, or create a new one.",
      rate_limited: "GitHub is rate limiting requests right now. Try again in an hour.",
      none_found: "That token can't see a Paperboy repository. When creating it, choose <b>Only select repositories</b> and pick the repository Cloudflare created for your bot.",
      error: "I couldn't talk to GitHub just now. Try again in a few minutes."
    };
    await send(env, chatId, why[found.code] || why.error, logger);
    return;
  }
  if (found.repos.length > 1) {
    await env.PAPER_KV.put(REPO_CHOICES_KEY, JSON.stringify({ token, repos: found.repos }), { expirationTtl: 600 });
    await send(env, chatId, "Which repository is this bot's code?", logger, {
      inline_keyboard: [
        ...found.repos.map((r, i) => [{ text: r, callback_data: `u|repo|${i}` }]),
        [{ text: "Cancel", callback_data: "u|cancel" }]
      ]
    });
    return;
  }
  await finishConnect(env, chatId, token, found.repos[0], logger);
}
__name(handleTokenMessage, "handleTokenMessage");
async function finishConnect(env, chatId, token, repo, logger) {
  const write = await checkWriteAccess(token, repo);
  if (write !== "ok") {
    const why = write === "bad_token" ? "GitHub didn't accept that token." : write === "rate_limited" ? "GitHub is rate limiting requests right now. Try again in an hour." : `The token can read <b>${escapeHtml(repo)}</b> but can't write to it. Create one with <b>Contents: Read and write</b> and paste it again.`;
    await send(env, chatId, why, logger);
    return;
  }
  await saveConnection(env, token, repo);
  await env.PAPER_KV.delete(REPO_CHOICES_KEY);
  await updateSettings(env, { awaiting: void 0, updateMethod: "github" });
  await send(env, chatId, `\u{1F517} Connected to <b>${escapeHtml(repo)}</b>. Updates are now one tap.`, logger);
  logger.info("GitHub connected for updates");
  await offerUpdateIfAvailable(env, chatId, logger);
}
__name(finishConnect, "finishConnect");
async function handleUpdateCallback(env, query, parts, settings, logger) {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  if (!chatId) {
    await answerCallbackQuery(env, query.id, "That message is too old.", logger);
    return new Response("OK");
  }
  if (action === "check") {
    await answerCallbackQuery(env, query.id, "Checking\u2026", logger);
    await showUpdateCheck(env, chatId, logger, messageId ? { messageId } : void 0);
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
        `<b>Go back to ${escapeHtml(undo.from)}?</b>
Only the program changes. Your settings, topics and papers stay as they are.`,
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
        !undo ? "Undo is no longer available (it lasts 7 days after an update)." : "Undo needs the Cloudflare key, which isn't connected any more. Instead: Cloudflare dashboard \u2192 your Worker \u2192 <b>Deployments</b> \u2192 pick the earlier version \u2192 <b>Rollback</b>.",
        logger
      );
    } else {
      await answerCallbackQuery(env, query.id, "Going back\u2026", logger);
      const r = await rollbackCloudflare(conn, undo.versionId, `Paperboy: undo update ${undo.to} -> ${undo.from}`);
      if (r.ok) {
        await env.PAPER_KV.delete(UNDO_KEY);
        await env.PAPER_KV.delete(UPDATE_PENDING_KEY);
        await send(env, chatId, `\u21A9\uFE0F <b>Going back to ${escapeHtml(undo.from)}.</b> It takes effect within a few seconds. Your settings and topics weren't touched. /update shows the newer version whenever you want to try again.`, logger);
        logger.info(`update undone: ${undo.to} -> ${undo.from}`);
      } else {
        const why = r.code === "secret_changed" ? "Cloudflare won't go back because a secret changed since that version." : r.code === "no_access" ? "The key isn't allowed to change deployments (it needs <b>Workers Scripts: Edit</b>)." : "Cloudflare didn't accept it.";
        await send(
          env,
          chatId,
          `I couldn't undo the update. ${why}
You can do it by hand: Cloudflare dashboard \u2192 your Worker \u2192 <b>Deployments</b> \u2192 pick the earlier version \u2192 <b>Rollback</b>.`,
          logger
        );
        logger.warn(`undo failed: ${r.code}`);
      }
    }
  } else if (action === "later") {
    await answerCallbackQuery(env, query.id, "OK \u2014 /update any time.", logger);
    if (messageId) await callTelegram(env.TELEGRAM_BOT_TOKEN, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  } else if (action === "m" && !parts[2]) {
    await answerCallbackQuery(env, query.id, "", logger);
    const s = methodScreen(await effectiveUpdateMethod(env, settings));
    await send(env, chatId, s.text, logger, s.keyboard);
  } else if (action === "m") {
    const m = parts[2];
    await answerCallbackQuery(env, query.id, "", logger);
    if (m === "cloudflare") {
      if (await loadCfConnection(env)) {
        await updateSettings(env, { updateMethod: "cloudflare", awaiting: void 0 });
        await send(env, chatId, "\u2705 Updates: one tap with your Cloudflare key.", logger);
      } else {
        await updateSettings(env, { awaiting: "cloudflare_token" });
        const s = cloudflareConnectScreen();
        await send(env, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "github") {
      if (await loadConnection(env)) {
        await updateSettings(env, { updateMethod: "github", awaiting: void 0 });
        await send(env, chatId, "\u2705 Updates: one tap through your GitHub copy.", logger);
      } else {
        await updateSettings(env, { awaiting: "github_token" });
        const s = connectScreen();
        await send(env, chatId, s.text, logger, s.keyboard);
      }
    } else if (m === "notify") {
      await updateSettings(env, { updateMethod: "notify", awaiting: void 0 });
      await send(env, chatId, "\u2705 Updates: I'll just tell you when there's a new version.\n\n" + manualStepsText(env), logger);
    } else {
      await send(env, chatId, "Unknown choice.", logger);
    }
  } else if (action === "manual") {
    await answerCallbackQuery(env, query.id, "", logger);
    await send(env, chatId, manualStepsText(env), logger);
  } else if (action === "cfw") {
    const raw = await env.PAPER_KV.get(CF_CHOICES_KEY);
    let choice = null;
    try {
      choice = raw ? JSON.parse(raw) : null;
    } catch {
      choice = null;
    }
    const pick = choice?.choices?.[Number(parts[2])];
    await answerCallbackQuery(env, query.id, pick ? "" : "Too late \u2014 paste the key again.", logger);
    if (pick && typeof choice.token === "string") await finishCfConnect(env, chatId, choice.token, pick.accountId, pick.scriptName, logger);
  } else if (action === "cfdisconnect") {
    const result = await forgetCfToken(env);
    await updateSettings(env, { updateMethod: "notify" });
    await answerCallbackQuery(env, query.id, "Disconnected", logger);
    await send(
      env,
      chatId,
      result.secret === "failed" ? "I stopped using the Cloudflare key, but couldn't delete it from the Worker. Remove <code>CF_API_TOKEN</code> in Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets." : "Cloudflare key forgotten; I'll just tell you about new versions. Also delete it on Cloudflare: My Profile \u2192 API Tokens \u2192 Paperboy \u2192 Delete.",
      logger
    );
  } else if (action === "cancel") {
    await env.PAPER_KV.delete(REPO_CHOICES_KEY);
    await env.PAPER_KV.delete(CF_CHOICES_KEY);
    if (settings.awaiting === "github_token" || settings.awaiting === "cloudflare_token") await updateSettings(env, { awaiting: void 0 });
    await answerCallbackQuery(env, query.id, "Cancelled", logger);
    if (messageId) await editMessage(env, chatId, messageId, "Cancelled. Use /update when you want to try again.", void 0, logger);
  } else if (action === "repo") {
    const raw = await env.PAPER_KV.get(REPO_CHOICES_KEY);
    const choice = raw ? JSON.parse(raw) : null;
    const repo = choice?.repos?.[Number(parts[2])];
    await answerCallbackQuery(env, query.id, repo ? "" : "Too late \u2014 paste the token again.", logger);
    if (repo && typeof choice.token === "string") await finishConnect(env, chatId, choice.token, repo, logger);
  } else if (action === "disconnect") {
    const conn = await loadConnection(env);
    await deleteConnection(env);
    if (settings.updateMethod === "github") await updateSettings(env, { updateMethod: "notify" });
    await answerCallbackQuery(env, query.id, "Disconnected", logger);
    const note = conn?.source === "env" ? "The token comes from the GITHUB_TOKEN secret; remove it in the Cloudflare dashboard to disconnect fully." : "GitHub disconnected. I deleted the token from storage; you can also delete it on GitHub (Settings \u2192 Developer settings \u2192 Personal access tokens).";
    await send(env, chatId, note, logger);
  } else {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  }
  return new Response("OK");
}
__name(handleUpdateCallback, "handleUpdateCallback");
async function updateMenuRows(env) {
  const method = await effectiveUpdateMethod(env);
  const rows = [
    [{ text: "\u2B06\uFE0F Check for updates", callback_data: "u|check" }],
    [{ text: `Updates: ${methodLabel(method)}`, callback_data: "u|m" }]
  ];
  const undo = await loadUndo(env);
  if (undo && undo.to === VERSION) rows.push(undoButton(undo));
  if (await loadCfConnection(env)) rows.push([{ text: "Disconnect Cloudflare key", callback_data: "u|cfdisconnect" }]);
  if (await loadConnection(env)) rows.push([{ text: "Disconnect GitHub", callback_data: "u|disconnect" }]);
  return rows;
}
__name(updateMenuRows, "updateMenuRows");

// src/handlers/telegram.ts
var warnedNoOperators = false;
function isAuthorizedUser(env, userId, logger, ownerId) {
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
__name(isAuthorizedUser, "isAuthorizedUser");
async function setBotCommands(token, logger) {
  const url = `${TELEGRAM_API_BASE}${token}/setMyCommands`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commands: BOT_COMMANDS })
    });
    const result = await response.json();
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
__name(setBotCommands, "setBotCommands");
function botCommandList() {
  return BOT_COMMANDS.map((c) => ({ command: c.command, description: c.description }));
}
__name(botCommandList, "botCommandList");
function paperKeyboard(tag, code, opts = {}) {
  const voteFlag = opts.voted === "up" ? "u" : opts.voted === "down" ? "d" : "";
  const cb = /* @__PURE__ */ __name((action, flags = voteFlag) => `f|${action}${flags}|${tag}|${code}`, "cb");
  const row1 = opts.voted ? [
    { text: opts.voted === "up" ? "\u{1F44D} logged" : "\u{1F44E} logged", callback_data: "noop" },
    opts.expanded ? { text: "\u2796", callback_data: cb("-") } : { text: "\u2795", callback_data: cb("+") }
  ] : [
    { text: "\u{1F44D}", callback_data: cb("1", opts.expanded ? "e" : "") },
    { text: "\u{1F44E}", callback_data: cb("0", opts.expanded ? "e" : "") },
    opts.expanded ? { text: "\u2796", callback_data: cb("-", "") } : { text: "\u2795", callback_data: cb("+", "") }
  ];
  if (!opts.expanded) return { inline_keyboard: [row1] };
  return {
    inline_keyboard: [
      row1,
      [
        { text: opts.saved ? "\u2B50 Saved" : "\u2606 Bookmark", callback_data: cb("s") },
        { text: "\u{1F4F0} Read now", callback_data: cb("r") }
      ]
    ]
  };
}
__name(paperKeyboard, "paperKeyboard");
async function getDeliveryTarget(env) {
  return resolveDeliveryTarget(await loadSettings(env), env);
}
__name(getDeliveryTarget, "getDeliveryTarget");
async function sendPaperToChats(env, paper, logger, target, opts = {}) {
  const destination = target === void 0 ? await getDeliveryTarget(env) : target;
  if (!destination) {
    logger.warn("No delivery target: the bot has no owner yet (open /setup) and no channel is configured");
    return { sent: 0, failed: 1 };
  }
  const chatId = destination.chatId;
  const message = formatPaperMessage(paper);
  let sent = 0;
  let failed = 0;
  const tag = opts.feedbackTag || dayTag();
  const code = shortCode(paper.id);
  const keyboard = paperKeyboard(tag, code);
  try {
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
__name(sendPaperToChats, "sendPaperToChats");
async function refreshPaperKeyboard(env, query, tag, code, opts, logger) {
  if (!query.message?.message_id) return;
  await editReplyMarkup(env, query.message.chat.id, query.message.message_id, paperKeyboard(tag, code, opts), logger);
}
__name(refreshPaperKeyboard, "refreshPaperKeyboard");
async function sendChunked(env, chatId, text, logger) {
  const LIMIT = 3800;
  const parts = [];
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
__name(sendChunked, "sendChunked");
async function downloadTelegramFile(env, fileId, logger) {
  try {
    const infoResponse = await fetch(
      `${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const info = await infoResponse.json();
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
__name(downloadTelegramFile, "downloadTelegramFile");
async function sendDocument(env, chatId, filename, content, caption, logger) {
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", caption);
    form.append("document", new Blob([content], { type: "text/plain" }), filename);
    const response = await fetch(`${TELEGRAM_API_BASE}${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: "POST",
      body: form
    });
    const result = await response.json();
    if (!result.ok) logger.error(`sendDocument failed: ${result.description}`);
  } catch (e) {
    logger.error(`sendDocument error: ${e}`);
  }
}
__name(sendDocument, "sendDocument");
async function renderReviewCard(env, query, index, logger) {
  const list = await getReviewList(env);
  const total = list.entries.length;
  if (total === 0) {
    await answerCallbackQuery(env, query.id, "The review queue is empty.", logger);
    return new Response("OK");
  }
  const clamped = Math.max(0, Math.min(index, total - 1));
  const entry = list.entries[clamped];
  const card = buildReviewCard(entry, clamped, total, "");
  const body = formatPaperMessage(entry);
  await editMessage(env, query.message.chat.id, query.message.message_id, card.header + "\n\n" + body, card.keyboard, logger);
  await answerCallbackQuery(env, query.id, `${clamped + 1}/${total}`, logger);
  return new Response("OK");
}
__name(renderReviewCard, "renderReviewCard");
async function voteReviewCard(env, query, approve, index, logger) {
  const list = await getReviewList(env);
  const total = list.entries.length;
  const entry = list.entries[index];
  if (!entry) {
    await answerCallbackQuery(env, query.id, "That card is no longer available.", logger);
    return new Response("OK");
  }
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  if (!approve) {
    logger.info(`review \u{1F44E} ${entry.score} | ${entry.title.slice(0, 70)}`);
    try {
      await recordVoteLearning(env, "down", entry.title, entry.abstract);
    } catch {
    }
    const keyboard2 = index < total - 1 ? { inline_keyboard: [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] } : void 0;
    await editMessage(
      env,
      chatId,
      messageId,
      `\u{1F44E} <b>Kept out</b>
<i>${escapeHtml(entry.title)}</i>

Nothing in the taxonomy was changed \u2014 rejection never removes a term.`,
      keyboard2,
      logger
    );
    await answerCallbackQuery(env, query.id, "Recorded", logger);
    return new Response("OK");
  }
  try {
    await recordVoteLearning(env, "up", entry.title, entry.abstract);
  } catch {
  }
  if (String(entry.reason || "").startsWith("AI rescue")) {
    try {
      await recordAiRescueAccepted(env);
    } catch {
    }
  }
  const published = await sendPaperToChats(env, entry, logger);
  if (published.sent > 0) {
    await batchMarkPaperSent(env, sentMarkIds(entry));
    await saveFeedbackMap(env, dayTag(), [feedbackRecordForPaper(entry)]);
  }
  const taxonomy = await loadTaxonomy(env);
  const candidates = extractCandidateTerms(entry, taxonomy, 1);
  let editLine = "\n\n<i>No new phrase found to add \u2014 the existing terms already cover this wording.</i>";
  let undoTag = null;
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
      editLine = `

\u{1F9E0} Taxonomy: added <b>${escapeHtml(candidate.term)}</b> to <b>${escapeHtml(candidate.section)}</b>`;
      logger.info(`review \u{1F44D} taught taxonomy: ${candidate.section} += ${candidate.term}`);
    }
  }
  const keyboard = {
    inline_keyboard: [
      ...undoTag ? [[{ text: "\u21A9 Undo the taxonomy edit", callback_data: `ru|${undoTag}` }]] : [],
      ...index < total - 1 ? [[{ text: "\u25B6 Next card", callback_data: `rc|${index + 1}` }]] : []
    ]
  };
  await editMessage(
    env,
    chatId,
    messageId,
    `\u{1F44D} <b>${published.sent > 0 ? "Published" : "Could not publish"}</b>
<i>${escapeHtml(entry.title)}</i>${editLine}`,
    keyboard.inline_keyboard.length > 0 ? keyboard : void 0,
    logger
  );
  logger.info(`review \u{1F44D} sent ${entry.id} (${published.sent} target)`);
  await answerCallbackQuery(env, query.id, published.sent > 0 ? "Published" : "Send failed", logger);
  return new Response("OK");
}
__name(voteReviewCard, "voteReviewCard");
async function undoEdit(env, query, tag, logger) {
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
    `\u21A9 <b>Undone</b>
Removed <b>${escapeHtml(record.term)}</b> from <b>${escapeHtml(record.section)}</b>.`,
    void 0,
    logger
  );
  await answerCallbackQuery(env, query.id, "Undone", logger);
  return new Response("OK");
}
__name(undoEdit, "undoEdit");
async function botUsername(env) {
  try {
    const cached = await env.PAPER_KV.get("bot:username");
    if (cached) return cached;
  } catch {
  }
  const me = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getMe");
  const username = me?.ok ? me.result?.username : void 0;
  if (username) {
    try {
      await env.PAPER_KV.put("bot:username", username);
    } catch {
    }
  }
  return username;
}
__name(botUsername, "botUsername");
async function setupUrl(env) {
  const origin = await env.PAPER_KV.get(ORIGIN_KEY);
  return origin ? `${origin}/setup` : "the /setup page of your Worker";
}
__name(setupUrl, "setupUrl");
async function applyPreset(env, presetId) {
  await env.PAPER_KV.put(TAXONOMY_KEY, PRESETS[presetId].text);
  return updateSettings(env, { field: presetId });
}
__name(applyPreset, "applyPreset");
var TEMPLATE_CAPTION = "Your topics file. Write your keywords under [include.keywords], one per line (instructions at the top), save it, and send the .txt back to me.";
async function sendTopicsFile(env, chatId, text, caption, logger) {
  await sendDocument(env, chatId, "topics.txt", exportTaxonomyText(parseTaxonomy(text)), caption, logger);
}
__name(sendTopicsFile, "sendTopicsFile");
async function sendNextOnboardingScreen(env, chatId, settings, logger, edit) {
  const step = nextOnboardingStep(settings);
  let screen;
  if (step === "updates") {
    const connected = !!await loadCfConnection(env);
    screen = updatesStepScreen(connected);
    const awaiting = connected ? void 0 : "cloudflare_token";
    if (settings.awaiting !== awaiting) settings = await updateSettings(env, { awaiting });
  } else if (step === "topics") {
    if (settings.awaiting) settings = await updateSettings(env, { awaiting: void 0 });
    await sendTopicsFile(env, chatId, BLANK_TAXONOMY, TEMPLATE_CAPTION, logger);
    screen = topicsScreen(true);
    edit = void 0;
  } else if (step === "delivery") screen = deliveryScreen(true, settings.channelTitle);
  else if (step === "period") screen = periodScreen(true);
  else if (step === "weekday") screen = weekdayScreen(true);
  else if (step === "offset") {
    screen = offsetScreen(true);
    if (settings.awaiting !== "offset") settings = await updateSettings(env, { awaiting: "offset" });
  } else if (step === "hour") screen = hourScreen(settings.utcOffsetMinutes ?? 0, settings, true);
  else if (step === "max") screen = maxPapersScreen(true);
  else {
    settings = await updateSettings(env, { onboarded: true, awaiting: void 0 });
    const taxonomy = await loadTaxonomy(env);
    const keywords = anchorTermCount(taxonomy);
    screen = doneScreen(settings, resolveDeliveryTarget(settings, env), {
      updates: methodLabel(await effectiveUpdateMethod(env, settings)),
      keywords,
      blank: keywords === 0
    });
  }
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}
__name(sendNextOnboardingScreen, "sendNextOnboardingScreen");
async function showSettingsMenu(env, chatId, settings, logger, note = "", edit) {
  const screen = settingsMenu(settings, resolveDeliveryTarget(settings, env), note);
  const owner = operatorIds(env, settings.ownerId)[0];
  if (owner !== void 0) {
    screen.text += envOwnerId(env) ? `
<b>Owner:</b> <code>${owner}</code> (locked by OWNER_ID \u2713)` : `
<b>Owner:</b> <code>${owner}</code>
<i>Optional: set OWNER_ID = ${owner} (Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets) to keep the bot locked to you even if storage is reset.</i>`;
  }
  screen.keyboard.inline_keyboard.push(...await updateMenuRows(env));
  if (edit) await editMessage(env, chatId, edit.messageId, screen.text, screen.keyboard, logger);
  else await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}
__name(showSettingsMenu, "showSettingsMenu");
async function afterSettingChange(env, chatId, messageId, settings, note, logger) {
  if (settings.onboarded === false) {
    await sendNextOnboardingScreen(env, chatId, settings, logger, { messageId });
  } else {
    await showSettingsMenu(env, chatId, settings, logger, note, { messageId });
  }
}
__name(afterSettingChange, "afterSettingChange");
async function handleSettingsCallback(env, query, parts, settings, logger, startScan) {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const action = parts[1];
  const value = parts[2] || "";
  if (!chatId || !messageId) {
    await answerCallbackQuery(env, query.id, "That message is too old.", logger);
    return new Response("OK");
  }
  if (action === "m") {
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
      if (settings.awaiting) settings = await updateSettings(env, { awaiting: void 0 });
      const s = allowedUsersScreen(settings);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
    } else {
      if (settings.awaiting) settings = await updateSettings(env, { awaiting: void 0 });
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
    if (action === "p" && settings.onboarded !== false) {
      const taxonomy = await loadTaxonomy(env);
      const terms = Object.values(taxonomy.sections).reduce((n, s2) => n + s2.terms.length, 0);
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
    const note = value === "chat" ? "\u2705 Papers will be sent to this chat." : next.channelId ? `\u2705 Papers will be posted to <b>${escapeHtml(next.channelTitle || "your channel")}</b>.` : "\u2705 Channel mode on \u2014 add me to your channel as an admin (see above).";
    await afterSettingChange(env, chatId, messageId, next, note, logger);
    return new Response("OK");
  }
  if (action === "o") {
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || parseUtcOffset(formatUtcOffset(minutes)) !== minutes) {
      await answerCallbackQuery(env, query.id, "Invalid offset.", logger);
      return new Response("OK");
    }
    const next = await updateSettings(env, { utcOffsetMinutes: minutes, awaiting: void 0 });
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
    const next = await updateSettings(env, { hour, awaiting: void 0 });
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
    const patch = { awaiting: void 0 };
    for (const f of fields) patch[f] = void 0;
    const next = await updateSettings(env, patch);
    await answerCallbackQuery(env, query.id, "", logger);
    await sendNextOnboardingScreen(env, chatId, next, logger, { messageId });
    return new Response("OK");
  }
  if (action === "tskip") {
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
    let note = "OK \u2014 I'll just tell you about new versions.";
    const patch = { updatesAsked: true, awaiting: void 0 };
    if (value === "keep") {
      patch.updateMethod = "cloudflare";
      note = "\u2705 One-tap updates stay on.";
    } else if (value === "drop") {
      patch.updateMethod = "notify";
      const result = await forgetCfToken(env);
      note = result.secret === "failed" ? "I stopped using the Cloudflare token, but couldn't delete it from the Worker. Remove <code>CF_API_TOKEN</code> in Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets." : "\u2705 Done: I forgot the Cloudflare token and will only tell you about new versions. To remove it on Cloudflare too: My Profile \u2192 API Tokens \u2192 Paperboy \u2192 Delete.";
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
    if (value === "add") {
      const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
      if (ids.length >= MAX_ALLOWED_USERS) {
        await answerCallbackQuery(env, query.id, `Already at the maximum of ${MAX_ALLOWED_USERS}.`, logger);
        return new Response("OK");
      }
      await updateSettings(env, { awaiting: "allowed_user" });
      await answerCallbackQuery(env, query.id, "", logger);
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F465} <b>Add an allowed user</b>\nSend me their numeric Telegram user ID (just the number).\n\n<i>They can get it by messaging @userinfobot \u2014 it replies with their ID. After you add them, they should open this bot and press Start once, so reading copies can reach them.</i>",
        logger,
        { inline_keyboard: [[{ text: "Cancel", callback_data: "s|m|users" }]] }
      );
      return new Response("OK");
    }
    if (value === "rm") {
      const id = Number(parts[3]);
      const ids = sanitizeAllowedUserIds(settings.allowedUserIds).filter((x) => x !== id);
      const next = await updateSettings(env, { allowedUserIds: ids, awaiting: void 0 });
      await answerCallbackQuery(env, query.id, `Removed ${id}`, logger);
      const s = allowedUsersScreen(next, `\u2705 Removed <code>${id}</code>. They get no reply from now on.`);
      await editMessage(env, chatId, messageId, s.text, s.keyboard, logger);
      return new Response("OK");
    }
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }
  if (action === "scan") {
    await answerCallbackQuery(env, query.id, "Scanning\u2026", logger);
    await runScan(env, chatId, query.from.id, query.from?.username || "unknown", logger, startScan);
    return new Response("OK");
  }
  await answerCallbackQuery(env, query.id, "Unknown action.", logger);
  return new Response("OK");
}
__name(handleSettingsCallback, "handleSettingsCallback");
async function handleOffsetText(env, chatId, text, settings, logger) {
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
  const next = await updateSettings(env, { utcOffsetMinutes: minutes, awaiting: void 0 });
  void settings;
  const s = hourScreen(minutes, next, next.onboarded === false);
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, s.text, logger, s.keyboard);
}
__name(handleOffsetText, "handleOffsetText");
async function handleAllowedUserText(env, chatId, text, settings, logger) {
  const cancel = { inline_keyboard: [[{ text: "Cancel", callback_data: "s|m|users" }]] };
  const id = parseTelegramUserId(text);
  if (id === null) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "That doesn't look like a Telegram user ID. Send just the number (they can get it from @userinfobot), or tap Cancel.",
      logger,
      cancel
    );
    return;
  }
  if (isOwner(env, settings, id)) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "That's an owner ID \u2014 owners already have full control, no need to add it.",
      logger,
      cancel
    );
    return;
  }
  const ids = sanitizeAllowedUserIds(settings.allowedUserIds);
  if (ids.includes(id)) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `<code>${id}</code> is already an allowed user.`,
      logger,
      cancel
    );
    return;
  }
  if (ids.length >= MAX_ALLOWED_USERS) {
    const next2 = await updateSettings(env, { awaiting: void 0 });
    const screen2 = allowedUsersScreen(
      next2,
      `\u26A0\uFE0F Already at the maximum of ${MAX_ALLOWED_USERS} allowed users \u2014 remove someone first.`
    );
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen2.text, logger, screen2.keyboard);
    return;
  }
  const next = await updateSettings(env, { allowedUserIds: [...ids, id], awaiting: void 0 });
  logger.info(`allowed user added: ${id} (${ids.length + 1}/${MAX_ALLOWED_USERS})`);
  const screen = allowedUsersScreen(
    next,
    `\u2705 Added <code>${id}</code>. They can now use the paper buttons and /saved, /recent, /stats. Ask them to open this bot and press Start once, so reading copies can reach them.`
  );
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, screen.text, logger, screen.keyboard);
}
__name(handleAllowedUserText, "handleAllowedUserText");
async function handleStart(env, message, settings, logger) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const payload = String(message.text || "").trim().split(/\s+/)[1] || "";
  const authorized = isAuthorizedUser(env, userId, logger, settings.ownerId);
  const owned = hasOwner(env, settings);
  const role = roleOf(env, settings, userId);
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
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>
You are now the owner of this bot; it answers nobody else unless you add them later in /settings \u2192 \u{1F465} Allowed users. Five quick steps and you're done.

Your Telegram ID: <code>${userId}</code>
<i>Optional: to lock the bot to you even if its storage is ever reset, add <code>OWNER_ID</code> = this number in Cloudflare \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets (type Secret).</i>`,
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
      `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>
The owner added you, so you can use the buttons under papers (\u{1F44D} \u{1F44E} \u2795 \u2B50 bookmark, \u{1F4F0} read now) and these commands: /saved (your own list), /recent, /stats, /version, /help.`,
      logger
    );
    return new Response("OK");
  }
  if (authorized) {
    if (settings.onboarded === void 0 && !settings.field && envOwnerId(env) === userId) {
      const next = await updateSettings(env, { onboarded: false });
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        `\u{1F44B} <b>Welcome to ${BOT_NAME}!</b>
This bot is locked to your Telegram ID, so it answers nobody else unless you add them later in /settings \u2192 \u{1F465} Allowed users. Five quick steps and you're done.`,
        logger
      );
      await sendNextOnboardingScreen(env, chatId, next, logger);
      return new Response("OK");
    }
    if (settings.onboarded === false) await sendNextOnboardingScreen(env, chatId, settings, logger);
    else await showSettingsMenu(env, chatId, settings, logger, `\u{1F44B} ${BOT_NAME} is running. /help lists every command.`);
    return new Response("OK");
  }
  await sendTelegramMessage(
    env.TELEGRAM_BOT_TOKEN,
    chatId,
    `This bot is not set up yet. Its owner should open ${escapeHtml(await setupUrl(env))} and tap \u201COpen in Telegram\u201D.`,
    logger
  );
  return new Response("OK");
}
__name(handleStart, "handleStart");
async function handleMyChatMember(env, update, logger) {
  const settings = await loadSettings(env);
  const event = decideChannelEvent(update, settings, env);
  const ownerChat = operatorIds(env, settings.ownerId)[0];
  logger.info(`my_chat_member: ${event.action}${event.action === "ignore" ? " (" + event.reason + ")" : ""}`);
  if (event.action === "ignore" || ownerChat === void 0) return new Response("OK");
  if (event.action === "removed") {
    const next2 = await updateSettings(env, { channelId: void 0, channelTitle: void 0 });
    const fallback = next2.delivery === "channel" ? " Papers will come to this chat until you add me to a channel again." : "";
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
          { text: "Keep this chat", callback_data: "s|m|menu" }
        ]]
      }
    );
  }
  return new Response("OK");
}
__name(handleMyChatMember, "handleMyChatMember");
async function handleTaxonomyCommand(env, chatId, text, settings, logger) {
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
    const names = orderedSectionNames(taxonomy).filter((n) => !wanted || n === wanted || n.endsWith("." + wanted));
    if (names.length === 0) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `No section matches \u201C${escapeHtml(args)}\u201D. Try /topics without a name.`, logger);
      return true;
    }
    let msg = "\u{1F4DA} <b>Topics</b>\n";
    for (const name of names) {
      const terms = taxonomy.sections[name].terms;
      msg += `
<b>[${escapeHtml(name)}]</b> (${terms.length})
`;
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
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, `Usage: ${command} &lt;section&gt; &lt;term&gt;
Example: ${command} keywords graph neural network

Or use /export, edit the file and send it back.`, logger);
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
    for (const s of sectionCounts(taxonomy)) msg += `\u2022 ${escapeHtml(s.name)} (${s.role}): ${s.count}
`;
    msg += `
<b>Field:</b> ${escapeHtml(settings.field || "rf (default)")}`;
    msg += `
<b>Search:</b> ${escapeHtml(describeCoverage(buildFetchPlan(taxonomy, settings.field, await loadQueryState(env))))}`;
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, msg, logger);
    return true;
  }
  if (command === "/reset") {
    const presetId = settings.field && settings.field !== "custom" ? settings.field : "rf";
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
__name(handleTaxonomyCommand, "handleTaxonomyCommand");
function formatSavedList(bookmarks) {
  if (bookmarks.length === 0) {
    return "\u2B50 <b>Saved papers</b>\n\nNothing saved yet \u2014 tap \u2795 under a delivered paper, then \u2606 Bookmark.";
  }
  const shown = bookmarks.slice(0, 30);
  const lines = [`\u2B50 <b>Saved papers (${bookmarks.length})</b>`, ""];
  shown.forEach((b, i) => {
    const title = b.url ? `<a href="${escapeHtml(b.url)}">${escapeHtml(b.title)}</a>` : escapeHtml(b.title);
    lines.push(`${i + 1}. ${title}`);
    const meta = [b.venue, (b.publishedAt || "").slice(0, 10), `saved ${b.savedAt.slice(0, 10)}`].filter(Boolean).join(" \xB7 ");
    lines.push(`<i>${escapeHtml(meta)}</i>`);
  });
  if (bookmarks.length > shown.length) {
    lines.push("", `<i>\u2026and ${bookmarks.length - shown.length} more. Tap \u2B50 on a paper post to remove it.</i>`);
  }
  return lines.join("\n");
}
__name(formatSavedList, "formatSavedList");
function savedKeyboard(bookmarks) {
  return bookmarks.length ? { inline_keyboard: [[
    { text: "\u{1F4DA} BibTeX (.bib)", callback_data: "sv|bib" },
    { text: "\u{1F5D1} Clear all", callback_data: "sv|clear" }
  ]] } : void 0;
}
__name(savedKeyboard, "savedKeyboard");
async function sendBibtex(env, chatId, userId, migrateLegacy, logger) {
  const bookmarks = await getBookmarks(env, userId, { migrateLegacy });
  if (bookmarks.length === 0) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "\u2B50 Nothing saved yet \u2014 tap \u2795 under a paper, then \u2606 Bookmark, and /bib will export them.",
      logger
    );
    return;
  }
  const sent = await sendTelegramDocument(
    env.TELEGRAM_BOT_TOKEN,
    chatId,
    "paperboy-saved.bib",
    bookmarksToBibtex(bookmarks),
    `\u{1F4DA} ${bookmarks.length} saved paper${bookmarks.length === 1 ? "" : "s"} as BibTeX \u2014 import into Zotero, Mendeley or LaTeX.`,
    "application/x-bibtex"
  );
  if (!sent.ok) {
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      "Couldn't send the .bib file just now \u2014 try /bib again in a moment.",
      logger
    );
  }
}
__name(sendBibtex, "sendBibtex");
async function handleSavedCallback(env, query, parts, logger, migrateLegacy = false) {
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const userId = query.from?.id;
  const opts = { migrateLegacy };
  if (parts[1] === "bib" && chatId) {
    await answerCallbackQuery(env, query.id, "\u{1F4DA} Sending your .bib file\u2026", logger);
    await sendBibtex(env, chatId, userId, migrateLegacy, logger);
    return new Response("OK");
  }
  if (parts[1] === "clear" && chatId && messageId) {
    const count = (await getBookmarks(env, userId, opts)).length;
    await editMessage(
      env,
      chatId,
      messageId,
      `\u{1F5D1} Remove all <b>${count}</b> saved paper${count === 1 ? "" : "s"}? This cannot be undone.`,
      { inline_keyboard: [[
        { text: "Yes, clear all", callback_data: "sv|clear2" },
        { text: "Keep them", callback_data: "sv|cancel" }
      ]] },
      logger
    );
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (parts[1] === "clear2") {
    const removed = await clearBookmarks(env, userId, opts);
    if (chatId && messageId) {
      await editMessage(env, chatId, messageId, formatSavedList([]), void 0, logger);
    }
    await answerCallbackQuery(env, query.id, `Cleared ${removed} saved paper${removed === 1 ? "" : "s"}`, logger);
    return new Response("OK");
  }
  if (chatId && messageId) {
    const bookmarks = await getBookmarks(env, userId, opts);
    await editMessage(env, chatId, messageId, formatSavedList(bookmarks), savedKeyboard(bookmarks), logger);
  }
  await answerCallbackQuery(env, query.id, "", logger);
  return new Response("OK");
}
__name(handleSavedCallback, "handleSavedCallback");
function readTarget(query) {
  const chat = query.message?.chat;
  const fromChannel = chat?.type === "channel" || chat?.type === "supergroup" || chat?.type === "group";
  return { chatId: fromChannel || !chat?.id ? query.from.id : chat.id, fromChannel };
}
__name(readTarget, "readTarget");
async function sendRichPart(env, chatId, markdown, silent, logger, label) {
  const validated = validateRichMarkdown(markdown);
  let r = await sendTelegramRichMessage(
    env.TELEGRAM_BOT_TOKEN,
    chatId,
    validated,
    logger,
    { silent }
  );
  if (!r.ok) {
    logger.warn(`read-now ${label} rich rejected: ${r.description} \u2014 retrying simplified`);
    r = await sendTelegramRichMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      simplifyRichMarkdown(validated),
      logger,
      { silent }
    );
  }
  if (r.ok) return true;
  logger.warn(`read-now ${label} rich rejected again: ${r.description} \u2014 classic text`);
  let sent = false;
  for (const chunk2 of richToClassicChunks(validated)) {
    const classic = await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      chunk2,
      logger,
      void 0,
      { silent }
    );
    if (classic.ok) sent = true;
  }
  return sent;
}
__name(sendRichPart, "sendRichPart");
async function sendReadNow(env, query, record, logger) {
  const { chatId: targetChatId } = readTarget(query);
  const { parts } = await buildReadNow(env, record, logger);
  let delivered = false;
  for (let i = 0; i < parts.length; i++) {
    const ok = await sendRichPart(
      env,
      targetChatId,
      parts[i].markdown,
      i > 0,
      logger,
      `part ${i + 1}/${parts.length}`
    );
    if (ok) delivered = true;
  }
  if (delivered) return true;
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
    arxivId: record.arxivId
  }), logger);
  return !!fallback.ok;
}
__name(sendReadNow, "sendReadNow");
async function handleCallbackQuery(env, query, logger, startScan) {
  const userId = query.from?.id;
  const data = String(query.data || "");
  const settings = await loadSettings(env);
  const role = roleOf(env, settings, userId);
  if (!role) {
    logger.debug(`ignored callback from user ${userId}`);
    return new Response("OK");
  }
  logger.info(`callback_query from ${userId} (${role}): ${data}`);
  const parts = data.split("|");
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
    await answerCallbackQuery(
      env,
      query.id,
      "This reading copy is from an older version \u2014 tap \u{1F4F0} on the paper again",
      logger
    );
    return new Response("OK");
  }
  if (parts[0] !== "f" || parts.length < 4) {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }
  const action = parts[1][0];
  const flags = parts[1].slice(1);
  const voted = flags.includes("u") ? "up" : flags.includes("d") ? "down" : void 0;
  const tag = parts[2];
  const code = parts[3];
  if (action === "-") {
    await refreshPaperKeyboard(env, query, tag, code, { voted }, logger);
    await answerCallbackQuery(env, query.id, "", logger);
    return new Response("OK");
  }
  if (!"10+sr".includes(action)) {
    await answerCallbackQuery(env, query.id, "Unknown action.", logger);
    return new Response("OK");
  }
  const record = await getFeedbackRecord(env, tag, code);
  if (!record) {
    await answerCallbackQuery(env, query.id, "Too old \u2014 this paper is no longer stored.", logger);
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
    await answerCallbackQuery(
      env,
      query.id,
      result.saved ? "\u2B50 Saved \u2014 /saved lists them" : result.full ? "Bookmark list is full \u2014 /saved to clear some" : "Removed from saved",
      logger
    );
    return new Response("OK");
  }
  if (action === "r") {
    const { fromChannel } = readTarget(query);
    if (fromChannel) {
      const probe = await callTelegram(
        env.TELEGRAM_BOT_TOKEN,
        "sendChatAction",
        { chat_id: query.from.id, action: "typing" }
      );
      if (!probe?.ok) {
        await answerCallbackQuery(
          env,
          query.id,
          "Open the bot chat and press Start first, then tap \u{1F4F0} again",
          logger
        );
        return new Response("OK");
      }
    }
    await answerCallbackQuery(
      env,
      query.id,
      fromChannel ? "\u{1F4F0} Fetching the full paper to your bot chat\u2026" : "\u{1F4F0} Fetching the full paper\u2026",
      logger
    );
    await sendReadNow(env, query, record, logger);
    return new Response("OK");
  }
  const vote = action === "1" ? "up" : "down";
  await recordFeedback(env, tag, code, vote, record, userId, { learn: role === "owner" });
  await answerCallbackQuery(env, query.id, vote === "up" ? "Logged \u{1F44D}" : "Logged \u{1F44E}", logger);
  const expanded = flags.includes("e");
  await refreshPaperKeyboard(env, query, tag, code, {
    expanded,
    saved: expanded ? await isBookmarked(env, record.id, userId, { migrateLegacy }) : void 0,
    voted: vote
  }, logger);
  logger.info(`feedback ${vote} | ${record.decision} ${record.score} | ${record.title.slice(0, 70)}`);
  return new Response("OK");
}
__name(handleCallbackQuery, "handleCallbackQuery");
async function runScan(env, chatId, userId, username, logger, startScan) {
  const taxonomy = await loadTaxonomy(env);
  if (anchorTermCount(taxonomy) === 0) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, NO_TOPICS_MESSAGE, logger);
    return;
  }
  logger.info(`/scan triggered by @${username} (${userId})`);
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
  let status;
  try {
    status = await startScan(chatId);
  } catch (e) {
    logger.error(`/scan could not start: ${e}`);
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `\u274C <b>The scan couldn't start.</b>
${escapeHtml(String(e)).slice(0, 300)}`,
      logger
    );
    return;
  }
  const text = status === "running" ? "\u23F3 A scan is already running. I'll message you when it's done." : status === "no_topics" ? NO_TOPICS_MESSAGE : status === "no_target" ? "\u26A0\uFE0F No delivery chat is set yet. Open /settings and choose where papers go." : "\u{1F50D} <b>Searching for new papers\u2026</b>\nThis takes a few minutes. I'll message you when it's done.";
  await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, text, logger);
  logger.info(`/scan: ${status}`);
}
__name(runScan, "runScan");
async function handleUpdateInner(env, update, logger, startScan) {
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
  const isPrivateChat = message.chat.type === "private";
  const settings = await loadSettings(env);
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
    `Received ${message.document ? "document" : "message"} from ${userId}: ${isOwnerRole && (settings.awaiting === "cloudflare_token" || settings.awaiting === "github_token") ? "[token]" : redactSecrets(text || message.document?.file_name || "")}`
  );
  if (isOwnerRole && text && !text.startsWith("/") && settings.awaiting === "cloudflare_token") {
    await handleCloudflareTokenMessage(env, message, logger);
    if (settings.onboarded === false && await loadCfConnection(env)) {
      const next = await updateSettings(env, { updatesAsked: true, awaiting: void 0 });
      await sendNextOnboardingScreen(env, chatId, next, logger);
    }
    return new Response("OK");
  }
  if (isOwnerRole && text && !text.startsWith("/") && (settings.awaiting === "github_token" || looksLikeGitHubToken(text))) {
    await handleTokenMessage(env, message, logger);
    return new Response("OK");
  }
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
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        isOwnerRole ? "No run statistics yet \u2014 they start with the next finished scan (/scan to run one now)." : "No run statistics yet \u2014 they start with the next finished scan.",
        logger
      );
      return new Response("OK");
    }
    const sum = summarizeRuns(runs);
    const sourceLine = sum.sources.map(([name, n]) => `${escapeHtml(name)} ${n}`).join(" \xB7 ");
    const learn = await loadLearnState(env);
    const learnLine = learn.up + learn.down > 0 ? `
\u{1F9E0} Learning from ${learn.up}\u{1F44D}/${learn.down}\u{1F44E}` + (learn.thresholdAdj !== 0 ? ` \xB7 accept bar ${learn.thresholdAdj > 0 ? "raised" : "eased"} by ${Math.abs(learn.thresholdAdj).toFixed(2)}` : " \xB7 accept bar unchanged") : "";
    const aiLine = await aiStatusLine(env).catch(() => "");
    const caption = `\u{1F4CA} <b>Last ${sum.runs} run${sum.runs === 1 ? "" : "s"}</b> (keeps ${STATS_KEEP_RUNS})
Checked ${sum.checked} \u2192 matched ${sum.matched} \u2192 <b>${sum.delivered} delivered</b>.` + (sourceLine ? `
Delivered by source: ${sourceLine}` : "") + learnLine + aiLine;
    let sent = false;
    if (sum.delivered > 0) {
      try {
        const png = await renderHistogramPng({
          title: `Where your papers came from - last ${sum.runs} runs`,
          subtitle: `${sum.delivered} papers delivered - checked ${sum.checked}, matched ${sum.matched}`,
          venues: sum.venues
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
  if (text === "/bib" || text.startsWith("/bib@")) {
    await sendBibtex(env, chatId, userId, isOwnerRole, logger);
    return new Response("OK");
  }
  if (text === "/version" || text.startsWith("/version@")) {
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, versionText(env), logger);
    return new Response("OK");
  }
  const allowedCommand = text === "/recent" || text.startsWith("/recent ") || text.startsWith("/recent@") || text === "/help" || text.startsWith("/help@");
  if (role === "allowed" && !allowedCommand) {
    if (text.startsWith("/") || message.document) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F512} That one's owner-only. You can use the paper buttons, /saved, /bib, /recent, /stats, /version and /help.",
        logger
      );
    }
    return new Response("OK");
  }
  if (settings.awaiting === "offset" && text && !text.startsWith("/")) {
    await handleOffsetText(env, chatId, text, settings, logger);
    return new Response("OK");
  }
  if (text === "/settings" || text.startsWith("/settings@")) {
    if (settings.awaiting === "allowed_user") await updateSettings(env, { awaiting: void 0 });
    if (settings.onboarded === false) await sendNextOnboardingScreen(env, chatId, settings, logger);
    else await showSettingsMenu(env, chatId, settings, logger);
    return new Response("OK");
  }
  if (text.startsWith("/") && await handleTaxonomyCommand(env, chatId, text, settings, logger)) {
    return new Response("OK");
  }
  if (text === "/backup" || text.startsWith("/backup@")) {
    const r = await sendBackup(env, chatId, logger, "manual");
    if (!r.ok) await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "I couldn't send the backup just now. Try again in a minute.", logger);
    return new Response("OK");
  }
  if (message.document && (String(message.document.file_name || "").toLowerCase().endsWith(".json") || message.document.mime_type === "application/json")) {
    await handleBackupDocument(env, chatId, message.document, logger);
    return new Response("OK");
  }
  if (message.document) {
    const doc = message.document;
    const fileName = String(doc.file_name || "");
    const looksTextual = fileName.toLowerCase().endsWith(".txt") || String(doc.mime_type || "").startsWith("text/");
    if (!looksTextual) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "Send the taxonomy as a .txt file. Use /export to get the current one.",
        logger
      );
      return new Response("OK");
    }
    if (doc.file_size && doc.file_size > 2e5) {
      await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, "File too large for a taxonomy (200 KB max).", logger);
      return new Response("OK");
    }
    const content = await downloadTelegramFile(env, doc.file_id, logger);
    if (content === null) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "Could not download that file from Telegram \u2014 nothing was changed.",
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
        `\u274C Import refused: ${escapeHtml(check.reason || "invalid file")}
Nothing was changed.`,
        logger
      );
      return new Response("OK");
    }
    const before = await loadTaxonomy(env);
    const saved = await saveTaxonomy(env, imported);
    const inTopicsStep = settings.onboarded === false && nextOnboardingStep(settings) === "topics";
    if (settings.field === "blank" || inTopicsStep && !settings.field) await updateSettings(env, { field: "custom" });
    const diff = diffTaxonomy(before, saved);
    let msg = "\u2705 <b>Topic list updated</b>\n";
    const ownKeywords = saved.sections["include.keywords"]?.terms.length ?? 0;
    if (ownKeywords > 0) msg += `<b>Your keywords:</b> ${ownKeywords} \u2014 searched on every scan.
`;
    msg += `<b>Terms:</b> ${diff.termCount} (was ${diff.previousTermCount}) \xB7 <b>sections:</b> ${Object.keys(saved.sections).length}
`;
    if (diff.sectionsAdded.length > 0) {
      msg += `
<b>New sections:</b> ${escapeHtml(diff.sectionsAdded.join(", "))}`;
    }
    if (diff.sectionsRemoved.length > 0) {
      msg += `
<b>Removed sections:</b> ${escapeHtml(diff.sectionsRemoved.join(", "))}`;
    }
    if (diff.added.length > 0) {
      msg += `

<b>+${diff.added.length} added</b>
`;
      msg += diff.added.slice(0, 20).map((x) => `+ ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.added.length > 20) msg += `
<i>...and ${diff.added.length - 20} more</i>`;
    }
    if (diff.removed.length > 0) {
      msg += `

<b>-${diff.removed.length} removed</b>
`;
      msg += diff.removed.slice(0, 20).map((x) => `- ${escapeHtml(x.section)}: ${escapeHtml(x.term)}`).join("\n");
      if (diff.removed.length > 20) msg += `
<i>...and ${diff.removed.length - 20} more</i>`;
    }
    if (diff.added.length === 0 && diff.removed.length === 0) {
      msg += "\n<i>No term changes \u2014 the file matched what was already stored.</i>";
    }
    msg += "\n\n<i>New terms are searched first on the next scan (/scan to run one now). /reset confirm restores the preset.</i>";
    if (inTopicsStep) {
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
      "Send the taxonomy as a .txt <b>file</b> in this chat \u2014 I will validate it and show exactly what changed.\nUse /export first to get the current one.",
      logger
    );
    return new Response("OK");
  }
  if (text === "/recent" || text.startsWith("/recent ")) {
    logger.info(`/recent triggered by @${username} (${userId})`);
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
    let limit = 5;
    const parts = text.split(" ");
    if (parts.length > 1) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 10) {
        limit = parsed;
      }
    }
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
    const papersToSend = lastRun.papers.slice(0, limit);
    let sentCount = 0;
    const reposted = [];
    for (const paper of papersToSend) {
      try {
        const result = await sendPaperToChats(
          env,
          paper,
          logger,
          role === "allowed" ? { chatId: userId, kind: "chat" } : void 0
        );
        if (result.sent > 0) {
          sentCount++;
          reposted.push(paper);
        }
        await sleep(MESSAGE_DELAY_MS);
      } catch (e) {
        logger.error(`Failed to re-send paper: ${e}`);
      }
    }
    if (reposted.length) await saveFeedbackMap(env, dayTag(), reposted.map(feedbackRecordForPaper));
    await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      `Re-posted ${sentCount} papers from last run (${lastRun.runTime}).`,
      logger
    );
    return new Response("OK");
  }
  if (text === "/scan" || text.startsWith("/scan ") || text.startsWith("/scan@")) {
    await runScan(env, chatId, userId, username, logger, startScan);
    return new Response("OK");
  }
  if (text === "/review" || text.startsWith("/review ")) {
    logger.info(`/review triggered by @${username} (${userId})`);
    const list = await getReviewList(env);
    if (list.entries.length === 0) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F50E} Nothing in the review queue. Papers land here when they score 3.0\u20135.0 \u2014 plausible, but no strong topic match.",
        logger
      );
      return new Response("OK");
    }
    if (text.trim() === "/review list") {
      const runStamp = list.updatedAt ? list.updatedAt.slice(0, 16).replace("T", " ") + " UTC" : "unknown";
      let msg = "\u{1F50E} <b>Review queue</b> \u2014 scored 3.0 to 5.0, <u>not</u> sent\n";
      msg += `<i>Run of ${escapeHtml(runStamp)} \xB7 ${list.entries.length} stored</i>

`;
      for (const entry of list.entries.slice(0, REVIEW_LIST_CAP)) {
        msg += `<b>${entry.score.toFixed(1)}</b> \xB7 <a href="${escapeHtml(entry.url)}">${escapeHtml(entry.title)}</a>
`;
        msg += `<i>${escapeHtml(entry.matchedGroups.join(", ") || "-")}</i>

`;
      }
      msg += "<i>Use /review for the card view with \u{1F44D}/\u{1F44E} actions.</i>";
      await sendChunked(env, chatId, msg, logger);
      return new Response("OK");
    }
    const first = list.entries[0];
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
  if (text === "/feedback") {
    logger.info(`/feedback triggered by @${username} (${userId})`);
    const summary = await getFeedbackSummary(env);
    let msg = "\u{1F4AC} <b>Feedback</b>\n";
    msg += `<b>\u{1F44D} ${summary.total.up}</b> \xB7 <b>\u{1F44E} ${summary.total.down}</b>
`;
    if (summary.updatedAt) {
      msg += `<i>last vote ${summary.updatedAt.slice(0, 16).replace("T", " ")} UTC</i>
`;
    }
    const byDecision = Object.entries(summary.byDecision);
    if (byDecision.length > 0) {
      msg += "\n<b>By decision</b>\n";
      for (const [decision, tally] of byDecision) {
        msg += `\u2022 ${escapeHtml(decision)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}
`;
      }
    }
    const byGroup = Object.entries(summary.byGroup).sort((a, b) => b[1].up + b[1].down - (a[1].up + a[1].down)).slice(0, 10);
    if (byGroup.length > 0) {
      msg += "\n<b>By group</b>\n";
      for (const [group, tally] of byGroup) {
        msg += `\u2022 ${escapeHtml(group)}: \u{1F44D} ${tally.up} / \u{1F44E} ${tally.down}
`;
      }
    }
    if (summary.recent.length > 0) {
      msg += "\n<b>Recent votes</b>\n";
      for (const vote of summary.recent.slice(0, 5)) {
        msg += `${vote.vote === "up" ? "\u{1F44D}" : "\u{1F44E}"} ${vote.score.toFixed(1)} \xB7 ${escapeHtml(vote.title.slice(0, 60))}
`;
      }
    }
    if (summary.total.up === 0 && summary.total.down === 0) {
      msg += "\n<i>No votes yet \u2014 tap \u{1F44D} or \u{1F44E} under a delivered paper.</i>";
    }
    await sendChunked(env, chatId, msg, logger);
    return new Response("OK");
  }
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
    let msg = `\u{1F4C8} <b>Runs \u2014 last ${days} days</b>
`;
    msg += "<i>fetched -> relevant -> sent</i>\n\n";
    let totalFetched = 0;
    let totalAccepted = 0;
    let totalSent = 0;
    for (const log of logs) {
      totalFetched += log.fetched;
      totalAccepted += log.accepted;
      totalSent += log.sent;
      msg += `<b>${escapeHtml(log.date)}</b> \xB7 ${log.fetched} -> ${log.accepted} -> ${log.sent}`;
      const d = log.decisions || {};
      if (d.review) msg += ` (review ${d.review})`;
      if (d.reject) msg += ` (reject ${d.reject})`;
      msg += "\n";
    }
    const pass = totalFetched > 0 ? Math.round(totalAccepted / totalFetched * 100) : 0;
    msg += `
<b>Totals:</b> ${totalFetched} fetched, ${totalAccepted} relevant (${pass}%), ${totalSent} sent`;
    const latest = logs[0];
    const newest = latest?.newestBySource || {};
    const entries = Object.entries(newest);
    if (entries.length > 0) {
      msg += "\n\n<b>Newest item seen per source</b> (last run)\n";
      for (const [source, date] of entries) {
        msg += `\u2022 ${escapeHtml(source)}: ${escapeHtml(String(date).slice(0, 10))}
`;
      }
      msg += "<i>If these dates sit outside the window, the source has nothing new \u2014 not a failure.</i>";
    }
    msg += "\n<i>Stored in KV for 60 days \u2014 Worker Logs only keeps about 3 days.</i>";
    await sendChunked(env, chatId, msg, logger);
    return new Response("OK");
  }
  if (text === "/status" || text === "/status@rf_paper_digest_bot") {
    logger.info(`/status triggered by @${username} (${userId})`);
    const sourceStatuses = await getLastRunStatus(env);
    const lastRun = await getLastRun(env);
    let statusMsg = "\u{1F4CA} <b>Bot Status</b>\n\n";
    if (lastRun) {
      statusMsg += `<b>Last Run:</b> ${new Date(lastRun.runTime).toLocaleString()}
`;
      statusMsg += `<b>Total Papers Found:</b> ${lastRun.totalPapersFound}
`;
      statusMsg += `<b>Relevant (passed filter):</b> ${lastRun.totalPapersAccepted ?? "-"}
`;
      if (lastRun.decisions) {
        const d = lastRun.decisions;
        statusMsg += `<i>strong ${d.strong_accept ?? 0} \xB7 accept ${d.accept ?? 0} \xB7 review ${d.review ?? 0} \xB7 reject ${d.reject ?? 0}</i>
`;
      }
      statusMsg += `<b>New Papers:</b> ${lastRun.totalPapersNew}
`;
      statusMsg += `<b>Sent:</b> ${lastRun.totalSent}
`;
      statusMsg += `<b>Failed:</b> ${lastRun.totalFailed}

`;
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
    const kvList = await env.PAPER_KV.list({ prefix: "sent:", limit: 1e3 });
    statusMsg += `
<b>Tracked Papers in KV:</b> ${kvList.keys.length}`;
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, statusMsg, logger);
    return new Response("OK");
  }
  if (text === "/help" || text.startsWith("/help@")) {
    if (role === "allowed") {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        chatId,
        "\u{1F916} <b>Paperboy</b>\n\nThe owner added you as an allowed user. Under any paper you can tap \u{1F44D} \u{1F44E}, and \u2795 for \u2B50 Bookmark (your own list) and \u{1F4F0} Read now (the whole paper, when an open full text exists).\n\n/saved - \u2B50 papers you bookmarked. /bib exports them as BibTeX.\n/recent [n] - Re-send papers from the last run to this chat (default 5, max 10).\n/stats - Venue histogram and totals for the last 30 runs.\n/version - Show the running version.\n/help - Show this message.",
        logger
      );
      return new Response("OK");
    }
    const helpMsg = "\u{1F916} <b>Paperboy Commands</b>\n\n/scan - Scan now: query the sources and deliver new papers.\n/settings - Topics, where papers go (this chat or a channel), schedule, papers per delivery, allowed users, updates.\n/review [list] - Borderline papers (score 3.0-5.0) that were not sent; \u{1F44D} publishes.\n/report [days] - Run history: fetched -> relevant -> sent (default 14 days).\n/feedback - Tally of the \u{1F44D}/\u{1F44E} buttons under delivered papers.\n/topics [section] - Show the topic list.\n/export - Get your topic list as a .txt. Add your own keywords under [include.keywords], then send the file back.\n/add, /remove <section> <term> - Edit one term, e.g. /add keywords graph neural network.\n/reset - Restore your field's preset topic list.\n/recent [n] - Re-send papers from the last run (default 5, max 10).\n/status - Last run time, papers per source, errors.\n/stats - Venue histogram picture and totals for the last 30 runs.\n/saved - \u2B50 papers you bookmarked (tap \u2795 under a paper, then \u2606 Bookmark). /bib exports them as a BibTeX file for Zotero/LaTeX.\n/update - Check for a new version and update in one tap (I send you a backup first).\n/backup - Get a backup file of your settings and topics. Send it back to restore.\n/version - Show the running version.\n/help - Show this message.\n\nA digest runs automatically once a day at the time set in /settings.\nTap \u{1F44D}/\u{1F44E} under any paper \u2014 votes are kept for two weeks so thresholds can be tuned.\nTap \u2795 under a paper for \u2B50 Bookmark and \u{1F4F0} Read now (the whole paper \u2014 contents, figures, tables \u2014 when an open full text exists).";
    await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, helpMsg, logger);
    return new Response("OK");
  }
  return new Response("OK");
}
__name(handleUpdateInner, "handleUpdateInner");
async function handleTelegramUpdate(env, update, logger, startScan) {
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
        `\u26A0\uFE0F That command failed: ${escapeHtml(String(e))}
<i>Nothing was changed.</i>`,
        logger
      );
    }
    return new Response("OK");
  }
}
__name(handleTelegramUpdate, "handleTelegramUpdate");

// src/services/cf_install.ts
var INSTALL_CRON = "* * * * *";
var OLD_INSTALL_CRONS = ["0,30 * * * *", "0 * * * *"];
var ACCOUNT_RE2 = /^[0-9a-f]{32}$/;
var KV_ID_RE = /^[0-9a-f]{32}$/;
var MANAGED = /* @__PURE__ */ new Set(["AI", "PAPER_KV", "TELEGRAM_BOT_TOKEN", "CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_SCRIPT_NAME", "OWNER_ID", "LOG_LEVEL", "TELEGRAM_WEBHOOK_SECRET"]);
function parseInstallForm(form) {
  const botToken = String(form.get("bot_token") ?? "").trim();
  const cfToken = String(form.get("cf_token") ?? "").trim();
  const ownerRaw = String(form.get("owner_id") ?? "").trim();
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(botToken)) return { ok: false, code: "bad_input_bot" };
  if (!looksLikeCloudflareToken(cfToken)) return { ok: false, code: "bad_input_cf" };
  if (ownerRaw && !/^\d{3,15}$/.test(ownerRaw)) return { ok: false, code: "bad_input_owner" };
  return { ok: true, input: { botToken, cfToken, ownerId: ownerRaw || void 0 } };
}
__name(parseInstallForm, "parseInstallForm");
function cfFail(r, step, forbidden) {
  if (r.status === 401) return { ok: false, code: "bad_cf_token", step };
  if (r.status === 403) return { ok: false, code: forbidden, step };
  if (r.status === 429) return { ok: false, code: "rate_limited", step };
  const msg = Array.isArray(r.data?.errors) && r.data.errors[0]?.message ? String(r.data.errors[0].message).slice(0, 160) : void 0;
  return { ok: false, code: "cf_error", step, detail: msg };
}
__name(cfFail, "cfFail");
function buildInstallMetadata(opts) {
  const bindings = [
    // Workers AI for the optional AI rescue layer; no key, free tier. If the
    // binding is ever absent the bot simply runs keyword + TF-IDF only.
    { type: "ai", name: "AI" },
    { type: "kv_namespace", name: "PAPER_KV", namespace_id: opts.namespaceId },
    { type: "secret_text", name: "TELEGRAM_BOT_TOKEN", text: opts.input.botToken },
    { type: "secret_text", name: "CF_API_TOKEN", text: opts.input.cfToken },
    { type: "plain_text", name: "CF_ACCOUNT_ID", text: opts.accountId },
    { type: "plain_text", name: "CF_SCRIPT_NAME", text: opts.scriptName },
    { type: "plain_text", name: "LOG_LEVEL", text: "info" }
  ];
  if (opts.input.ownerId) bindings.push({ type: "secret_text", name: "OWNER_ID", text: opts.input.ownerId });
  else if ((opts.existingBindings || []).some((b) => b?.name === "OWNER_ID")) bindings.push({ type: "inherit", name: "OWNER_ID", version_id: "latest" });
  for (const b of opts.existingBindings || []) {
    if (typeof b?.name === "string" && b.name && !MANAGED.has(b.name)) bindings.push({ type: "inherit", name: b.name, version_id: "latest" });
  }
  return {
    main_module: opts.mainModule,
    bindings,
    compatibility_date: opts.compatibilityDate,
    compatibility_flags: opts.compatibilityFlags,
    observability: { enabled: true, head_sampling_rate: 1 },
    annotations: { "workers/message": `Paperboy ${opts.version} (installed from the setup page)` }
  };
}
__name(buildInstallMetadata, "buildInstallMetadata");
async function runInstall(env, origin, input) {
  const me = await callTelegram(input.botToken, "getMe");
  if (!me?.ok || !me.result?.username) return { ok: false, code: "bad_bot_token", step: "Checking the bot token" };
  const botUsername2 = me.result.username;
  const verify = await cf(input.cfToken, "GET", "/user/tokens/verify");
  if (verify.status !== 200 || verify.data?.result?.status !== "active") {
    if (verify.status === 429) return { ok: false, code: "rate_limited", step: "Checking the Cloudflare token" };
    return { ok: false, code: "bad_cf_token", step: "Checking the Cloudflare token" };
  }
  const scriptName = scriptNameFromOrigin(origin);
  if (!scriptName) return { ok: false, code: "not_workers_dev", step: "Finding this Worker" };
  const accounts = await cf(input.cfToken, "GET", "/accounts?per_page=50");
  if (accounts.status !== 200 || !Array.isArray(accounts.data?.result)) return cfFail(accounts, "Finding your Cloudflare account", "no_accounts");
  const list = accounts.data.result.filter((a) => typeof a?.id === "string" && ACCOUNT_RE2.test(a.id)).slice(0, 5);
  if (list.length === 0) return { ok: false, code: "no_accounts", step: "Finding your Cloudflare account" };
  let accountId = "";
  let settings = null;
  let sawForbidden = false;
  const matches = [];
  for (const a of list) {
    const s = await cf(input.cfToken, "GET", `/accounts/${a.id}/workers/scripts/${scriptName}/settings`);
    if (s.status === 200) matches.push({ id: a.id, settings: s.data?.result ?? {} });
    else if (s.status === 403) sawForbidden = true;
    else if (s.status === 401) return { ok: false, code: "bad_cf_token", step: "Finding this Worker" };
  }
  if (matches.length === 0) return { ok: false, code: sawForbidden ? "no_scripts_access" : "worker_not_found", step: "Finding this Worker" };
  if (matches.length === 1) {
    accountId = matches[0].id;
    settings = matches[0].settings;
  } else {
    const sub = new URL(origin).hostname.split(".")[1];
    for (const m of matches) {
      const r = await cf(input.cfToken, "GET", `/accounts/${m.id}/workers/subdomain`);
      if (r.status === 200 && r.data?.result?.subdomain === sub) {
        accountId = m.id;
        settings = m.settings;
        break;
      }
    }
    if (!accountId) return { ok: false, code: "worker_not_found", step: "Finding this Worker" };
  }
  const existing = Array.isArray(settings?.bindings) ? settings.bindings : [];
  let namespaceId = "";
  const bound = existing.find((b) => b?.name === "PAPER_KV" && b?.type === "kv_namespace" && KV_ID_RE.test(String(b?.namespace_id || "")));
  if (bound) namespaceId = bound.namespace_id;
  if (!namespaceId) {
    const title = `paperboy-${scriptName}`;
    const nsList = await cf(input.cfToken, "GET", `/accounts/${accountId}/storage/kv/namespaces?per_page=100`);
    if (nsList.status !== 200 || !Array.isArray(nsList.data?.result)) return cfFail(nsList, "Creating storage", "no_kv_access");
    const found = nsList.data.result.find((n) => n?.title === title && KV_ID_RE.test(String(n?.id || "")));
    if (found) namespaceId = found.id;
    else {
      const created = await cf(input.cfToken, "POST", `/accounts/${accountId}/storage/kv/namespaces`, JSON.stringify({ title }), "application/json");
      if (created.status !== 200 || !KV_ID_RE.test(String(created.data?.result?.id || ""))) return cfFail(created, "Creating storage", "no_kv_access");
      namespaceId = created.data.result.id;
    }
  }
  const info = await fetchLatestVersion(env);
  if (!info) return { ok: false, code: "upstream", step: "Downloading Paperboy" };
  const dl = await downloadWorker(env, info);
  if (!dl.ok) return { ok: false, code: dl.code, step: "Downloading Paperboy", detail: dl.detail };
  const meta = buildInstallMetadata({
    input,
    accountId,
    scriptName,
    namespaceId,
    mainModule: info.main_module || "worker.js",
    compatibilityDate: info.compatibility_date || "2024-11-01",
    compatibilityFlags: info.compatibility_flags ?? [],
    version: info.version,
    existingBindings: existing
  });
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(meta)], { type: "application/json" }));
  const mainModule = String(meta.main_module);
  form.append(mainModule, new File([dl.bytes], mainModule, { type: "application/javascript+module" }));
  const base = `/accounts/${accountId}/workers/scripts/${scriptName}`;
  const put = await cf(input.cfToken, "PUT", base, form);
  if (put.status !== 200 || put.data?.success === false) {
    const r = cfFail(put, "Installing Paperboy", "no_scripts_access");
    if (!r.ok && r.code === "cf_error") return { ...r, code: "upload_failed" };
    return r;
  }
  const sched = await cf(input.cfToken, "PUT", `${base}/schedules`, JSON.stringify([{ cron: INSTALL_CRON }]), "application/json");
  return { ok: true, botUsername: botUsername2, scriptName, accountId, namespaceId, scheduleSet: sched.status === 200, version: info.version };
}
__name(runInstall, "runInstall");
var SCHEDULE_MARKER_KEY = "setup:schedule";
async function ensureSchedule(kv, conn) {
  if (await kv.get(SCHEDULE_MARKER_KEY) === INSTALL_CRON) return "ok";
  const base = `/accounts/${conn.accountId}/workers/scripts/${conn.scriptName}/schedules`;
  const now = await cf(conn.token, "GET", base);
  if (now.status !== 200) return "failed";
  const list = Array.isArray(now.data?.result?.schedules) ? now.data.result.schedules.map((s) => String(s?.cron ?? "")).filter(Boolean) : [];
  if (list.includes(INSTALL_CRON)) {
    await kv.put(SCHEDULE_MARKER_KEY, INSTALL_CRON);
    return "ok";
  }
  const keep = list.filter((c) => !OLD_INSTALL_CRONS.includes(c));
  const next = [INSTALL_CRON, ...keep].slice(0, 5).map((cron) => ({ cron }));
  const put = await cf(conn.token, "PUT", base, JSON.stringify(next), "application/json");
  if (put.status !== 200) return "failed";
  await kv.put(SCHEDULE_MARKER_KEY, INSTALL_CRON);
  return "set";
}
__name(ensureSchedule, "ensureSchedule");
var SCHEDULE_RETRY_KEY = "setup:schedule_retry";
async function ensureMinuteSchedule(kv, loadConn) {
  if (await kv.get(SCHEDULE_MARKER_KEY) === INSTALL_CRON) return "ok";
  if (await kv.get(SCHEDULE_RETRY_KEY)) return "later";
  const conn = await loadConn();
  if (!conn) {
    await kv.put(SCHEDULE_RETRY_KEY, "no_key", { expirationTtl: 86400 });
    return "no_key";
  }
  const r = await ensureSchedule(kv, conn).catch(() => "failed");
  if (r === "failed") await kv.put(SCHEDULE_RETRY_KEY, "failed", { expirationTtl: 3600 });
  return r;
}
__name(ensureMinuteSchedule, "ensureMinuteSchedule");

// src/handlers/setup.ts
function page(title, body, status = 200, head = "") {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${head}
<title>${escapeHtml(title)} \xB7 ${BOT_NAME}</title>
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
<p class="muted" style="text-align:center">${BOT_NAME} \xB7 <a href="https://github.com/mmd-kad/PaperBoy">GitHub</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer"
    }
  });
}
__name(page, "page");
function errorPage(title, detail, status = 500) {
  return page(title, `<h1 class="bad">${escapeHtml(title)}</h1><p>${detail}</p>`, status);
}
__name(errorPage, "errorPage");
async function handleSetupPage(request, env, logger) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return errorPage(
      "Bot token missing",
      "Add your BotFather token as the <code>TELEGRAM_BOT_TOKEN</code> secret (Cloudflare dashboard \u2192 your Worker \u2192 Settings \u2192 Variables and Secrets), then reload this page."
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
  const me = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getMe");
  if (!me?.ok || !me.result?.username) {
    logger.error(`setup: getMe failed: ${me?.description}`);
    return errorPage(
      "Telegram rejected the bot token",
      `Telegram said: <code>${escapeHtml(String(me?.description || "no answer"))}</code>.<br>Check <code>TELEGRAM_BOT_TOKEN</code> (copy it again from @BotFather), save, and reload this page.`,
      502
    );
  }
  const username = me.result.username;
  const webhookUrl = `${origin}/webhook`;
  const secret = await expectedWebhookSecret(env);
  const marker = await webhookMarker(webhookUrl, secret);
  const info = await callTelegram(env.TELEGRAM_BOT_TOKEN, "getWebhookInfo");
  const storedMarker = await env.PAPER_KV.get(WEBHOOK_MARKER_KEY);
  let webhookNote = "Webhook already connected.";
  if (!(info?.ok && info.result?.url === webhookUrl && storedMarker === marker)) {
    const set = await callTelegram(env.TELEGRAM_BOT_TOKEN, "setWebhook", {
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ALLOWED_UPDATES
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
  if (await env.PAPER_KV.get(ORIGIN_KEY) !== origin) await env.PAPER_KV.put(ORIGIN_KEY, origin);
  const cfConn = await loadCfConnection(env);
  if (cfConn) {
    const sched = await ensureSchedule(env.PAPER_KV, cfConn).catch(() => "failed");
    if (sched === "failed") logger.warn("setup: could not check or set the cron trigger");
  }
  const settings = await loadSettings(env);
  const botLink = `https://t.me/${encodeURIComponent(username)}`;
  if (envOwnerId(env) !== void 0) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 Locked to your Telegram ID</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> \xB7 ${escapeHtml(webhookNote)}</p>
       <p>Open the bot and send <b>/start</b>. It answers only the Telegram account set in <code>OWNER_ID</code>; no claim step is needed.</p>
       <a class="btn" href="${botLink}">Open in Telegram</a>`
    );
  }
  if (hasOwner(env, settings)) {
    return page(
      "Set up",
      `<h1 class="ok">\u2713 ${BOT_NAME} is set up</h1>
       <p>Bot: <b>@${escapeHtml(username)}</b> \xB7 ${escapeHtml(webhookNote)}</p>
       <p>This bot already has an owner. Change your topics, delivery or schedule with <code>/settings</code> in the bot.</p>
       <a class="btn" href="${botLink}">Open @${escapeHtml(username)}</a>`
    );
  }
  const claim = await getOrCreateClaimCode(env);
  const claimLink = `${botLink}?start=claim_${encodeURIComponent(claim.code)}`;
  const minutes = Math.max(1, Math.round((claim.expiresAt - Date.now()) / 6e4));
  return page(
    "Claim your bot",
    `<h1>Almost done \u{1F389}</h1>
     <p class="ok">\u2713 Bot <b>@${escapeHtml(username)}</b> found \xB7 ${escapeHtml(webhookNote)}</p>
     <ol>
       <li>Tap the button to open the bot in Telegram, then tap <b>Start</b>. That makes you its owner.</li>
       <li>Follow the five quick setup steps in the bot: updates, your topics, where papers go, when, and how many.</li>
     </ol>
     <a class="btn" href="${claimLink}">Open in Telegram</a>
     <p class="muted">The link works once and expires in about ${minutes} min. Whoever opens it first becomes the owner, so do it now and don't share this page.
     If the button doesn't open Telegram, send this to @${escapeHtml(username)}: <code>/start claim_${escapeHtml(claim.code)}</code></p>`
  );
}
__name(handleSetupPage, "handleSetupPage");

// src/handlers/install.ts
function needsInstall(env) {
  return !String(env.TELEGRAM_BOT_TOKEN || "").trim();
}
__name(needsInstall, "needsInstall");
var ATTEMPT_WINDOW_MS = 10 * 60 * 1e3;
var MAX_ATTEMPTS = 8;
var attempts = /* @__PURE__ */ new Map();
function allowAttempt(ip, now = Date.now()) {
  const recent = (attempts.get(ip) || []).filter((t) => now - t < ATTEMPT_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ip, recent);
    return false;
  }
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 500) attempts.clear();
  return true;
}
__name(allowAttempt, "allowAttempt");
var MESSAGES = {
  bad_input_bot: "That bot token doesn't look right. Copy it again from @BotFather (it looks like <code>123456789:AA\u2026</code>).",
  bad_input_cf: "That Cloudflare token doesn't look right. Copy the whole token Cloudflare showed after <b>Create Token</b>.",
  bad_input_owner: "The Telegram user ID should be digits only, the Id number @userinfobot shows (or leave it empty).",
  bad_bot_token: "Telegram rejected the bot token. Copy it again from @BotFather.",
  bad_cf_token: "Cloudflare rejected that token (wrong, expired or revoked). Create a new one with the button below.",
  not_workers_dev: "Open this page on the Worker's own <code>\u2026workers.dev</code> address, not a custom domain.",
  no_accounts: "The token can't see your Cloudflare account. Create it with the button below so <b>Account Settings: Read</b> is included.",
  no_scripts_access: "The token isn't allowed to edit Workers. Create it with the button below so <b>Workers Scripts: Edit</b> is included.",
  worker_not_found: "The token can't find this Worker. Make sure you created the token while logged in to the same Cloudflare account.",
  no_kv_access: "The token isn't allowed to create storage. Create it with the button below so <b>Workers KV Storage: Edit</b> is included.",
  kv_error: "Cloudflare couldn't create the storage. Try again in a minute.",
  upstream: `I couldn't download ${BOT_NAME} from GitHub. Try again in a minute.`,
  hash_mismatch: `The ${BOT_NAME} download didn't pass its integrity check, so nothing was changed. Try again in a minute.`,
  upload_failed: "Cloudflare refused the upload. Try again in a minute.",
  rate_limited: "Cloudflare is rate limiting requests right now. Wait a few minutes and try again.",
  cf_error: "Cloudflare returned an error. Try again in a minute."
};
function formPage(origin, error, status = 200) {
  const err = error ? `<p class="bad"><b>${escapeHtml(error.step || "Setup")} failed.</b> ${error.message}</p><p class="muted">Nothing you typed was saved. Fix it and submit again; finished steps are reused.</p>` : "";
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
       (everything is pre-filled): scroll down \u2192 <b>Continue to summary</b> \u2192 <b>Create Token</b> \u2192 copy it here.</p>
       <p class="hint">It can edit Workers and Workers storage in your account, and see the account name; it can't touch your domains, DNS, billing or anything else.
       You can turn off one-tap updates in the bot later (it then forgets the token), and revoke it any time: Cloudflare \u2192 My Profile \u2192 API Tokens.</p>

       <button class="btn" type="submit">Install ${BOT_NAME}</button>
     </form>
     <p class="muted">Your tokens go only to Telegram and Cloudflare and are stored as secrets of this Worker in your own account.
     Revoke the Cloudflare token any time: Cloudflare \u2192 My Profile \u2192 API Tokens.</p>
     <p class="muted">This Worker: <code>${escapeHtml(origin)}</code></p>`,
    status
  );
}
__name(formPage, "formPage");
function installPage(request) {
  return formPage(new URL(request.url).origin);
}
__name(installPage, "installPage");
async function handleInstallPost(request, env, logger) {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!needsInstall(env)) return new Response("Already set up", { status: 403 });
  const sentOrigin = request.headers.get("Origin");
  if (sentOrigin && sentOrigin !== origin) return new Response("Forbidden", { status: 403 });
  if (!origin.startsWith("https://")) {
    return formPage(origin, { message: "Open the Worker's https://\u2026workers.dev address and submit there." }, 400);
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!allowAttempt(ip)) {
    return formPage(origin, { message: "Too many attempts. Wait ten minutes and try again." }, 429);
  }
  let form;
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
__name(handleInstallPost, "handleInstallPost");

// src/services/arxiv.ts
var ARXIV_API_BASE = "https://export.arxiv.org/api/query";
function buildArxivQuery(keywords, categories, fromDate, toDate) {
  const parts = [];
  if (keywords.length > 0) parts.push(`(${keywords.map((k) => `all:"${k}"`).join(" OR ")})`);
  if (categories.length > 0) parts.push(`(${categories.map((c) => `cat:${c}`).join(" OR ")})`);
  const combinedQuery = parts.join(" OR ");
  const from = fromDate.replace(/-/g, "").substring(0, 8);
  const to = toDate.replace(/-/g, "").substring(0, 8);
  const dateQuery = `submittedDate:[${from} TO ${to}]`;
  return `(${combinedQuery}) AND ${dateQuery}`;
}
__name(buildArxivQuery, "buildArxivQuery");
function extractXmlContent(xml, tag) {
  const regex = new RegExp("<" + tag + "[^>]*>(.*?)</" + tag + ">", "is");
  const match = xml.match(regex);
  if (!match) return null;
  const cdata = match[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decodeHtmlEntities(match[1])).trim();
}
__name(extractXmlContent, "extractXmlContent");
function venueFromComment(comment) {
  if (!comment) return void 0;
  const m = comment.match(/(?:accepted(?:\s+for\s+publication)?\s+(?:to|at|in)|to appear in|published in|forthcoming in|in proceedings of)\s+([^.;\n]{3,120})/i);
  if (!m) return void 0;
  const venue = m[1].replace(/\s+/g, " ").replace(/[,\s]+$/, "").trim();
  return venue.length >= 3 ? venue : void 0;
}
__name(venueFromComment, "venueFromComment");
function parseArxivEntry(entryXml) {
  const title = extractXmlContent(entryXml, "title");
  const summary = extractXmlContent(entryXml, "summary");
  const published = extractXmlContent(entryXml, "published");
  const id = extractXmlContent(entryXml, "id");
  const journalRef = extractXmlContent(entryXml, "arxiv:journal_ref") || extractXmlContent(entryXml, "journal_ref");
  const comment = extractXmlContent(entryXml, "arxiv:comment") || extractXmlContent(entryXml, "comment");
  const primaryCategory = extractXmlContent(entryXml, "arxiv:primary_category");
  const categoryMatch = entryXml.match(/<arxiv:primary_category[^>]*term=["']([^"']+)["']/i);
  const category = categoryMatch ? decodeHtmlEntities(categoryMatch[1]) : void 0;
  if (!title || !summary || !published || !id) {
    return null;
  }
  if (!summary.trim()) {
    return null;
  }
  const arxivIdMatch = id.match(/arxiv\.org\/abs\/([^\/]+)/);
  const arxivId = arxivIdMatch ? arxivIdMatch[1] : void 0;
  const linkRegex = /<link[^>]*href=["']([^"']*)["'][^>]*rel=["']([^"']*)["'][^>]*>/gi;
  let linkMatch;
  let pdfUrl = "";
  let alternateUrl = "";
  while ((linkMatch = linkRegex.exec(entryXml)) !== null) {
    const href = linkMatch[1];
    const rel = linkMatch[2];
    const typeMatch = entryXml.substring(linkMatch.index).match(/type=["']([^"']*)["']/);
    const type = typeMatch ? typeMatch[1] : "";
    if (type === "application/pdf" || rel === "alternate") {
      if (type === "application/pdf") {
        pdfUrl = href;
      } else if (!pdfUrl) {
        alternateUrl = href;
      }
    }
  }
  const url = decodeHtmlEntities(pdfUrl || alternateUrl || id);
  const authors = [];
  const authorRegex = /<author[^>]*>[\s\S]*?<name[^>]*>([^<]*)<\/name>/gi;
  let authorMatch;
  while ((authorMatch = authorRegex.exec(entryXml)) !== null) {
    const name = decodeHtmlEntities(authorMatch[1]).replace(/\s+/g, " ").trim();
    if (name) authors.push(name);
  }
  const journalName = journalRef || venueFromComment(comment) || (category ? `arXiv: ${category}` : "arXiv");
  const journalUrl = journalRef ? void 0 : `https://arxiv.org/abs/${arxivId}`;
  const paperData = {
    title,
    source: journalName,
    url,
    abstract: summary,
    publishedAt: published,
    arxivId
  };
  return {
    id: generatePaperId(paperData),
    title: title.replace(/\s+/g, " ").trim(),
    source: journalName,
    url,
    abstract: summary.replace(/\s+/g, " ").trim(),
    publishedAt: published,
    authors,
    arxivId,
    category,
    journal: journalName,
    journalUrl
  };
}
__name(parseArxivEntry, "parseArxivEntry");
async function fetchFromArxiv(options, logger, _apiKey) {
  const papers = [];
  const errors = [];
  let exhausted = false;
  const query = buildArxivQuery(
    options.keywords || ALL_KEYWORDS,
    options.categories || ARXIV_CATEGORIES,
    options.fromDate,
    options.toDate
  );
  try {
    const contactEmail = logger.env?.CONTACT_EMAIL || "";
    const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const seen = /* @__PURE__ */ new Set();
    const maxPages = options.maxPages ?? logger.arxivPages ?? ARXIV_MAX_PAGES;
    let totalEntries = 0;
    const startPage = options.startPage ?? 0;
    const endPage = startPage + maxPages;
    for (let page2 = startPage; page2 < endPage; page2++) {
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped before page ${page2 + 1} \u2014 fetch budget reached`);
        break;
      }
      const start = page2 * ARXIV_PAGE_SIZE;
      const url = `${ARXIV_API_BASE}?search_query=${encodeURIComponent(query)}&start=${start}&max_results=${ARXIV_PAGE_SIZE}&sortBy=submittedDate&sortOrder=descending`;
      const response = await fetchWithRetry(url, {
        headers: { "User-Agent": userAgent }
      }, logger, `arXiv page ${page2 + 1}`);
      if (!response) {
        const why = logger.lastFetchError ? ` (${logger.lastFetchError})` : "";
        errors.push(`arXiv page ${page2 + 1} failed after retries${why}`);
        return { source: "arXiv", papers, errors, retryable: true };
      }
      if (!response.ok) {
        errors.push(`arXiv API error on page ${page2 + 1}: ${response.status} ${response.statusText}`);
        break;
      }
      const text = await response.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
      let entryMatch;
      let pageEntries = 0;
      while ((entryMatch = entryRegex.exec(text)) !== null) {
        pageEntries++;
        totalEntries++;
        try {
          const paper = parseArxivEntry(entryMatch[1]);
          if (paper && !seen.has(paper.id)) {
            seen.add(paper.id);
            papers.push(paper);
          }
        } catch (e) {
          errors.push(`Failed to parse arXiv entry: ${e}`);
        }
      }
      logger.debug(`arXiv page ${page2 + 1}: ${pageEntries} entries, ${papers.length} papers so far`);
      if (pageEntries < ARXIV_PAGE_SIZE) {
        exhausted = true;
        break;
      }
      if (logger.deadlineAt && Date.now() > logger.deadlineAt) {
        logger.warn(`arXiv stopped at page ${page2 + 1} \u2014 fetch budget reached`);
        break;
      }
      if (page2 < endPage - 1) await sleep(ARXIV_POLITE_DELAY_MS);
    }
    logger.info(`arXiv: ${papers.length} papers from ${totalEntries} entries`);
  } catch (e) {
    errors.push(`arXiv fetch failed: ${e}`);
    logger.error(`arXiv fetch error: ${e}`);
  }
  return { source: "arXiv", papers, errors, exhausted };
}
__name(fetchFromArxiv, "fetchFromArxiv");

// src/services/crossref.ts
var CROSSREF_API_BASE = "https://api.crossref.org/works";
function parseDate(dateObj) {
  if (!dateObj || !dateObj["date-parts"] || dateObj["date-parts"].length === 0 || dateObj["date-parts"][0].length === 0) {
    return (/* @__PURE__ */ new Date()).toISOString();
  }
  const [year, month = 1, day = 1] = dateObj["date-parts"][0];
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
__name(parseDate, "parseDate");
function buildCrossrefQuery(keywords, fromDate, toDate) {
  const query = keywords.join(" OR ");
  return query;
}
__name(buildCrossrefQuery, "buildCrossrefQuery");
function parseCrossrefWork(work) {
  let abstract = decodeHtmlEntities(work.abstract || "");
  abstract = decodeHtmlEntities(abstract);
  abstract = abstract.replace(/<[^>]*>/g, " ");
  abstract = abstract.replace(/\s+/g, " ").trim();
  const title = cleanMarkupText(work.title?.[0]);
  if (!title) {
    return null;
  }
  const publishedAt = parseDate(work.published || work["published-online"] || work["published-print"]);
  const indexedAt = work.created?.["date-time"] || work.deposited?.["date-time"] || void 0;
  const url = work.URL || `https://doi.org/${work.DOI}`;
  const journalName = cleanMarkupText(work.event?.name) || cleanMarkupText(work["container-title"]?.[0]) || cleanMarkupText(work["short-container-title"]?.[0]) || "Crossref";
  const journalUrl = work.publisher ? `https://www.${work.publisher.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : void 0;
  const paperData = {
    title,
    source: journalName,
    url,
    abstract,
    publishedAt,
    doi: work.DOI
  };
  return {
    id: generatePaperId(paperData),
    title,
    source: journalName,
    url,
    abstract,
    publishedAt,
    indexedAt,
    // Consortium authors have only "name"; some records lack "given".
    // Joining blindly produced "undefined Lee".
    authors: (work.author || []).map((a) => cleanMarkupText(a.name) || [cleanMarkupText(a.given), cleanMarkupText(a.family)].filter(Boolean).join(" ")).filter(Boolean),
    doi: work.DOI,
    journal: journalName,
    journalUrl
  };
}
__name(parseCrossrefWork, "parseCrossrefWork");
var CROSSREF_SELECT = "DOI,title,abstract,author,container-title,short-container-title,event,type,published,published-online,published-print,created,deposited,URL,publisher";
async function fetchFromCrossref(options, logger, _apiKey) {
  const papers = [];
  const errors = [];
  const query = buildCrossrefQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const from = options.fromDate.substring(0, 10);
  const to = options.toDate.substring(0, 10);
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const mailtoParam = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : "";
  const url = `${CROSSREF_API_BASE}?query=${encodeURIComponent(query)}&filter=from-created-date:${from},until-created-date:${to}&rows=${options.maxResults || 100}&sort=deposited&order=desc&select=${CROSSREF_SELECT}${mailtoParam}`;
  logger.debug(`Crossref query: ${query}`);
  try {
    const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
    const response = await fetchWithRetry(url, {
      headers: {
        "User-Agent": userAgent,
        "Accept": "application/json"
      }
    }, logger, "Crossref");
    if (!response) {
      throw new Error("Crossref fetch failed after retries");
    }
    if (!response.ok) {
      throw new Error(`Crossref API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    logger.debug(`Crossref returned ${data.message.items.length} results`);
    for (const work of data.message.items) {
      try {
        const paper = parseCrossrefWork(work);
        if (!paper) continue;
        const indexedDay = paper.indexedAt?.substring(0, 10);
        if (indexedDay && (indexedDay < from || indexedDay > to)) continue;
        papers.push(paper);
      } catch (e) {
        errors.push(`Failed to parse Crossref work: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`Crossref fetch failed: ${e}`);
    logger.error(`Crossref fetch error: ${e}`);
  }
  return { source: "Crossref", papers, errors };
}
__name(fetchFromCrossref, "fetchFromCrossref");

// src/services/semantic_scholar.ts
var SEMANTIC_SCHOLAR_API_BASE = "https://api.semanticscholar.org/graph/v1";
function buildSemanticScholarQuery(keywords, fromDate, toDate) {
  return keywords.map((k) => `"${k}"`).join(" OR ");
}
__name(buildSemanticScholarQuery, "buildSemanticScholarQuery");
function parseSemanticScholarPaper(paper) {
  if (!paper.abstract || !paper.abstract.trim()) {
    return null;
  }
  const publishedAt = paper.publicationDate || (paper.year ? `${paper.year}-01-01` : (/* @__PURE__ */ new Date()).toISOString());
  const url = paper.url || `https://www.semanticscholar.org/paper/${paper.paperId}`;
  const journalName = paper.venue || "Semantic Scholar";
  const journalUrl = paper.venue ? `https://www.${paper.venue.toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9]/g, "")}.com` : void 0;
  const paperData = {
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv
  };
  return {
    id: generatePaperId(paperData),
    title: paper.title,
    source: journalName,
    url,
    abstract: paper.abstract,
    publishedAt,
    authors: (paper.authors || []).map((a) => (a?.name || "").trim()).filter(Boolean),
    doi: paper.externalIds?.DOI,
    arxivId: paper.externalIds?.ArXiv,
    journal: journalName,
    journalUrl
  };
}
__name(parseSemanticScholarPaper, "parseSemanticScholarPaper");
async function fetchFromSemanticScholar(options, logger, apiKey) {
  const papers = [];
  const errors = [];
  if (!apiKey) {
    logger.warn("Semantic Scholar: no API key provided, skipping");
    return { source: "Semantic Scholar", papers: [], errors: [], skipped: "no API key" };
  }
  const query = buildSemanticScholarQuery(options.keywords || ALL_KEYWORDS, options.fromDate, options.toDate);
  const fields = "paperId,title,abstract,year,publicationDate,authors,url,venue,externalIds";
  const url = `${SEMANTIC_SCHOLAR_API_BASE}/paper/search?query=${encodeURIComponent(query)}&limit=${options.maxResults || 100}&fields=${fields}`;
  logger.debug(`Semantic Scholar query: ${query}`);
  const contactEmail = logger.env?.CONTACT_EMAIL || "";
  const userAgent = `paperboy/1.4 (+https://github.com/mmd-kad/PaperBoy${contactEmail ? `; mailto:${contactEmail}` : ""})`;
  const headers = {
    "User-Agent": userAgent,
    "x-api-key": apiKey
  };
  try {
    const response = await fetchWithRetry(url, { headers }, logger, "Semantic Scholar");
    if (!response) {
      throw new Error("Semantic Scholar fetch failed after retries");
    }
    if (!response.ok) {
      throw new Error(`Semantic Scholar API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    logger.debug(`Semantic Scholar returned ${data.data.length} results`);
    for (const paper of data.data) {
      try {
        const parsed = parseSemanticScholarPaper(paper);
        if (parsed) {
          const paperDate = new Date(parsed.publishedAt);
          const fromDate = new Date(options.fromDate);
          const toDate = new Date(options.toDate);
          if (paperDate >= fromDate && paperDate <= toDate) {
            papers.push(parsed);
          }
        }
      } catch (e) {
        errors.push(`Failed to parse Semantic Scholar paper: ${e}`);
      }
    }
  } catch (e) {
    errors.push(`Semantic Scholar fetch failed: ${e}`);
    logger.error(`Semantic Scholar fetch error: ${e}`);
  }
  return { source: "Semantic Scholar", papers, errors };
}
__name(fetchFromSemanticScholar, "fetchFromSemanticScholar");

// src/services/scan_job.ts
var SCAN_JOB_KEY = "scan:job";
var JOB_TTL_SECONDS = 2 * 86400;
var ACCEPTED_CAP = 100;
var REVIEW_CAP = REVIEW_LIST_CAP * 2;
var ABSTRACT_KEEP_CHARS = 1500;
var MAX_STEP_TRIES = 2;
var DEFER_DELAYS_MS = [3 * 60 * 1e3, 8 * 60 * 1e3];
var SENDS_PER_INVOCATION = 20;
var SEND_GAP_MS = MESSAGE_DELAY_MS;
async function loadJob(env) {
  const raw = await env.PAPER_KV.get(SCAN_JOB_KEY);
  if (!raw) return null;
  try {
    const job = JSON.parse(raw);
    return job && job.v === 1 ? job : null;
  } catch {
    return null;
  }
}
__name(loadJob, "loadJob");
var SAME_KEY_GAP_MS = 1100;
async function saveJob(env, job, clock = Date.now, nap = sleep) {
  const wait = job.updatedAt + SAME_KEY_GAP_MS - clock();
  if (wait > 0) await nap(Math.min(wait, SAME_KEY_GAP_MS));
  job.updatedAt = clock();
  const body = JSON.stringify(job);
  try {
    await env.PAPER_KV.put(SCAN_JOB_KEY, body, { expirationTtl: JOB_TTL_SECONDS });
  } catch {
    await nap(SAME_KEY_GAP_MS + 400);
    job.updatedAt = clock();
    await env.PAPER_KV.put(SCAN_JOB_KEY, JSON.stringify(job), { expirationTtl: JOB_TTL_SECONDS });
  }
}
__name(saveJob, "saveJob");
function isActive(job, now = Date.now()) {
  return !!job && job.phase !== "done" && now - job.createdAt < 6 * 3600 * 1e3;
}
__name(isActive, "isActive");
function jobFeedbackTag(job) {
  return job.feedbackTag || dayTag();
}
__name(jobFeedbackTag, "jobFeedbackTag");
function feedbackRecords(papers) {
  return papers.map(feedbackRecordForPaper);
}
__name(feedbackRecords, "feedbackRecords");
function planSteps(chunks, categories, fromDate, toDate, opts) {
  const steps = [];
  const n = chunks.length;
  const otherPages = n >= 3 ? 1 : 2;
  const firstPages = n <= 1 ? ARXIV_MAX_PAGES : Math.max(1, ARXIV_MAX_PAGES - otherPages * (n - 1));
  const base = { fromDate, toDate, maxResults: 200 };
  if (SOURCES.crossref.enabled) {
    chunks.forEach((chunk2, i) => steps.push({ source: "Crossref", chunk: i, opts: { ...base, keywords: chunk2, categories: [] } }));
  }
  if (SOURCES.arxiv.enabled) {
    chunks.forEach((chunk2, i) => {
      const pages = i === 0 ? firstPages : otherPages;
      for (let p = 0; p < pages; p++) {
        steps.push({
          source: "arXiv",
          chunk: i,
          opts: { ...base, keywords: chunk2, categories: i === 0 ? categories : [], maxPages: 1, startPage: p }
        });
      }
    });
  }
  if (opts.semanticScholar && SOURCES.semantic_scholar.enabled && chunks[0]) {
    steps.push({ source: "Semantic Scholar", chunk: 0, opts: { ...base, keywords: chunks[0], categories: [] } });
  }
  return steps;
}
__name(planSteps, "planSteps");
async function startScanJob(env, kind, opts = {}) {
  const now = opts.now ?? Date.now();
  const existing = await loadJob(env);
  if (isActive(existing, now)) return { status: "running", job: existing };
  const settings = await loadSettings(env);
  const taxonomy = await loadTaxonomy(env);
  if (anchorTermCount(taxonomy) === 0) return { status: "no_topics" };
  const target = resolveDeliveryTarget(settings, env);
  if (!target) return { status: "no_target" };
  const queryState = await loadQueryState(env);
  const plan = buildFetchPlan(taxonomy, settings.field, queryState);
  const toDate = new Date(now).toISOString();
  const fromDate = new Date(now - QUERY_WINDOW_HOURS * 3600 * 1e3).toISOString();
  const steps = planSteps(plan.chunks, plan.categories, fromDate, toDate, {
    semanticScholar: !!env.SEMANTIC_SCHOLAR_API_KEY
  });
  const owner = operatorIds(env, settings.ownerId)[0] ?? null;
  const job = {
    v: 1,
    id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind,
    reportChatId: opts.reportChatId ?? owner,
    target,
    field: settings.field,
    maxPapers: Math.max(1, Math.min(opts.maxPapers ?? SCHEDULED_MAX_PAPERS, MAX_PAPERS_PER_RUN)),
    createdAt: now,
    updatedAt: now,
    feedbackTag: dayTag(new Date(now)),
    phase: "fetch",
    steps,
    next: 0,
    tries: 0,
    lockUntil: 0,
    exhaustedChunks: [],
    found: 0,
    perSource: {},
    newestBySource: {},
    seen: [],
    accepted: [],
    review: [],
    decisions: { strong_accept: 0, accept: 0, review: 0, reject: 0 },
    errors: [],
    queue: [],
    newCount: 0,
    sent: [],
    failed: 0,
    nextQueryState: plan.nextState
  };
  await saveJob(env, job);
  return { status: "started", job };
}
__name(startScanJob, "startScanJob");
var MAX_PAPERS_PER_RUN = 50;
var WEBHOOK_BUDGET = { wallMs: 8e3, maxFetchSteps: 1, requestTimeoutMs: 12e3, maxRetries: 0, interactive: true, subrequests: 4 };
var CRON_BUDGET = { wallMs: 12e4, maxFetchSteps: 2, requestTimeoutMs: 25e3, maxRetries: 1, subrequests: 40, watchdogMs: 30 * 60 * 1e3 };
var SLOW_CRON_BUDGET = { wallMs: 6e5, maxFetchSteps: 12, requestTimeoutMs: 25e3, maxRetries: 1, subrequests: 40, watchdogMs: 3 * 3600 * 1e3 };
var WATCHDOG_FAST_MS = 30 * 60 * 1e3;
var DEFAULT_FETCHERS = {
  Crossref: fetchFromCrossref,
  arXiv: fetchFromArxiv,
  "Semantic Scholar": fetchFromSemanticScholar
};
async function runScanSteps(env, logger, budget, deps = {}) {
  const clock = deps.now ?? Date.now;
  const nap = deps.sleep ?? sleep;
  const fetchers = deps.fetchers ?? DEFAULT_FETCHERS;
  const started = clock();
  const result = { ran: false, finished: false, fetchSteps: 0, sends: 0 };
  let subrequests = budget.subrequests;
  const job = await loadJob(env);
  if (!job || job.phase === "done") return result;
  if (job.lockUntil > started) return result;
  if (budget.watchdogMs && started - job.createdAt > budget.watchdogMs) {
    job.errors.push(`Stopped after ${Math.round((started - job.createdAt) / 6e4)} minutes without finishing`);
    await finalize(env, job, logger, { stoppedEarly: true }, () => saveJob(env, job, clock, nap));
    return { ...result, ran: true, finished: true };
  }
  result.ran = true;
  const save = /* @__PURE__ */ __name(() => saveJob(env, job, clock, nap), "save");
  const lock = /* @__PURE__ */ __name((ms) => {
    job.lockUntil = clock() + ms;
  }, "lock");
  const elapsed = /* @__PURE__ */ __name(() => clock() - started, "elapsed");
  try {
    while (true) {
      if (job.phase === "fetch") {
        if (job.next >= job.steps.length) {
          await prepareSend(env, job, logger);
          lock(3e4);
          await save();
          continue;
        }
        const step = job.steps[job.next];
        if (step.source === "arXiv" && job.exhaustedChunks.includes(step.chunk)) {
          job.next++;
          continue;
        }
        if (step.notBefore && clock() < step.notBefore) break;
        if (budget.interactive && step.source !== "Crossref") break;
        if (result.fetchSteps >= budget.maxFetchSteps) break;
        if (result.fetchSteps > 0 && elapsed() + budget.requestTimeoutMs * (budget.maxRetries + 1) > budget.wallMs) break;
        if (subrequests < budget.maxRetries + 1) break;
        if (job.tries >= MAX_STEP_TRIES) {
          job.errors.push(`${step.source} request ${job.next + 1} was skipped: it stopped twice before finishing`);
          noteSource(job, step.source).errors.push("skipped after two tries");
          job.next++;
          job.tries = 0;
          await save();
          continue;
        }
        if (step.source === "arXiv" && job.lastArxivAt) {
          const wait = ARXIV_POLITE_DELAY_MS - (clock() - job.lastArxivAt);
          if (wait > 0) await nap(wait);
        }
        job.tries++;
        lock(budget.requestTimeoutMs * (budget.maxRetries + 1) + 2e4);
        await save();
        logger.requestTimeoutMs = budget.requestTimeoutMs;
        logger.maxRetries = budget.maxRetries;
        logger.deadlineAt = void 0;
        const apiKey = step.source === "Semantic Scholar" ? env.SEMANTIC_SCHOLAR_API_KEY : void 0;
        subrequests -= budget.maxRetries + 1;
        result.fetchSteps++;
        let res;
        try {
          res = await fetchers[step.source](step.opts, logger, apiKey);
        } catch (e) {
          const msg = String(e);
          const why = logger.lastFetchError;
          const retryable = /failed after retries/i.test(msg);
          res = { source: step.source, papers: [], errors: [`${step.source} failed: ${msg}${retryable && why ? ` (${why})` : ""}`], retryable };
        }
        logger.lastFetchError = void 0;
        if (step.source === "arXiv") job.lastArxivAt = clock();
        const deferrals = step.deferrals ?? 0;
        if (res.retryable && res.papers.length === 0 && deferrals < DEFER_DELAYS_MS.length) {
          logger.warn(`${step.source} request ${job.next + 1} failed for now; trying again in ${DEFER_DELAYS_MS[deferrals] / 6e4} min`);
          job.steps.push({ ...step, deferrals: deferrals + 1, notBefore: clock() + DEFER_DELAYS_MS[deferrals] });
          job.next++;
          job.tries = 0;
          await save();
          continue;
        }
        await absorb(env, job, step, res, logger);
        job.next++;
        job.tries = 0;
        await save();
        continue;
      }
      if (job.phase === "send") {
        if (budget.interactive) break;
        const remaining = job.queue.filter((id) => !job.sent.includes(id));
        if (remaining.length === 0) {
          if (subrequests < 1) break;
          await finalize(env, job, logger, {}, save);
          result.finished = true;
          return result;
        }
        if (job.tries >= MAX_STEP_TRIES + 1) {
          job.errors.push(`Stopped sending after repeated interruptions; ${remaining.length} paper(s) not delivered`);
          job.queue = job.queue.filter((id) => job.sent.includes(id));
          job.tries = 0;
          await save();
          continue;
        }
        const room = Math.min(SENDS_PER_INVOCATION - result.sends, subrequests - 4);
        if (room < 1 || elapsed() > budget.wallMs) break;
        job.tries++;
        lock(12e4);
        await save();
        const batch = remaining.slice(0, room);
        const batchDelivered = [];
        const already = await batchIsPaperSent(env, batch.map((id) => job.accepted.find((p) => p.id === id) ?? id));
        for (const id of batch) {
          if (already.get(id)) {
            job.sent.push(id);
            continue;
          }
          const paper = job.accepted.find((p) => p.id === id);
          if (!paper) {
            job.sent.push(id);
            continue;
          }
          subrequests--;
          result.sends++;
          try {
            const r = await sendPaperToChats(env, paper, logger, job.target, { feedbackTag: jobFeedbackTag(job) });
            if (r.sent > 0) {
              await markPaperSent(env, paper);
              batchDelivered.push(paper);
            } else job.failed++;
          } catch (e) {
            job.failed++;
            job.errors.push(`Failed to send "${paper.title.slice(0, 60)}": ${e}`);
          }
          job.sent.push(id);
          await nap(SEND_GAP_MS);
        }
        if (batchDelivered.length) {
          try {
            await saveFeedbackMap(env, jobFeedbackTag(job), feedbackRecords(batchDelivered));
          } catch (e) {
            logger.warn(`scan job: could not save feedback map for batch: ${e}`);
          }
        }
        job.tries = 0;
        await save();
        if (elapsed() > budget.wallMs) break;
        continue;
      }
      break;
    }
  } catch (e) {
    logger.error(`scan job failed: ${e}`);
    job.errors.push(`Unexpected error: ${e}`);
    await finalize(env, job, logger, { stoppedEarly: true }, save).catch((err) => logger.error(`report failed: ${err}`));
    return { ...result, finished: true };
  }
  job.lockUntil = 0;
  await save();
  return result;
}
__name(runScanSteps, "runScanSteps");
function noteSource(job, source) {
  if (!job.perSource[source]) job.perSource[source] = { found: 0, errors: [], requests: 0 };
  return job.perSource[source];
}
__name(noteSource, "noteSource");
function compact(p) {
  return {
    id: p.id,
    title: p.title,
    source: p.source,
    url: p.url,
    abstract: (p.abstract || "").slice(0, ABSTRACT_KEEP_CHARS),
    publishedAt: p.publishedAt,
    indexedAt: p.indexedAt,
    authors: (p.authors || []).slice(0, 8),
    doi: p.doi,
    arxivId: p.arxivId,
    journal: p.journal,
    journalUrl: p.journalUrl,
    category: p.category,
    score: p.score ?? 0,
    decision: p.decision ?? "reject",
    matchedGroups: p.matchedGroups || [],
    reason: p.reason
  };
}
__name(compact, "compact");
async function absorb(env, job, step, res, logger) {
  const stat = noteSource(job, step.source);
  stat.requests++;
  stat.found += res.papers.length;
  stat.errors.push(...res.errors);
  job.errors.push(...res.errors.map((e) => `${step.source}: ${e}`));
  job.found += res.papers.length;
  if (step.source === "arXiv" && res.exhausted && !job.exhaustedChunks.includes(step.chunk)) job.exhaustedChunks.push(step.chunk);
  const seen = new Set(job.seen);
  const fresh = res.papers.filter((p) => {
    const aliases = [p.id];
    if (p.doi) aliases.push(`doi:${p.doi.toLowerCase()}`);
    if (p.arxivId) aliases.push(`arxiv:${normalizeArxivId(p.arxivId)}`);
    if (aliases.some((a) => seen.has(a))) return false;
    for (const a of aliases) seen.add(a);
    return true;
  });
  job.seen = [...seen];
  for (const p of fresh) {
    const seenAt = p.indexedAt || p.publishedAt;
    const newest = job.newestBySource[step.source];
    if (!newest || seenAt > newest) job.newestBySource[step.source] = seenAt;
  }
  if (fresh.length === 0) return;
  const taxonomy = await loadTaxonomy(env);
  const compiled = compileTaxonomy(taxonomy, categoryPolicyFor(job.field));
  const learn = await loadLearnState(env);
  const scoredAll = fresh.map((p) => scorePaper(p, compiled, { learn }));
  try {
    const ai = await aiRescue(env, taxonomy, scoredAll.filter(isAiRescueCandidate));
    for (const rescued of ai.rescued) {
      const i = scoredAll.findIndex((p) => p.id === rescued.id);
      if (i >= 0 && scoredAll[i].decision === "reject") scoredAll[i] = rescued;
    }
    if (ai.breakerJustOpened && job.reportChatId !== null && job.reportChatId !== void 0) {
      await sendTelegramMessage(
        env.TELEGRAM_BOT_TOKEN,
        job.reportChatId,
        "\u{1F916} AI rescue paused (embedding model problem) \u2014 keyword system unaffected. Papers keep arriving exactly as before; AI rescues retry automatically within a day. /stats shows the state.",
        logger
      ).catch(() => void 0);
    }
  } catch (e) {
    logger.warn(`scan job: AI rescue layer skipped: ${e}`);
  }
  for (const scored of scoredAll) {
    job.decisions[scored.decision] = (job.decisions[scored.decision] || 0) + 1;
    if (isSendable(scored)) job.accepted.push(compact(scored));
    else if (scored.decision === "review") {
      job.review.push({
        id: scored.id,
        title: scored.title,
        score: scored.score ?? 0,
        matchedGroups: scored.matchedGroups || [],
        reason: scored.reason || "",
        url: scored.url,
        publishedAt: scored.publishedAt,
        abstract: (scored.abstract || "").slice(0, ABSTRACT_KEEP_CHARS),
        authors: scored.authors,
        journal: scored.journal,
        doi: scored.doi,
        arxivId: scored.arxivId
      });
    }
  }
  job.accepted = sortByScoreThenDate(job.accepted).slice(0, ACCEPTED_CAP);
  job.review = job.review.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, REVIEW_CAP);
  logger.info(`scan job ${job.id}: ${step.source} chunk ${step.chunk + 1} \u2192 ${res.papers.length} papers, ${job.accepted.length} accepted so far`);
}
__name(absorb, "absorb");
function sortByScoreThenDate(papers) {
  return [...papers].sort((a, b) => {
    const byScore = (b.score ?? 0) - (a.score ?? 0);
    if (Math.abs(byScore) > 1e-3) return byScore;
    return new Date(b.indexedAt || b.publishedAt).getTime() - new Date(a.indexedAt || a.publishedAt).getTime();
  });
}
__name(sortByScoreThenDate, "sortByScoreThenDate");
async function prepareSend(env, job, logger) {
  await saveReviewList(env, job.review.slice(0, REVIEW_LIST_CAP));
  const cutoff = Date.now() - FRESHNESS_HOURS * 3600 * 1e3;
  const candidatePapers = job.accepted.filter((p) => new Date(p.indexedAt || p.publishedAt).getTime() >= cutoff);
  const candidates = candidatePapers.map((p) => p.id);
  const sentMap = candidates.length ? await batchIsPaperSent(env, candidatePapers) : /* @__PURE__ */ new Map();
  const unsent = candidates.filter((id) => !sentMap.get(id));
  job.newCount = unsent.length;
  job.queue = unsent.slice(0, job.maxPapers);
  job.phase = "send";
  job.tries = 0;
  logger.info(`scan job ${job.id}: fetching done, ${job.accepted.length} accepted, ${job.newCount} new, sending ${job.queue.length}`);
}
__name(prepareSend, "prepareSend");
async function finalize(env, job, logger, opts, save) {
  const delivered = job.accepted.filter((p) => job.sent.includes(p.id));
  const deliveredCount = delivered.length;
  if (delivered.length) {
    await saveFeedbackMap(env, jobFeedbackTag(job), feedbackRecords(delivered));
  }
  const statuses = Object.entries(job.perSource).map(([source, s]) => ({
    source,
    papersFound: s.found,
    papersNew: 0,
    errors: s.errors,
    skipped: s.skipped,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  }));
  const lastRun = {
    runTime: new Date(job.createdAt).toISOString(),
    totalPapersFound: job.found,
    totalPapersAccepted: job.accepted.length,
    decisions: job.decisions,
    totalPapersNew: job.newCount,
    totalSent: deliveredCount,
    totalFailed: job.failed,
    sources: statuses,
    papers: job.accepted
  };
  await saveLastRun(env, lastRun);
  await saveRunLog(env, {
    date: dayTag(),
    runTime: new Date(job.createdAt).toISOString(),
    fetched: job.found,
    accepted: job.accepted.length,
    newCount: job.newCount,
    sent: deliveredCount,
    decisions: job.decisions,
    sources: statuses.map((s) => ({ source: s.source, found: s.papersFound, skipped: s.skipped, errorCount: s.errors.length })),
    reviewTitles: job.review.slice(0, REVIEW_LIST_CAP).map((e) => e.title),
    newestBySource: job.newestBySource
  });
  await saveLastRunStatus(env, statuses);
  if (job.phase !== "fetch" || job.next >= job.steps.length) await saveQueryState(env, job.nextQueryState);
  job.phase = "done";
  job.lockUntil = 0;
  await save();
  const venues = countBy(delivered, venueLabel);
  let runsKept = 0;
  try {
    runsKept = (await recordRunStat(env, {
      at: (/* @__PURE__ */ new Date()).toISOString(),
      checked: job.found,
      matched: job.accepted.length,
      delivered: deliveredCount,
      venues,
      sources: countBy(delivered, (p) => p.source)
    })).length;
  } catch (e) {
    logger.warn(`scan job: could not record run stats: ${e}`);
  }
  if (job.reportChatId !== null && job.reportChatId !== void 0) {
    const text = formatReport(job, deliveredCount, !!opts.stoppedEarly, runsKept);
    let sent = false;
    if (deliveredCount > 0) {
      try {
        const png = await renderHistogramPng({
          title: "Where this run's papers came from",
          subtitle: `${deliveredCount} paper${deliveredCount === 1 ? "" : "s"} delivered - checked ${job.found}, matched ${job.accepted.length}`,
          venues: Object.entries(venues).sort((a, b) => b[1] - a[1])
        });
        sent = (await sendTelegramPhoto(env.TELEGRAM_BOT_TOKEN, job.reportChatId, png, text)).ok;
      } catch (e) {
        logger.warn(`scan job: histogram failed, sending text report: ${e}`);
      }
    }
    if (!sent) {
      const r = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, job.reportChatId, text, logger);
      if (!r?.ok) logger.warn("scan job: the report could not be sent");
    }
  }
  logger.info(`scan job ${job.id} finished: found=${job.found} accepted=${job.accepted.length} new=${job.newCount} sent=${deliveredCount}`);
}
__name(finalize, "finalize");
function formatReport(job, delivered, stoppedEarly, runsKept = 0) {
  const minutes = Math.max(1, Math.round((Date.now() - job.createdAt) / 6e4));
  const where = job.target.kind === "channel" && !job.target.fallback ? " to your channel" : "";
  let head;
  if (stoppedEarly) {
    head = delivered > 0 ? `\u26A0\uFE0F <b>Scan stopped early</b> \u2014 delivered ${delivered} new paper${delivered === 1 ? "" : "s"}${where} before it stopped.` : "\u274C <b>The scan couldn't finish.</b>";
  } else if (delivered > 0) {
    head = job.kind === "scheduled" ? `\u{1F4EC} That's all for now: <b>${delivered}</b> new paper${delivered === 1 ? "" : "s"}${where}.` : `\u2705 <b>Scan finished</b> \u2014 found <b>${delivered}</b> new paper${delivered === 1 ? "" : "s"}${where}.`;
  } else {
    head = job.kind === "scheduled" ? "\u{1F4ED} No new papers matched your topics this time." : "\u{1F4ED} <b>Scan finished</b> \u2014 no new papers matched your topics.";
  }
  const lines = [head, ""];
  lines.push(`Checked ${job.found} papers from the last 7 days \u2192 ${job.accepted.length} matched your topics \u2192 ${job.newCount} not sent before \u2192 <b>${delivered} delivered</b>.`);
  if (runsKept > 0) lines.push(`<i>Run ${runsKept} of the last ${STATS_KEEP_RUNS} kept \u2014 /stats shows the venue histogram for all of them.</i>`);
  if (job.newCount > job.queue.length) lines.push(`${job.newCount - job.queue.length} more will come with the next delivery (papers per delivery: ${job.maxPapers}).`);
  const per = Object.entries(job.perSource).map(([s, v]) => `${escapeHtml(s)} ${v.found}${v.errors.length ? ` (${v.errors.length} problem${v.errors.length === 1 ? "" : "s"})` : ""}`);
  if (per.length) lines.push(`Sources: ${per.join(" \xB7 ")}`);
  lines.push(`Took about ${minutes} min.`);
  if (delivered === 0 && !stoppedEarly && job.accepted.length === 0) {
    lines.push("", "<i>Tip: add your own keywords \u2014 /export, edit the file, send it back.</i>");
  }
  if (job.errors.length) {
    const shown = job.errors.slice(0, 6).map((e) => `\u2022 ${escapeHtml(e.slice(0, 200))}`);
    if (job.errors.length > 6) shown.push(`\u2022 \u2026and ${job.errors.length - 6} more`);
    lines.push("", "<b>Problems:</b>", ...shown);
  }
  return lines.join("\n");
}
__name(formatReport, "formatReport");

// src/index.ts
async function ensureMinuteCron(env, logger) {
  const r = await ensureMinuteSchedule(env.PAPER_KV, () => loadCfConnection(env));
  if (r === "set") logger.info("cron trigger switched to every minute");
  else if (r === "failed") logger.warn("could not switch the cron trigger to every minute (will retry in an hour)");
}
__name(ensureMinuteCron, "ensureMinuteCron");
function webhookScanStarter(env, logger, ctx) {
  return async (chatId) => {
    const settings = await loadSettings(env);
    const r = await startScanJob(env, "manual", { reportChatId: chatId, maxPapers: scheduledMaxPapers(settings) });
    if (r.status === "started") {
      ctx.waitUntil(runScanSteps(env, logger, WEBHOOK_BUDGET).catch((e) => logger.warn(`scan step failed: ${e}`)));
    }
    return r.status;
  };
}
__name(webhookScanStarter, "webhookScanStarter");
function scheduledMaxPapers(settings) {
  return settings.maxPapers && settings.maxPapers > 0 ? Math.min(settings.maxPapers, SCHEDULED_MAX_PAPERS) : SCHEDULED_MAX_PAPERS;
}
__name(scheduledMaxPapers, "scheduledMaxPapers");
var index_default = {
  async fetch(request, env, ctx) {
    const logger = createLogger(env);
    const url = new URL(request.url);
    if (needsInstall(env)) {
      if (url.pathname === "/health") {
        return new Response(JSON.stringify({ status: "needs_setup", version: VERSION }), { headers: { "Content-Type": "application/json" } });
      }
      if ((url.pathname === "/" || url.pathname === "/setup") && (request.method === "GET" || request.method === "HEAD")) {
        return installPage(request);
      }
      if (url.pathname === "/setup" && request.method === "POST") return handleInstallPost(request, env, logger);
      return new Response("Not set up yet: open / on this Worker", { status: 503 });
    }
    if (url.pathname === "/setup" && request.method === "POST") {
      return new Response("Already set up", { status: 403 });
    }
    if (url.pathname === "/setup" && (request.method === "GET" || request.method === "HEAD")) {
      return handleSetupPage(request, env, logger);
    }
    if (url.pathname === "/setup-commands") {
      if (request.method !== "POST") {
        return new Response("Method not allowed: use POST with X-Run-Token", { status: 405 });
      }
      if (!verifyRunToken(request, env)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const result = await setBotCommands(env.TELEGRAM_BOT_TOKEN, logger);
      return new Response(
        JSON.stringify({ ...result, commands: botCommandList() }, null, 2),
        { headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({
        status: "ok",
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        version: VERSION
      }), { headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname === "/fetch" && request.method === "POST") {
      if (!verifyRunToken(request, env)) {
        logger.warn("Unauthorized /fetch attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }
      logger.info("Manual fetch triggered via HTTP");
      const settings = await loadSettings(env);
      const started = await startScanJob(env, "manual", { maxPapers: scheduledMaxPapers(settings) });
      const run = started.status === "started" || started.status === "running" ? await runScanSteps(env, logger, { ...SLOW_CRON_BUDGET, maxFetchSteps: 20 }) : null;
      return new Response(JSON.stringify({ status: started.status, run }), {
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.pathname === "/run-cron" && request.method === "POST") {
      if (!verifyRunToken(request, env)) {
        logger.warn("Unauthorized /run-cron attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }
      logger.info("Scheduled pipeline triggered manually via /run-cron");
      const settings = await loadSettings(env);
      const started = await startScanJob(env, "scheduled", { maxPapers: scheduledMaxPapers(settings) });
      const run = started.status === "started" || started.status === "running" ? await runScanSteps(env, logger, { ...SLOW_CRON_BUDGET, maxFetchSteps: 20 }) : null;
      return new Response(JSON.stringify({ status: started.status, run }), {
        headers: { "Content-Type": "application/json" }
      });
    }
    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }
      if (!await verifyWebhookRequest(request, env)) {
        logger.warn("Invalid webhook secret token");
        return new Response("Unauthorized", { status: 401 });
      }
      const update = await request.json();
      ctx.waitUntil(checkPendingUpdate(env, logger).catch((e) => logger.warn(`pending-update check failed: ${e}`)));
      ctx.waitUntil(ensureMinuteCron(env, logger).catch((e) => logger.warn(`cron check failed: ${e}`)));
      ctx.waitUntil(handleTelegramUpdate(env, update, logger, webhookScanStarter(env, logger, ctx)));
      return new Response("OK");
    }
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) return handleSetupPage(request, env, logger);
    return new Response("Not found", { status: 404 });
  },
  // Cron trigger handler.
  // MUST be a property of this default export object. A separate top-level
  // `export async function scheduled(...)` is IGNORED whenever a default export
  // exists, and every cron firing then dies instantly with
  // "Handler does not export a scheduled() function" (0 subrequests, KV untouched).
  //
  // The cron fires every minute (older installs: every 30 minutes); deliveries run at the owner's chosen local
  // times (every day, twice a day or weekly; see /settings). A tick that is not due
  // costs one KV read.
  async scheduled(event, env, _ctx) {
    if (needsInstall(env) || !env.PAPER_KV) return;
    const logger = createLogger(env);
    await checkPendingUpdate(env, logger).catch((e) => logger.warn(`pending-update check failed: ${e}`));
    await ensureMinuteCron(env, logger).catch((e) => logger.warn(`cron check failed: ${e}`));
    const fast = event.cron === INSTALL_CRON;
    const budget = fast ? CRON_BUDGET : SLOW_CRON_BUDGET;
    const job = await loadJob(env);
    if (isActive(job, event.scheduledTime)) {
      await runScanSteps(env, logger, budget);
      return;
    }
    const settings = await loadSettings(env);
    if (!isDueHour(event.scheduledTime, settings)) {
      if (isUpdateCheckTick(event.scheduledTime, settings, fast)) {
        await notifyIfUpdateAvailable(env, operatorIds(env, settings.ownerId)[0], logger).catch((e) => logger.warn(`update check failed: ${e}`));
      }
      return;
    }
    const lastRunDate = await env.PAPER_KV.get(SCHEDULE_GUARD_KEY);
    const { due, localDate } = isDue(event.scheduledTime, settings, lastRunDate);
    if (!due) return;
    await env.PAPER_KV.put(SCHEDULE_GUARD_KEY, localDate, { expirationTtl: 9 * 86400 });
    const started = await startScanJob(env, "scheduled", { maxPapers: scheduledMaxPapers(settings) });
    if (started.status === "started") {
      await runScanSteps(env, logger, budget);
    } else {
      logger.warn(`scheduled delivery skipped: ${started.status}`);
    }
    const ownerChat = operatorIds(env, settings.ownerId)[0];
    await notifyIfUpdateAvailable(env, ownerChat, logger).catch((e) => logger.warn(`update check failed: ${e}`));
  }
};
export {
  index_default as default,
  scheduledMaxPapers
};
//# sourceMappingURL=index.js.map
