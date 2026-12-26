// Persistence for things the 2-week review needs. Worker Logs only retains ~3 days
// on the free plan, so decisions, review papers and feedback are stored in KV here.

import {
  REVIEW_KEY,
  RUN_LOG_PREFIX,
  RUN_LOG_TTL_DAYS,
  FEEDBACK_MAP_PREFIX,
  FEEDBACK_AGG_KEY,
  FEEDBACK_RECENT_CAP,
  REVIEW_LIST_CAP,
  BOOKMARKS_KEY,
  BOOKMARKS_CAP,
} from "../../config/keywords";
import { recordVoteLearning } from "./semantic";

export interface ReviewEntry {
  id: string;
  title: string;
  score: number;
  matchedGroups: string[];
  reason: string;
  url: string;
  publishedAt: string;
  // Enough of the paper to render a review card exactly like the channel message.
  abstract?: string;
  authors?: string[];
  journal?: string;
  doi?: string;
  arxivId?: string;
}

export interface RunLog {
  date: string;          // YYYYMMDD
  runTime: string;
  fetched: number;
  accepted: number;
  newCount: number;
  sent: number;
  decisions: Record<string, number>;
  sources: Array<{ source: string; found: number; skipped?: string; errorCount: number }>;
  reviewTitles: string[];
  // Newest publication date actually seen per source. When a source returns 0, this is
  // what tells you whether the source is down or simply has nothing in the window.
  newestBySource?: Record<string, string>;
}

export interface FeedbackRecord {
  code: string;
  id: string;
  title: string;
  score: number;
  decision: string;
  matchedGroups: string[];
  url?: string;
  // Enough of the paper for the ➕ menu (⭐ bookmark, 📰 read now) to work from
  // a button tap alone. Absent on records saved before v1.6.1; those degrade
  // gracefully (title + link only).
  abstract?: string;
  authors?: string[];
  /** Journal/conference name when known (Paper.journal). */
  venue?: string;
  source?: string;
  category?: string;
  publishedAt?: string;
  doi?: string;
  arxivId?: string;
}

/** Build the button-map record for a delivered paper (any delivery path). */
export function feedbackRecordForPaper(paper: any): FeedbackRecord {
  return {
    code: shortCode(paper.id),
    id: paper.id,
    title: paper.title,
    score: paper.score ?? 0,
    decision: paper.decision ?? "unknown",
    matchedGroups: paper.matchedGroups || [],
    url: paper.url,
    abstract: paper.abstract || undefined,
    authors: paper.authors?.length ? paper.authors : undefined,
    venue: paper.journal || undefined,
    source: paper.source || undefined,
    category: paper.category || undefined,
    publishedAt: paper.publishedAt || undefined,
    doi: paper.doi || undefined,
    arxivId: paper.arxivId || undefined,
  };
}

export interface FeedbackVote {
  vote: "up" | "down";
  /** Who tapped (owner or an allowed user). Absent on pre-1.6.5 votes. */
  userId?: number;
  code: string;
  title: string;
  score: number;
  decision: string;
  matchedGroups: string[];
  at: string;
}

export interface FeedbackSummary {
  updatedAt?: string;
  total: { up: number; down: number };
  byDecision: Record<string, { up: number; down: number }>;
  byGroup: Record<string, { up: number; down: number }>;
  recent: FeedbackVote[];
}

/** UTC day tag used in KV keys, e.g. 20261106. */
export function dayTag(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

/** Stable 6-char code for a paper id, so callback_data stays under 64 bytes. */
export function shortCode(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36).padStart(6, "0").slice(-6);
}

// ---------------------------------------------------------------- review list

export async function saveReviewList(env: any, entries: ReviewEntry[]): Promise<void> {
  const payload = { updatedAt: new Date().toISOString(), entries: entries.slice(0, REVIEW_LIST_CAP) };
  await env.PAPER_KV.put(REVIEW_KEY, JSON.stringify(payload), { expirationTtl: 86400 * 7 });
}

export async function getReviewList(env: any): Promise<{ updatedAt?: string; entries: ReviewEntry[] }> {
  const raw = await env.PAPER_KV.get(REVIEW_KEY);
  if (!raw) return { entries: [] };
  try {
    const parsed = JSON.parse(raw);
    return { updatedAt: parsed.updatedAt, entries: parsed.entries || [] };
  } catch {
    return { entries: [] };
  }
}

// ------------------------------------------------------------------- run log

export async function saveRunLog(env: any, log: RunLog): Promise<void> {
  await env.PAPER_KV.put(RUN_LOG_PREFIX + log.date, JSON.stringify(log), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS,
  });
}

export async function getRunLogs(env: any, days: number = 14): Promise<RunLog[]> {
  const listed = await env.PAPER_KV.list({ prefix: RUN_LOG_PREFIX, limit: 200 });
  const names: string[] = (listed.keys || []).map((k: any) => k.name).sort().reverse().slice(0, days);
  const logs: RunLog[] = [];
  for (const name of names) {
    const raw = await env.PAPER_KV.get(name);
    if (!raw) continue;
    try {
      logs.push(JSON.parse(raw));
    } catch {
      // ignore a corrupt entry rather than failing the whole report
    }
  }
  return logs;
}

// ------------------------------------------------------------------ feedback

/** One KV write per run: code -> paper record, keyed by day so old buttons still work. */
export async function saveFeedbackMap(env: any, tag: string, records: FeedbackRecord[]): Promise<void> {
  if (records.length === 0) return;
  // Merge with what this day already holds: a day can have several runs (and a scan
  // job sends in batches), and older buttons must keep resolving.
  let map: Record<string, FeedbackRecord> = {};
  try {
    const prev = await env.PAPER_KV.get(FEEDBACK_MAP_PREFIX + tag);
    if (prev) map = JSON.parse(prev) || {};
  } catch {
    map = {};
  }
  for (const record of records) map[record.code] = record;
  await env.PAPER_KV.put(FEEDBACK_MAP_PREFIX + tag, JSON.stringify(map), {
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS,
  });
}

export async function getFeedbackRecord(env: any, tag: string, code: string): Promise<FeedbackRecord | null> {
  const raw = await env.PAPER_KV.get(FEEDBACK_MAP_PREFIX + tag);
  if (!raw) return null;
  try {
    const map = JSON.parse(raw);
    return map[code] || null;
  } catch {
    return null;
  }
}

function emptySummary(): FeedbackSummary {
  return { total: { up: 0, down: 0 }, byDecision: {}, byGroup: {}, recent: [] };
}

export async function getFeedbackSummary(env: any): Promise<FeedbackSummary> {
  const raw = await env.PAPER_KV.get(FEEDBACK_AGG_KEY);
  if (!raw) return emptySummary();
  try {
    const parsed = JSON.parse(raw);
    return {
      updatedAt: parsed.updatedAt,
      total: parsed.total || { up: 0, down: 0 },
      byDecision: parsed.byDecision || {},
      byGroup: parsed.byGroup || {},
      recent: parsed.recent || [],
    };
  } catch {
    return emptySummary();
  }
}

function bump(map: Record<string, { up: number; down: number }>, key: string, vote: "up" | "down") {
  if (!map[key]) map[key] = { up: 0, down: 0 };
  map[key][vote] += 1;
}

/** Record a vote: one detail row + the rollup used by /feedback. */
export async function recordFeedback(
  env: any,
  tag: string,
  code: string,
  vote: "up" | "down",
  record: FeedbackRecord,
  userId?: number,
  opts: { learn?: boolean } = {}
): Promise<FeedbackSummary> {
  const at = new Date().toISOString();

  const voteRecord: FeedbackVote = {
    vote,
    userId,
    code,
    title: record.title,
    score: record.score,
    decision: record.decision,
    matchedGroups: record.matchedGroups || [],
    at,
  };
  // Detail row: keeps a per-vote trail independent of the rollup.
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
    expirationTtl: 86400 * RUN_LOG_TTL_DAYS,
  });
  // Feedback learning (v1.7.2): owner votes move the liked/disliked
  // centroids + auto-threshold. Allowed users' votes are tallied above but
  // never teach — one person's taste drives the ranking.
  if (opts.learn) {
    try {
      await recordVoteLearning(env, vote, record.title, record.abstract);
    } catch {
      // Learning is best-effort; a KV hiccup must not lose the vote itself.
    }
  }
  return summary;
}
// ----------------------------------------------------------------- bookmarks

export interface Bookmark {
  id: string;
  title: string;
  url?: string;
  venue?: string;
  authors?: string[];
  publishedAt?: string;
  doi?: string;
  arxivId?: string;
  savedAt: string;
}

export interface BookmarkOptions {
  /** Owner only: adopt the pre-1.6.5 shared list (bookmarks:list) as theirs. */
  migrateLegacy?: boolean;
}

export function bookmarksKey(userId?: number): string {
  return typeof userId === "number" ? `bookmarks:${userId}` : BOOKMARKS_KEY;
}

function parseBookmarks(raw: string | null): Bookmark[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(b => b && b.id && b.title) : [];
  } catch {
    return [];
  }
}

/**
 * Bookmarks, newest first, per user (bookmarks:<userId>). No TTL: they stay
 * until that user removes them. The owner's pre-1.6.5 list lived under the
 * shared bookmarks:list key; on the owner's first access it is moved to
 * their per-user key (migrateLegacy), so nothing they saved is lost.
 * Called without a userId it reads the legacy key (older callers/tests).
 */
export async function getBookmarks(env: any, userId?: number, opts: BookmarkOptions = {}): Promise<Bookmark[]> {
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

async function saveBookmarks(env: any, bookmarks: Bookmark[], userId?: number): Promise<void> {
  await env.PAPER_KV.put(bookmarksKey(userId), JSON.stringify(bookmarks.slice(0, BOOKMARKS_CAP)));
}

export async function isBookmarked(
  env: any, paperId: string, userId?: number, opts: BookmarkOptions = {}
): Promise<boolean> {
  return (await getBookmarks(env, userId, opts)).some(b => b.id === paperId);
}

/**
 * ⭐ toggle in the tapper's own list. Returns the new state; `full` means
 * the cap was hit and nothing was saved (they clear space via /saved rather
 * than losing the oldest).
 */
export async function toggleBookmark(
  env: any,
  record: FeedbackRecord,
  userId?: number,
  opts: BookmarkOptions = {}
): Promise<{ saved: boolean; full?: boolean; count: number }> {
  const bookmarks = await getBookmarks(env, userId, opts);
  const existing = bookmarks.findIndex(b => b.id === record.id);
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
    savedAt: new Date().toISOString(),
  });
  await saveBookmarks(env, bookmarks, userId);
  return { saved: true, count: bookmarks.length };
}

export async function clearBookmarks(env: any, userId?: number, opts: BookmarkOptions = {}): Promise<number> {
  const count = (await getBookmarks(env, userId, opts)).length;
  await env.PAPER_KV.delete(bookmarksKey(userId));
  // Owner clearing also drops any not-yet-migrated legacy list.
  if (typeof userId === "number" && opts.migrateLegacy) await env.PAPER_KV.delete(BOOKMARKS_KEY);
  return count;
}
