// Scans as small resumable jobs.
//
// Why: on the Workers Free plan a scan started from the Telegram webhook ran inside
// ctx.waitUntil(), which Cloudflare cancels 30 s after the response
// (https://developers.cloudflare.com/workers/platform/limits/#duration). Crossref took
// ~15 s and one arXiv page can take >12 s from Cloudflare's network, so the scan was
// cancelled mid-way and no report was ever sent.
//
// How: a scan is a job in KV. Each step is ONE source request (a Crossref chunk or a
// single arXiv page) or a small batch of Telegram sends, and the job is saved after
// every step. Steps run on the cron trigger, which fires every minute and may run for
// up to 15 minutes of wall time per invocation (same page, "Duration"), so a slow
// arXiv page no longer matters. The webhook only queues the job (and runs one quick
// Crossref step when it fits easily inside the 30 s). A Worker can't reliably call
// its own workers.dev address ("Using global fetch() to call another Worker on the
// same zone without service bindings fails", same page, "Worker-to-Worker
// subrequests"), so the cron is the engine.
//
// Every job ends with a message to the owner: papers found, "nothing new", or what
// went wrong. A step that keeps dying (for example killed by a platform limit) is
// skipped after two tries, so a job always finishes.

import { Env, FetchOptions, Paper, SourceResult, SourceRunStatus, LastRunData } from "../types";
import { fetchFromArxiv } from "./arxiv";
import { fetchFromCrossref } from "./crossref";
import { fetchFromSemanticScholar } from "./semantic_scholar";
import { loadTaxonomy, anchorTermCount } from "./taxonomy";
import { buildFetchPlan, loadQueryState, saveQueryState, QueryState } from "./query";
import { loadSettings, resolveDeliveryTarget, operatorIds, DeliveryTarget } from "./settings";
import { categoryPolicyFor, FieldId } from "../../config/presets";
import { compileTaxonomy, scorePaper, isSendable, ScoredPaper } from "./relevance";
import { saveReviewList, saveRunLog, saveFeedbackMap, shortCode, dayTag, ReviewEntry } from "./history";
import { batchIsPaperSent, markPaperSent, normalizeArxivId, saveLastRun, saveLastRunStatus, sleep, escapeHtml, Logger } from "../utils/helpers";
import { sendTelegramMessage, sendTelegramPhoto, sendTelegramRichMessage } from "./telegram_api";
import { buildRichDigest } from "./digest";
import { recordRunStat, renderHistogramPng, venueLabel, countBy, STATS_KEEP_RUNS } from "./stats";
import { sendPaperToChats } from "../handlers/telegram";
import {
  SOURCES,
  FRESHNESS_HOURS,
  QUERY_WINDOW_HOURS,
  ARXIV_MAX_PAGES,
  ARXIV_POLITE_DELAY_MS,
  REVIEW_LIST_CAP,
  SCHEDULED_MAX_PAPERS,
  MESSAGE_DELAY_MS,
} from "../../config/keywords";

export const SCAN_JOB_KEY = "scan:job";
const JOB_TTL_SECONDS = 2 * 86400;

/** Papers kept per job (best first); more than any run sends. */
const ACCEPTED_CAP = 100;
const REVIEW_CAP = REVIEW_LIST_CAP * 2;
/** Stored abstracts are trimmed; the message shows a shorter excerpt anyway. */
const ABSTRACT_KEEP_CHARS = 1500;
/** A step that died this many times is skipped. */
const MAX_STEP_TRIES = 2;
/** A request that timed out or was refused for a passing reason (429/5xx) is tried
 * again later instead of being given up: first after 3 minutes, then after 8.
 * Live, a scheduled scan lost three arXiv pages in a row this way while later
 * arXiv requests in the same scan, a few minutes on, worked. */
export const DEFER_DELAYS_MS = [3 * 60 * 1000, 8 * 60 * 1000];
/** Telegram allows about 20 messages a minute to a group or channel
 * (https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this);
 * the cron ticks every minute, so 20 per invocation, one a second. */
const SENDS_PER_INVOCATION = 20;
const SEND_GAP_MS = MESSAGE_DELAY_MS;

export type SourceName = "Crossref" | "arXiv" | "Semantic Scholar";

export interface FetchStep {
  source: SourceName;
  /** Query chunk index (for arXiv: skip later pages once a page came back short). */
  chunk: number;
  opts: FetchOptions;
  /** A request that failed for a passing reason is queued again at the end; it waits until this time. */
  notBefore?: number;
  /** How many times this request has been put off. */
  deferrals?: number;
}

export interface CompactPaper extends Paper {
  score: number;
  decision: "strong_accept" | "accept" | "review" | "reject";
  matchedGroups: string[];
  reason?: string;
}

export interface ScanJob {
  v: 1;
  id: string;
  kind: "manual" | "scheduled";
  /** Where the final report goes. */
  reportChatId: number | string | null;
  target: DeliveryTarget;
  field?: FieldId;
  maxPapers: number;
  createdAt: number;
  updatedAt: number;
  /** Day tag on this job's 👍/👎 buttons, fixed at creation: a run crossing
   * midnight UTC must save its button map under the tag the buttons carry.
   * Absent on jobs queued before v1.6.0 (fall back to today's tag). */
  feedbackTag?: string;
  phase: "fetch" | "send" | "done";
  steps: FetchStep[];
  next: number;
  /** Tries of the step at `next` (or of the current send batch). */
  tries: number;
  /** Advisory lock: an invocation is working on the job until this time. */
  lockUntil: number;
  lastArxivAt?: number;
  exhaustedChunks: number[];
  found: number;
  perSource: Record<string, { found: number; errors: string[]; requests: number; skipped?: string }>;
  newestBySource: Record<string, string>;
  seen: string[];
  accepted: CompactPaper[];
  review: ReviewEntry[];
  decisions: Record<string, number>;
  errors: string[];
  /** Filled when fetching ends. */
  queue: string[];
  newCount: number;
  sent: string[];
  failed: number;
  nextQueryState: QueryState;
}

export type KVish = {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: any): Promise<void>;
  delete(k: string): Promise<void>;
};

export async function loadJob(env: { PAPER_KV: KVish }): Promise<ScanJob | null> {
  const raw = await env.PAPER_KV.get(SCAN_JOB_KEY);
  if (!raw) return null;
  try {
    const job = JSON.parse(raw) as ScanJob;
    return job && job.v === 1 ? job : null;
  } catch {
    return null;
  }
}

/** KV accepts one write per second to the same key
 * (https://developers.cloudflare.com/kv/platform/limits/), so job writes are spaced. */
const SAME_KEY_GAP_MS = 1100;

async function saveJob(
  env: { PAPER_KV: KVish },
  job: ScanJob,
  clock: () => number = Date.now,
  nap: (ms: number) => Promise<void> = sleep
): Promise<void> {
  const wait = job.updatedAt + SAME_KEY_GAP_MS - clock();
  if (wait > 0) await nap(Math.min(wait, SAME_KEY_GAP_MS));
  job.updatedAt = clock();
  const body = JSON.stringify(job);
  try {
    await env.PAPER_KV.put(SCAN_JOB_KEY, body, { expirationTtl: JOB_TTL_SECONDS });
  } catch {
    // A rejected write (rate limit, hiccup): one more try after a pause.
    await nap(SAME_KEY_GAP_MS + 400);
    job.updatedAt = clock();
    await env.PAPER_KV.put(SCAN_JOB_KEY, JSON.stringify(job), { expirationTtl: JOB_TTL_SECONDS });
  }
}

/** A job that is still working (not finished and not abandoned long ago). */
export function isActive(job: ScanJob | null, now: number = Date.now()): job is ScanJob {
  return !!job && job.phase !== "done" && now - job.createdAt < 6 * 3600 * 1000;
}

/** The day tag this job's buttons carry (fixed at creation; see ScanJob). */
export function jobFeedbackTag(job: ScanJob): string {
  return job.feedbackTag || dayTag();
}

function feedbackRecords(papers: CompactPaper[]) {
  return papers.map(p => ({
    code: shortCode(p.id),
    id: p.id,
    title: p.title,
    score: p.score ?? 0,
    decision: p.decision ?? "unknown",
    matchedGroups: p.matchedGroups || [],
    url: p.url,
  }));
}

// ── Planning ────────────────────────────────────────────────────────────────

export function planSteps(
  chunks: string[][],
  categories: string[],
  fromDate: string,
  toDate: string,
  opts: { semanticScholar: boolean }
): FetchStep[] {
  const steps: FetchStep[] = [];
  const n = chunks.length;
  // Same page budget as before: the first chunk (with the field's arXiv categories)
  // gets most of the pages.
  const otherPages = n >= 3 ? 1 : 2;
  const firstPages = n <= 1 ? ARXIV_MAX_PAGES : Math.max(1, ARXIV_MAX_PAGES - otherPages * (n - 1));
  const base = { fromDate, toDate, maxResults: 200 };
  if (SOURCES.crossref.enabled) {
    chunks.forEach((chunk, i) => steps.push({ source: "Crossref", chunk: i, opts: { ...base, keywords: chunk, categories: [] } }));
  }
  if (SOURCES.arxiv.enabled) {
    chunks.forEach((chunk, i) => {
      const pages = i === 0 ? firstPages : otherPages;
      for (let p = 0; p < pages; p++) {
        steps.push({
          source: "arXiv",
          chunk: i,
          opts: { ...base, keywords: chunk, categories: i === 0 ? categories : [], maxPages: 1, startPage: p },
        });
      }
    });
  }
  if (opts.semanticScholar && SOURCES.semantic_scholar.enabled && chunks[0]) {
    steps.push({ source: "Semantic Scholar", chunk: 0, opts: { ...base, keywords: chunks[0], categories: [] } });
  }
  return steps;
}

export type StartResult =
  | { status: "started"; job: ScanJob }
  | { status: "running"; job: ScanJob }
  | { status: "no_topics" }
  | { status: "no_target" };

/** Queue a scan. Cheap: a few KV reads and one write, no source requests. */
export async function startScanJob(
  env: Env,
  kind: "manual" | "scheduled",
  opts: { reportChatId?: number | string | null; maxPapers?: number; now?: number } = {}
): Promise<StartResult> {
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
  const fromDate = new Date(now - QUERY_WINDOW_HOURS * 3600 * 1000).toISOString();
  const steps = planSteps(plan.chunks, plan.categories, fromDate, toDate, {
    semanticScholar: !!env.SEMANTIC_SCHOLAR_API_KEY,
  });
  const owner = operatorIds(env, settings.ownerId)[0] ?? null;
  const job: ScanJob = {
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
    nextQueryState: plan.nextState,
  };
  await saveJob(env, job);
  return { status: "started", job };
}

/** Sends per run are spread over several invocations, so "All" can mean more than before. */
export const MAX_PAPERS_PER_RUN = 50;

// ── Running ─────────────────────────────────────────────────────────────────

export interface RunBudget {
  /** Stop starting new work after this much wall time. */
  wallMs: number;
  /** Source requests per invocation (keeps CPU per invocation small). */
  maxFetchSteps: number;
  /** Per-request timeout and retries for source requests. */
  requestTimeoutMs: number;
  maxRetries: number;
  /** Webhook invocations: only quick Crossref steps, no sends. */
  interactive?: boolean;
  /** External subrequests this invocation may still make (free plan: 50 in total). */
  subrequests: number;
  /** Close (and report) a job older than this. */
  watchdogMs?: number;
}

/** Inside the webhook's waitUntil (cancelled 30 s after the response). */
export const WEBHOOK_BUDGET: RunBudget = { wallMs: 8000, maxFetchSteps: 1, requestTimeoutMs: 12000, maxRetries: 0, interactive: true, subrequests: 4 };
/** Every-minute cron: up to 15 min wall time; two requests per tick keep CPU per invocation low. */
export const CRON_BUDGET: RunBudget = { wallMs: 120000, maxFetchSteps: 2, requestTimeoutMs: 25000, maxRetries: 1, subrequests: 40, watchdogMs: 30 * 60 * 1000 };
/** Slow cron (an older 30-minute schedule): do more per tick, there's no next minute. */
export const SLOW_CRON_BUDGET: RunBudget = { wallMs: 600000, maxFetchSteps: 12, requestTimeoutMs: 25000, maxRetries: 1, subrequests: 40, watchdogMs: 3 * 3600 * 1000 };

/** Abandon a job that hasn't finished after this long (it is reported, never silent). */
export const WATCHDOG_FAST_MS = 30 * 60 * 1000;

export type FetcherMap = Record<SourceName, (o: FetchOptions, logger: any, apiKey?: string) => Promise<SourceResult>>;
const DEFAULT_FETCHERS: FetcherMap = {
  Crossref: fetchFromCrossref,
  arXiv: fetchFromArxiv,
  "Semantic Scholar": fetchFromSemanticScholar,
};

export interface RunResult {
  ran: boolean;
  finished: boolean;
  fetchSteps: number;
  sends: number;
}

/**
 * Advance the current job as far as the budget allows. Safe to call from anywhere and
 * at any time: it does nothing without an active, unlocked job.
 */
export async function runScanSteps(
  env: Env,
  logger: Logger,
  budget: RunBudget,
  deps: { fetchers?: FetcherMap; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<RunResult> {
  const clock = deps.now ?? Date.now;
  const nap = deps.sleep ?? sleep;
  const fetchers = deps.fetchers ?? DEFAULT_FETCHERS;
  const started = clock();
  const result: RunResult = { ran: false, finished: false, fetchSteps: 0, sends: 0 };
  let subrequests = budget.subrequests;

  const job = await loadJob(env);
  if (!job || job.phase === "done") return result;
  if (job.lockUntil > started) return result;

  // Watchdog: report and stop a job that has been going far too long.
  if (budget.watchdogMs && started - job.createdAt > budget.watchdogMs) {
    job.errors.push(`Stopped after ${Math.round((started - job.createdAt) / 60000)} minutes without finishing`);
    await finalize(env, job, logger, { stoppedEarly: true }, () => saveJob(env, job, clock, nap));
    return { ...result, ran: true, finished: true };
  }

  result.ran = true;
  const save = () => saveJob(env, job, clock, nap);
  const lock = (ms: number) => { job.lockUntil = clock() + ms; };
  const elapsed = () => clock() - started;

  try {
    while (true) {
      if (job.phase === "fetch") {
        if (job.next >= job.steps.length) {
          await prepareSend(env, job, logger);
          lock(30000);
          await save();
          continue;
        }
        const step = job.steps[job.next];
        if (step.source === "arXiv" && job.exhaustedChunks.includes(step.chunk)) {
          job.next++;
          continue;
        }
        // A put-off request (they sit at the end): wait for a later tick.
        if (step.notBefore && clock() < step.notBefore) break;
        if (budget.interactive && step.source !== "Crossref") break;
        if (result.fetchSteps >= budget.maxFetchSteps) break;
        // Start another request only if even its slowest outcome fits the wall budget.
        if (result.fetchSteps > 0 && elapsed() + budget.requestTimeoutMs * (budget.maxRetries + 1) > budget.wallMs) break;
        if (subrequests < budget.maxRetries + 1) break;

        if (job.tries >= MAX_STEP_TRIES) {
          // This request kept stopping the bot before it finished: skip it.
          job.errors.push(`${step.source} request ${job.next + 1} was skipped: it stopped twice before finishing`);
          noteSource(job, step.source).errors.push("skipped after two tries");
          job.next++;
          job.tries = 0;
          await save();
          continue;
        }

        // arXiv asks for one request every 3 seconds.
        if (step.source === "arXiv" && job.lastArxivAt) {
          const wait = ARXIV_POLITE_DELAY_MS - (clock() - job.lastArxivAt);
          if (wait > 0) await nap(wait);
        }

        // Mark the attempt first, so a killed invocation is detected next time.
        job.tries++;
        lock(budget.requestTimeoutMs * (budget.maxRetries + 1) + 20000);
        await save();

        (logger as any).requestTimeoutMs = budget.requestTimeoutMs;
        (logger as any).maxRetries = budget.maxRetries;
        (logger as any).deadlineAt = undefined;
        const apiKey = step.source === "Semantic Scholar" ? env.SEMANTIC_SCHOLAR_API_KEY : undefined;
        subrequests -= budget.maxRetries + 1;
        result.fetchSteps++;
        let res: SourceResult;
        try {
          res = await fetchers[step.source](step.opts, logger, apiKey);
        } catch (e) {
          const msg = String(e);
          const why = (logger as any).lastFetchError;
          const retryable = /failed after retries/i.test(msg);
          res = { source: step.source, papers: [], errors: [`${step.source} failed: ${msg}${retryable && why ? ` (${why})` : ""}`], retryable };
        }
        (logger as any).lastFetchError = undefined;
        if (step.source === "arXiv") job.lastArxivAt = clock();
        const deferrals = step.deferrals ?? 0;
        if (res.retryable && res.papers.length === 0 && deferrals < DEFER_DELAYS_MS.length) {
          // Passing failure: try this request again in a few minutes, at the end of the list.
          logger.warn(`${step.source} request ${job.next + 1} failed for now; trying again in ${DEFER_DELAYS_MS[deferrals] / 60000} min`);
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
        const remaining = job.queue.filter(id => !job.sent.includes(id));
        if (remaining.length === 0) {
          if (subrequests < 1) break;
          await finalize(env, job, logger, {}, save);
          result.finished = true;
          return result;
        }
        if (job.tries >= MAX_STEP_TRIES + 1) {
          job.errors.push(`Stopped sending after repeated interruptions; ${remaining.length} paper(s) not delivered`);
          job.queue = job.queue.filter(id => job.sent.includes(id));
          job.tries = 0;
          await save();
          continue;
        }
        // Keep a few subrequests spare (a rate-limited send retries once; the report).
        const room = Math.min(SENDS_PER_INVOCATION - result.sends, subrequests - 4);
        if (room < 1 || elapsed() > budget.wallMs) break;
        job.tries++;
        lock(120000);
        await save();

        // Last-moment ledger check: never send a paper twice, even if a step repeats.
        // Papers (not bare ids) so legacy versioned arXiv keys are checked too.
        const batch = remaining.slice(0, room);
        const batchDelivered: CompactPaper[] = [];
        const already = await batchIsPaperSent(env, batch.map(id => job.accepted.find(p => p.id === id) ?? id));
        for (const id of batch) {
          if (already.get(id)) {
            job.sent.push(id);
            continue;
          }
          const paper = job.accepted.find(p => p.id === id);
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
            }
            else job.failed++;
          } catch (e) {
            job.failed++;
            job.errors.push(`Failed to send "${paper.title.slice(0, 60)}": ${e}`);
          }
          job.sent.push(id);
          await nap(SEND_GAP_MS);
        }
        // Save this batch's 👍/👎 button map now, not only at finalize: a tap
        // during a long delivery must resolve. saveFeedbackMap merges, so
        // earlier same-day runs keep their buttons.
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
    // Anything unexpected: tell the owner now rather than leaving them waiting.
    logger.error(`scan job failed: ${e}`);
    job.errors.push(`Unexpected error: ${e}`);
    await finalize(env, job, logger, { stoppedEarly: true }, save).catch(err => logger.error(`report failed: ${err}`));
    return { ...result, finished: true };
  }

  job.lockUntil = 0;
  await save();
  return result;
}

function noteSource(job: ScanJob, source: string) {
  if (!job.perSource[source]) job.perSource[source] = { found: 0, errors: [], requests: 0 };
  return job.perSource[source];
}

function compact(p: ScoredPaper): CompactPaper {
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
    reason: p.reason,
  };
}

/** Score one request's papers and keep only what can still matter. */
async function absorb(env: Env, job: ScanJob, step: FetchStep, res: SourceResult, logger: Logger): Promise<void> {
  const stat = noteSource(job, step.source);
  stat.requests++;
  stat.found += res.papers.length;
  stat.errors.push(...res.errors);
  job.errors.push(...res.errors.map(e => `${step.source}: ${e}`));
  job.found += res.papers.length;
  if (step.source === "arXiv" && res.exhausted && !job.exhaustedChunks.includes(step.chunk)) job.exhaustedChunks.push(step.chunk);

  const seen = new Set(job.seen);
  const fresh = res.papers.filter(p => {
    // One paper can arrive under several ids (doi:… from Crossref/Semantic
    // Scholar, arxiv:… from arXiv): remember every alias, not just p.id.
    const aliases = [p.id];
    if (p.doi) aliases.push(`doi:${p.doi.toLowerCase()}`);
    if (p.arxivId) aliases.push(`arxiv:${normalizeArxivId(p.arxivId)}`);
    if (aliases.some(a => seen.has(a))) return false;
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
  for (const p of fresh) {
    const scored = scorePaper(p, compiled);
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
        arxivId: scored.arxivId,
      } as ReviewEntry);
    }
  }
  job.accepted = sortByScoreThenDate(job.accepted).slice(0, ACCEPTED_CAP);
  job.review = job.review.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, REVIEW_CAP);
  logger.info(`scan job ${job.id}: ${step.source} chunk ${step.chunk + 1} → ${res.papers.length} papers, ${job.accepted.length} accepted so far`);
}

export function sortByScoreThenDate<T extends { score?: number; publishedAt: string; indexedAt?: string }>(papers: T[]): T[] {
  return [...papers].sort((a, b) => {
    const byScore = (b.score ?? 0) - (a.score ?? 0);
    if (Math.abs(byScore) > 0.001) return byScore;
    return new Date(b.indexedAt || b.publishedAt).getTime() - new Date(a.indexedAt || a.publishedAt).getTime();
  });
}

/** Fetching is done: decide what to send. */
async function prepareSend(env: Env, job: ScanJob, logger: Logger): Promise<void> {
  await saveReviewList(env, job.review.slice(0, REVIEW_LIST_CAP));
  const cutoff = Date.now() - FRESHNESS_HOURS * 3600 * 1000;
  // Freshness on indexedAt when the source gives one (Crossref created date):
  // a just-deposited paper with a month-only publication date is new, even
  // though its displayed date reads as the 1st of the month.
  const candidatePapers = job.accepted.filter(p => new Date(p.indexedAt || p.publishedAt).getTime() >= cutoff);
  const candidates = candidatePapers.map(p => p.id);
  const sentMap = candidates.length ? await batchIsPaperSent(env, candidatePapers) : new Map<string, boolean>();
  const unsent = candidates.filter(id => !sentMap.get(id));
  job.newCount = unsent.length;
  job.queue = unsent.slice(0, job.maxPapers);
  job.phase = "send";
  job.tries = 0;
  logger.info(`scan job ${job.id}: fetching done, ${job.accepted.length} accepted, ${job.newCount} new, sending ${job.queue.length}`);
}

/** Save run records, send the report, close the job. */
async function finalize(
  env: Env,
  job: ScanJob,
  logger: Logger,
  opts: { stoppedEarly?: boolean },
  save: () => Promise<void>
): Promise<void> {
  const delivered = job.accepted.filter(p => job.sent.includes(p.id));
  const deliveredCount = delivered.length;
  if (delivered.length) {
    // Final merge under the job's fixed tag (batches already saved theirs;
    // this also covers papers delivered before v1.6.0's incremental save).
    await saveFeedbackMap(env, jobFeedbackTag(job), feedbackRecords(delivered));
  }
  const statuses: SourceRunStatus[] = Object.entries(job.perSource).map(([source, s]) => ({
    source,
    papersFound: s.found,
    papersNew: 0,
    errors: s.errors,
    skipped: s.skipped,
    timestamp: new Date().toISOString(),
  }));
  const lastRun: LastRunData = {
    runTime: new Date(job.createdAt).toISOString(),
    totalPapersFound: job.found,
    totalPapersAccepted: job.accepted.length,
    decisions: job.decisions,
    totalPapersNew: job.newCount,
    totalSent: deliveredCount,
    totalFailed: job.failed,
    sources: statuses,
    papers: job.accepted,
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
    sources: statuses.map(s => ({ source: s.source, found: s.papersFound, skipped: s.skipped, errorCount: s.errors.length })),
    reviewTitles: job.review.slice(0, REVIEW_LIST_CAP).map(e => e.title),
    newestBySource: job.newestBySource,
  });
  await saveLastRunStatus(env, statuses);
  if (job.phase !== "fetch" || job.next >= job.steps.length) await saveQueryState(env, job.nextQueryState);

  job.phase = "done";
  job.lockUntil = 0;
  await save();

  // Remember this run for /stats (last 30 runs), then report. With papers
  // delivered: silent histogram picture, then the rich digest as the sounding
  // report; any failure falls back to the plain text report.
  const venues = countBy(delivered, venueLabel);
  let runsKept = 0;
  try {
    runsKept = (await recordRunStat(env, {
      at: new Date().toISOString(),
      checked: job.found,
      matched: job.accepted.length,
      delivered: deliveredCount,
      venues,
      sources: countBy(delivered, p => p.source),
    })).length;
  } catch (e) {
    logger.warn(`scan job: could not record run stats: ${e}`);
  }
  if (job.reportChatId !== null && job.reportChatId !== undefined) {
    const text = formatReport(job, deliveredCount, !!opts.stoppedEarly, runsKept);
    let sent = false;
    if (deliveredCount > 0) {
      // The histogram picture goes silently; the rich digest below is the one
      // sounding message of the delivery. Its caption stays short — the
      // funnel and the papers themselves are in the digest.
      try {
        const png = await renderHistogramPng({
          title: "Where this run's papers came from",
          subtitle: `${deliveredCount} paper${deliveredCount === 1 ? "" : "s"} delivered - checked ${job.found}, matched ${job.accepted.length}`,
          venues: Object.entries(venues).sort((a, b) => b[1] - a[1]),
        });
        const caption = `\u{1F4CA} Where this run's papers came from — checked ${job.found} \u2192 matched ${job.accepted.length} \u2192 <b>${deliveredCount} delivered</b>.` +
          (runsKept > 0 ? ` <i>Run ${runsKept} of the last ${STATS_KEEP_RUNS} kept \u2014 /stats shows all of them.</i>` : "");
        await sendTelegramPhoto(env.TELEGRAM_BOT_TOKEN, job.reportChatId, png, caption, { silent: true });
      } catch (e) {
        logger.warn(`scan job: histogram failed (digest still goes): ${e}`);
      }
      // Rich digest: every delivered paper on one readable page in the chat,
      // abstracts collapsible. Only the last part makes a sound. If Telegram
      // rejects the rich format, fall back to the plain text report below.
      const notes: string[] = [];
      if (opts.stoppedEarly) notes.push("⚠️ The scan stopped early; these papers were delivered before it stopped.");
      if (job.newCount > job.queue.length) notes.push(`${job.newCount - job.queue.length} more will come with the next delivery (papers per delivery: ${job.maxPapers}).`);
      if (job.errors.length) notes.push(`Problems: ${job.errors.slice(0, 3).join("; ")}${job.errors.length > 3 ? `; …and ${job.errors.length - 3} more` : ""}`);
      const parts = buildRichDigest({
        date: new Date(job.createdAt).toISOString().slice(0, 10),
        checked: job.found,
        matched: job.accepted.length,
        notSentBefore: job.newCount,
        papers: delivered,
        notes,
      });
      let partsSent = 0;
      for (let i = 0; i < parts.length; i++) {
        const r = await sendTelegramRichMessage(env.TELEGRAM_BOT_TOKEN, job.reportChatId, parts[i], logger, {
          silent: i < parts.length - 1,
        });
        if (!r.ok) {
          logger.warn(`scan job: rich digest part ${i + 1}/${parts.length} failed: ${r.description}`);
          break;
        }
        partsSent++;
      }
      sent = partsSent === parts.length;
      if (!sent && partsSent > 0) {
        // Part of the digest arrived; say so plainly instead of repeating it.
        const r = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, job.reportChatId,
          `⚠️ The digest above is incomplete (${partsSent} of ${parts.length} parts). All ${deliveredCount} papers were still delivered as individual posts.`, logger);
        sent = !!r?.ok;
      }
    }
    if (!sent) {
      const r = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, job.reportChatId, text, logger);
      if (!r?.ok) logger.warn("scan job: the report could not be sent");
    }
  }
  logger.info(`scan job ${job.id} finished: found=${job.found} accepted=${job.accepted.length} new=${job.newCount} sent=${deliveredCount}`);
}

export function formatReport(job: ScanJob, delivered: number, stoppedEarly: boolean, runsKept = 0): string {
  const minutes = Math.max(1, Math.round((Date.now() - job.createdAt) / 60000));
  const where = job.target.kind === "channel" && !job.target.fallback ? " to your channel" : "";
  let head: string;
  if (stoppedEarly) {
    head = delivered > 0
      ? `\u26A0\uFE0F <b>Scan stopped early</b> — delivered ${delivered} new paper${delivered === 1 ? "" : "s"}${where} before it stopped.`
      : "\u274C <b>The scan couldn't finish.</b>";
  } else if (delivered > 0) {
    head = job.kind === "scheduled"
      ? `\u{1F4EC} That's all for now: <b>${delivered}</b> new paper${delivered === 1 ? "" : "s"}${where}.`
      : `\u2705 <b>Scan finished</b> — found <b>${delivered}</b> new paper${delivered === 1 ? "" : "s"}${where}.`;
  } else {
    head = job.kind === "scheduled"
      ? "\u{1F4ED} No new papers matched your topics this time."
      : "\u{1F4ED} <b>Scan finished</b> — no new papers matched your topics.";
  }

  const lines = [head, ""];
  lines.push(`Checked ${job.found} papers from the last 7 days \u2192 ${job.accepted.length} matched your topics \u2192 ${job.newCount} not sent before \u2192 <b>${delivered} delivered</b>.`);
  if (runsKept > 0) lines.push(`<i>Run ${runsKept} of the last ${STATS_KEEP_RUNS} kept \u2014 /stats shows the venue histogram for all of them.</i>`);
  if (job.newCount > job.queue.length) lines.push(`${job.newCount - job.queue.length} more will come with the next delivery (papers per delivery: ${job.maxPapers}).`);
  const per = Object.entries(job.perSource).map(([s, v]) => `${escapeHtml(s)} ${v.found}${v.errors.length ? ` (${v.errors.length} problem${v.errors.length === 1 ? "" : "s"})` : ""}`);
  if (per.length) lines.push(`Sources: ${per.join(" · ")}`);
  lines.push(`Took about ${minutes} min.`);
  if (delivered === 0 && !stoppedEarly && job.accepted.length === 0) {
    lines.push("", "<i>Tip: add your own keywords — /export, edit the file, send it back.</i>");
  }
  if (job.errors.length) {
    const shown = job.errors.slice(0, 6).map(e => `\u2022 ${escapeHtml(e.slice(0, 200))}`);
    if (job.errors.length > 6) shown.push(`\u2022 …and ${job.errors.length - 6} more`);
    lines.push("", "<b>Problems:</b>", ...shown);
  }
  return lines.join("\n");
}
