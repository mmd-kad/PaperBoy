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
} from "../../config/keywords";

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
}

export interface FeedbackVote {
  vote: "up" | "down";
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
  record: FeedbackRecord
): Promise<FeedbackSummary> {
  const at = new Date().toISOString();

  const voteRecord: FeedbackVote = {
    vote,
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
  return summary;
}