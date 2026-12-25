// Utility functions for the RF Paper Digest bot

import { Paper, NormalizedPaper, LastRunData, SourceRunStatus, UserCooldown } from "../types";
import {
  KV_KEY_PREFIX,
  KV_TTL_DAYS,
  LAST_RUN_KEY,
  LAST_RUN_STATUS_KEY,
  COOLDOWN_PREFIX,
  COOLDOWN_SECONDS,
  ABSTRACT_MAX_CHARS,
  TELEGRAM_MAX_LENGTH,
  MAX_RETRIES,
    RETRY_BASE_DELAY_MS,
    REQUEST_TIMEOUT_MS,
  } from "../../config/keywords";

/**
 * Invisible / odd hyphen characters from publisher markup. LaTeXML emits
 * soft hyphens (U+00AD) inside words ("three­dimensional", "More­over");
 * Telegram renders them as "?", so they must never reach a message. A soft
 * hyphen between a known compound part and the rest becomes a real hyphen
 * (three-dimensional, complex-linear); anywhere else it just joins the
 * split word (Moreover). Zero-width chars are dropped; U+2010/U+2011
 * hyphens become plain "-".
 */
const COMPOUND_LEFT = new Set([
  "anti", "co", "complex", "cross", "first", "four", "geometry", "high",
  "inter", "intra", "large", "low", "multi", "non", "post", "pre", "re",
  "second", "semi", "small", "sub", "super", "third", "three", "two",
  "well",
]);
const INVISIBLE_RE = /[\u00ad\u200b\u2060\ufeff\u2010\u2011]/;
export function cleanInvisibleChars(str: string): string {
  if (!INVISIBLE_RE.test(str)) return str;
  return str
    .replace(/([A-Za-z]+)\u00ad([A-Za-z]+)/g, (m, left: string, right: string) =>
      COMPOUND_LEFT.has(left.toLowerCase()) ? `${left}-${right}` : left + right)
    .replace(/([0-9])\u00ad(?=[0-9A-Za-z])/g, "$1-")
    .replace(/([A-Za-z])\u00ad(?=[0-9])/g, "$1-")
    .replace(/\u00ad/g, "")
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .replace(/[\u2010\u2011]/g, "-");
}

/**
 * Decode HTML/XML entities (&amp; &lt; &quot; &#39; &#x27; &nbsp; …).
 * &amp; is decoded LAST among the named ones: decoding it first would turn
 * "&amp;lt;" (a literal "&lt;" in the source) into "<".
 */
export function decodeHtmlEntities(str: string): string {
  // Fast path: most text nodes carry no entities. This runs per text node
  // when converting a full paper, where 18 regex passes each was the single
  // biggest CPU cost inside the Worker's per-request budget.
  if (!str.includes("&")) return cleanInvisibleChars(str);
  return cleanInvisibleChars(str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&rdquo;/g, '"')
    .replace(/&ldquo;/g, '"')
    .replace(/&ndash;/g, "\u2013")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&bull;/g, "\u2022")
    .replace(/&hellip;/g, "\u2026")
    .replace(/&copy;/g, "\u00a9")
    .replace(/&reg;/g, "\u00ae")
    .replace(/&trade;/g, "\u2122")
    .replace(/&shy;/g, "\u00ad")
    .replace(/&amp;/g, "&"));
}

/**
 * Plain text from a source field that may carry markup: Crossref titles and
 * venue names arrive with <i>, <mml:math>, &amp; and friends still in them.
 * Decode (twice, for double-encoded records), strip tag-like markup, decode
 * once more for entities the tags were hiding, collapse whitespace.
 * Only tag-shaped "<...>" is stripped, so a real "a < b" survives.
 */
export function cleanMarkupText(text: string | undefined | null): string {
  if (!text) return "";
  let out = decodeHtmlEntities(decodeHtmlEntities(text));
  out = out.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  out = decodeHtmlEntities(out);
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Generate a normalized title for deduplication
 * Lowercase, remove punctuation, extra spaces
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * arXiv ID without its version suffix: "2301.12345v2" -> "2301.12345".
 * The version is not part of the paper's identity: v2 of a paper already sent
 * as v1 is the same paper, and Semantic Scholar reports the ID with no version
 * at all, so keeping the suffix made both look like new papers.
 */
export function normalizeArxivId(arxivId: string): string {
  return arxivId.trim().toLowerCase().replace(/(\d)v\d+$/, "$1");
}

/**
 * Generate a unique ID for a paper based on available identifiers
 */
export function generatePaperId(paper: Omit<Paper, "id">): string {
  if (paper.doi) return `doi:${paper.doi.toLowerCase()}`;
  if (paper.arxivId) return `arxiv:${normalizeArxivId(paper.arxivId)}`;
  return `title:${normalizeTitle(paper.title)}`;
}

/** What identifies a paper for the sent-ledger: its id plus any other IDs it carries. */
export interface PaperIdentity {
  id: string;
  arxivId?: string;
  doi?: string;
}

/**
 * Every sent-ledger key that could mean "this paper was already sent".
 * Besides the paper's own id and its DOI/arXiv aliases (the same preprint can
 * arrive as doi:… from one source and arxiv:… from another), this includes the
 * old versioned arXiv keys ("arxiv:2301.12345v1") written before IDs were
 * normalized, so upgrading does not resend recently sent papers. Lower
 * versions than the one in hand are included (sent as v1, back as v2), capped
 * so a high version number cannot fan out into many KV reads.
 */
export function sentCheckIds(paper: string | PaperIdentity): string[] {
  const p: PaperIdentity = typeof paper === "string" ? { id: paper } : paper;
  const ids = new Set<string>([p.id]);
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
      // No version in hand (e.g. Semantic Scholar): the legacy key, if any,
      // was most likely written for v1.
      ids.add(`arxiv:${base}v1`);
    }
  } else if (p.id.startsWith("arxiv:")) {
    ids.add(`${p.id}v1`);
  }
  return [...ids];
}

/** Keys to write when a paper is sent: its id and aliases, never legacy forms. */
export function sentMarkIds(paper: string | PaperIdentity): string[] {
  const p: PaperIdentity = typeof paper === "string" ? { id: paper } : paper;
  const ids = new Set<string>([p.id]);
  if (p.doi) ids.add(`doi:${p.doi.toLowerCase()}`);
  if (p.arxivId) ids.add(`arxiv:${normalizeArxivId(p.arxivId)}`);
  return [...ids];
}

/**
 * Check if a paper has already been sent using KV
 */
export async function isPaperSent(env: any, paper: string | PaperIdentity): Promise<boolean> {
  const results = await Promise.all(
    sentCheckIds(paper).map(id => env.PAPER_KV.get(`${KV_KEY_PREFIX}${id}`))
  );
  return results.some(r => r !== null);
}

/**
 * Mark a paper as sent in KV with TTL
 */
export async function markPaperSent(env: any, paper: string | PaperIdentity): Promise<void> {
  await batchMarkPaperSent(env, sentMarkIds(paper));
}

/**
 * Batch check multiple papers in KV. Accepts bare ids or paper identities;
 * the result is keyed by each paper's own id.
 */
export async function batchIsPaperSent(env: any, papers: (string | PaperIdentity)[]): Promise<Map<string, boolean>> {
  const results = new Map<string, boolean>();
  if (papers.length === 0) return results;

  const checks = papers.map(p => sentCheckIds(p));
  const kvResults = await Promise.all(
    checks.flat().map(id => env.PAPER_KV.get(`${KV_KEY_PREFIX}${id}`))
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

/**
 * Batch mark multiple papers as sent in KV
 */
export async function batchMarkPaperSent(env: any, paperIds: string[]): Promise<void> {
  if (paperIds.length === 0) return;
  const ttlSeconds = KV_TTL_DAYS * 24 * 60 * 60;
  const now = Date.now().toString();

  await Promise.all(
    paperIds.map(id => env.PAPER_KV.put(`${KV_KEY_PREFIX}${id}`, now, { expirationTtl: ttlSeconds }))
  );
}

/**
 * Truncate abstract BEFORE escaping to avoid cutting entities in half
 * Max ~3000 chars to leave room for title, source line, and HTML tags
 */
export function truncateAbstract(text: string | undefined | null, maxLength: number = ABSTRACT_MAX_CHARS): string {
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

/**
 * Truncate text for Telegram message limit (4096 chars)
 */
export function truncateForTelegram(text: string, maxLength: number = TELEGRAM_MAX_LENGTH): string {
  if (text.length <= maxLength) return text;
  // Try to cut at a line boundary
  const truncated = text.substring(0, maxLength - 3);
  const lastNewline = truncated.lastIndexOf("\n");
  if (lastNewline > maxLength * 0.7) {
    return truncated.substring(0, lastNewline) + "\u2026";
  }
  return truncated + "\u2026";
}

/**
 * Format author list as "FirstAuthor et al." for compact display
 */
export function formatAuthors(authors: string[] | undefined, maxAuthors: number = 1): string {
  if (!authors || authors.length === 0) return "";
  if (authors.length <= maxAuthors) return authors.join(", ");
  return `${authors[0]} et al.`;
}

/**
 * Format date as YYYY-MM-DD for display
 */
export function formatDateForDisplay(isoDate: string): string {
  try {
    return isoDate.substring(0, 10);
  } catch {
    return "";
  }
}

/**
 * Escape HTML special characters
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&#38;")
    .replace(/</g, "&#60;")
    .replace(/>/g, "&#62;")
    .replace(/"/g, "&#34;")
    .replace(/'/g, "'");
}

/**
 * Clean abstract: strip XML/HTML tags, collapse whitespace, decode common entities
 */
export function cleanAbstract(text: string | undefined | null): string {
  // Defensive: a handler that throws inside ctx.waitUntil fails silently, so a
  // partial object (e.g. a stored review entry) must not blow up the whole command.
  if (!text) return "";
  return cleanInvisibleChars(text)
    .replace(/<[^>]*>/g, " ")
    .replace(/</g, "&#60;")
    .replace(/>/g, "&#62;")
    .replace(/&/g, "&#38;")
    .replace(/"/g, '"')
    .replace(/'/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Rebuild OpenAlex abstract from inverted index
 */
export function reconstructOpenAlexAbstract(invertedIndex: Record<string, number[]> | null): string {
  if (!invertedIndex) return "";
  const wordPositions: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      wordPositions.push([pos, word]);
    }
  }
  wordPositions.sort((a, b) => a[0] - b[0]);
  return wordPositions.map(([, word]) => word).join(" ");
}

/**
 * Format a paper into a Telegram message with HTML formatting
 * Format: <b><a href="URL">Title</a></b>\n<i>Source / venue / date</i>\n<blockquote expandable>Abstract</blockquote>
 */
export function formatPaperMessage(paper: Paper): string {
  const lines: string[] = [];

  const title = escapeHtml(paper.title);
  const url = escapeHtml(paper.url);
  lines.push(`<b><a href="${url}">${title}</a></b>`);

  const sourceParts: string[] = [];
  const journal = paper.journal || paper.source;
  // A real venue (journal/conference) gets its own line so it is easy to spot;
  // generic source labels stay in the metadata line.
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
  if (isVenue) lines.push(`🏛 <i>${escapeHtml(journal!)}</i>`);

    // One compact line from the relevance gate (docs/SELECTION.md). Deliberately small:
    // the template keeps the title link, metadata line and collapsible abstract.
    if (typeof paper.score === "number" && paper.decision) {
      const label = `${paper.score.toFixed(1)} · ${paper.decision.replace("_", " ")}`;
      const groups = (paper.matchedGroups || []).join(", ");
      lines.push(`<i>🎯 ${escapeHtml(label)}${groups ? " · " + escapeHtml(groups) : ""}</i>`);
    }

  const abstract = escapeHtml(truncateAbstract(cleanAbstract(paper.abstract)));
  lines.push(abstract
    ? `<blockquote expandable>${abstract}</blockquote>`
    : `<i>No abstract available from the publisher — open the title link.</i>`);

  return lines.join("\n");
}

/**
 * Sleep utility for rate limiting
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Parse chat IDs from comma-separated string
 */
export function parseChatIds(chatIdsStr: string): (string | number)[] {
  return chatIdsStr
    .split(",")
    .map(id => id.trim())
    .filter(id => id.length > 0)
    .map(id => {
      const num = parseInt(id, 10);
      return isNaN(num) ? id : num;
    });
}

/**
 * Constant-time string comparison to prevent timing attacks
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Verify RUN_TOKEN from header
 */
export const MIN_SECRET_LENGTH = 16;

export function verifyRunToken(request: Request, env: any): boolean {
  const expected = typeof env?.RUN_TOKEN === "string" ? env.RUN_TOKEN : "";
  // Fail closed: an unset or trivially short secret must never match an empty header.
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Run-Token") || "";
  return constantTimeEqual(provided, expected);
}

/**
 * Verify Telegram webhook secret token
 */
export function verifyWebhookSecret(request: Request, env: any): boolean {
  const expected = typeof env?.TELEGRAM_WEBHOOK_SECRET === "string" ? env.TELEGRAM_WEBHOOK_SECRET : "";
  // Fail closed: without a configured secret, no update is trusted.
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  return constantTimeEqual(provided, expected);
}

/**
 * Webhook secret derived from the bot token, used when TELEGRAM_WEBHOOK_SECRET is
 * not set (the Deploy-to-Cloudflare path only asks for the bot token). Deterministic,
 * so /setup and /webhook agree without storing anything; 64 hex chars, which is
 * inside Telegram's allowed alphabet (A-Z a-z 0-9 _ -) and length limit (256).
 */
export const WEBHOOK_SECRET_LABEL = "papersift-webhook-secret-v1";

export async function deriveWebhookSecret(botToken: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(WEBHOOK_SECRET_LABEL));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** The secret Telegram must echo: explicit TELEGRAM_WEBHOOK_SECRET, else derived, else "" (reject all). */
export async function expectedWebhookSecret(env: any): Promise<string> {
  const explicit = typeof env?.TELEGRAM_WEBHOOK_SECRET === "string" ? env.TELEGRAM_WEBHOOK_SECRET : "";
  if (explicit.length >= MIN_SECRET_LENGTH) return explicit;
  const token = typeof env?.TELEGRAM_BOT_TOKEN === "string" ? env.TELEGRAM_BOT_TOKEN : "";
  if (!token) return "";
  return deriveWebhookSecret(token);
}

/** Async webhook check used by the router. Fails closed with no token and no secret. */
export async function verifyWebhookRequest(request: Request, env: any): Promise<boolean> {
  const expected = await expectedWebhookSecret(env);
  if (expected.length < MIN_SECRET_LENGTH) return false;
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  return constantTimeEqual(provided, expected);
}

/**
 * Check and update user cooldown for /recent command
 */
export async function checkCooldown(
  env: any,
  userId: number,
  cooldownSeconds: number = COOLDOWN_SECONDS,
  scope: string = ""
): Promise<{ allowed: boolean; retryAfter?: number }> {
  const key = `${COOLDOWN_PREFIX}${scope}${userId}`;
  const now = Date.now();
  const lastUsedStr = await env.PAPER_KV.get(key);

  if (lastUsedStr) {
    const lastUsed = parseInt(lastUsedStr, 10);
    const elapsed = (now - lastUsed) / 1000;
    if (elapsed < cooldownSeconds) {
      return { allowed: false, retryAfter: Math.ceil(cooldownSeconds - elapsed) };
    }
  }

  await env.PAPER_KV.put(key, now.toString(), { expirationTtl: cooldownSeconds + 60 });
  return { allowed: true };
}

/**
 * Save last run data to KV
 */
export async function saveLastRun(env: any, data: LastRunData): Promise<void> {
  await env.PAPER_KV.put(LAST_RUN_KEY, JSON.stringify(data), { expirationTtl: 86400 * 2 });
}

/**
 * Get last run data from KV
 */
export async function getLastRun(env: any): Promise<LastRunData | null> {
  const data = await env.PAPER_KV.get(LAST_RUN_KEY, "json");
  return data as LastRunData | null;
}

/**
 * Save last run status to KV
 */
export async function saveLastRunStatus(env: any, status: SourceRunStatus[]): Promise<void> {
  await env.PAPER_KV.put(LAST_RUN_STATUS_KEY, JSON.stringify(status), { expirationTtl: 86400 * 2 });
}

/**
 * Get last run status from KV
 */
export async function getLastRunStatus(env: any): Promise<SourceRunStatus[]> {
  const data = await env.PAPER_KV.get(LAST_RUN_STATUS_KEY, "json");
  return (data as SourceRunStatus[]) || [];
}

/**
 * Simple logger with levels
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

export class Logger {
  private level: LogLevel;
  private levels: Record<LogLevel, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
  };

  /** Worker environment. Services read env.CONTACT_EMAIL from here for polite-pool headers. */
    env: any = {};

    /**
     * Per-run overrides. fetchWithRetry reads these so a manual /scan (small HTTP
     * time budget) can do a single fast attempt per source while the cron keeps
     * its full retry budget.
     */
    maxRetries?: number;
    requestTimeoutMs?: number;

    constructor(level: LogLevel = "info") {
      this.level = level;
    }

  private shouldLog(level: LogLevel): boolean {
    return this.levels[level] >= this.levels[this.level];
  }

  debug(message: string, data?: any): void {
    if (this.shouldLog("debug")) {
      console.log(`[DEBUG] ${new Date().toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }

  info(message: string, data?: any): void {
    if (this.shouldLog("info")) {
      console.log(`[INFO] ${new Date().toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }

  warn(message: string, data?: any): void {
    if (this.shouldLog("warn")) {
      console.warn(`[WARN] ${new Date().toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }

  error(message: string, data?: any): void {
    if (this.shouldLog("error")) {
      console.error(`[ERROR] ${new Date().toISOString()} - ${message}`, data ? JSON.stringify(data) : "");
    }
  }
}

/**
 * Create a logger instance from environment
 */
export function createLogger(env: any): Logger {
  const level = (env.LOG_LEVEL as LogLevel) || "info";
  const logger = new Logger(level);
  // Services read CONTACT_EMAIL off the logger to build polite-pool headers.
  // Without this the mailto/User-Agent fields silently stay empty.
  logger.env = env || {};
  return logger;
}

/**
 * Fetch with exponential backoff (max 2 retries)
 */
/** Plain words for why a request failed, for the scan report. */
export function describeFetchError(e: Error | null): string {
  const m = e?.message || "";
  if (/timeout|timed out|aborted/i.test(m) || e?.name === "TimeoutError" || e?.name === "AbortError") return "timed out";
  const code = m.match(/HTTP (\d{3})/)?.[1];
  if (code === "429") return "rate-limited, HTTP 429";
  if (code && code.startsWith("5")) return `server busy, HTTP ${code}`;
  return m ? m.slice(0, 80) : "unknown error";
}

export async function fetchWithRetry(
  url: string,
  options: RequestInit,
  logger: Logger,
  sourceName: string
): Promise<Response | null> {
  let lastError: Error | null = null;
    // Retry-After (seconds) from the most recent 429, honoured for the next backoff.
    let retryAfterMs = 0;
    // Manual /scan runs override these to fit a much smaller HTTP time budget.
    const maxRetries = logger.maxRetries ?? MAX_RETRIES;
    const timeoutMs = logger.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        // Abort a single attempt so one hung endpoint cannot stall the whole run.
        const response = await fetch(url, {
          ...options,
          signal: AbortSignal.timeout(timeoutMs),
        });

      // Success, or a permanent client error that retrying cannot fix.
      // NOTE: 429 must NOT return here — it is transient and must be retried.
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        return response;
      }

      // 429 (rate limited) and 5xx are transient — fall through and retry with backoff.
      retryAfterMs = 0;
      if (response.status === 429) {
        const header = response.headers.get("Retry-After");
        const seconds = header ? parseInt(header, 10) : NaN;
        if (!isNaN(seconds) && seconds > 0) {
                  // Capped at 10s: a manual /scan has a tight budget and a blocked source
                  // must not eat it. The cron has room, but 10s is enough for real limits.
                  retryAfterMs = Math.min(seconds, 10) * 1000;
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
      (logger as any).lastFetchError = describeFetchError(lastError);
      return null;
    }
