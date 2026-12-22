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
 * Generate a unique ID for a paper based on available identifiers
 */
export function generatePaperId(paper: Omit<Paper, "id">): string {
  if (paper.doi) return `doi:${paper.doi.toLowerCase()}`;
  if (paper.arxivId) return `arxiv:${paper.arxivId.toLowerCase()}`;
  return `title:${normalizeTitle(paper.title)}`;
}

/**
 * Check if a paper has already been sent using KV
 */
export async function isPaperSent(env: any, paperId: string): Promise<boolean> {
  const key = `${KV_KEY_PREFIX}${paperId}`;
  const result = await env.PAPER_KV.get(key);
  return result !== null;
}

/**
 * Mark a paper as sent in KV with TTL
 */
export async function markPaperSent(env: any, paperId: string): Promise<void> {
  const key = `${KV_KEY_PREFIX}${paperId}`;
  const ttlSeconds = KV_TTL_DAYS * 24 * 60 * 60;
  await env.PAPER_KV.put(key, Date.now().toString(), { expirationTtl: ttlSeconds });
}

/**
 * Batch check multiple papers in KV
 */
export async function batchIsPaperSent(env: any, paperIds: string[]): Promise<Map<string, boolean>> {
  const results = new Map<string, boolean>();
  if (paperIds.length === 0) return results;

  const kvResults = await Promise.all(
    paperIds.map(id => env.PAPER_KV.get(`${KV_KEY_PREFIX}${id}`))
  );

  paperIds.forEach((id, i) => {
    results.set(id, kvResults[i] !== null);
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
  return text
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
