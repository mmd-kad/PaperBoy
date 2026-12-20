// Main Cloudflare Worker entry point for Paperboy

import { Env, Paper, SourceResult, ScheduledEvent, SourceRunStatus, LastRunData } from "./types";
import { fetchFromArxiv } from "./services/arxiv";
import { fetchFromOpenAlex } from "./services/openalex";
import { fetchFromSemanticScholar } from "./services/semantic_scholar";
import { fetchFromCrossref } from "./services/crossref";
import { fetchFromIEEE } from "./services/ieee";
import { loadTaxonomy, anchorTermCount } from "./services/taxonomy";
import { buildFetchPlan, loadQueryState, saveQueryState } from "./services/query";
import {
  loadSettings,
  resolveDeliveryTarget,
  isDue,
  isDueHour,
  SCHEDULE_GUARD_KEY,
  operatorIds,
} from "./services/settings";
import { categoryPolicyFor } from "../config/presets";
import { handleSetupPage } from "./handlers/setup";
import { needsInstall, installPage, handleInstallPost } from "./handlers/install";
import { checkPendingUpdate, notifyIfUpdateAvailable } from "./handlers/update_ui";
import { VERSION } from "./version";
import { compileTaxonomy, scorePaper, countDecisions, isSendable } from "./services/relevance";
import {
  saveReviewList,
  saveRunLog,
  saveFeedbackMap,
  shortCode,
  dayTag,
  ReviewEntry,
} from "./services/history";
import {
  isPaperSent,
  markPaperSent,
  batchIsPaperSent,
  batchMarkPaperSent,
  createLogger,
  formatPaperMessage,
  verifyRunToken,
  verifyWebhookRequest,
  saveLastRun,
  saveLastRunStatus,
  sleep,
} from "./utils/helpers";
import { handleTelegramUpdate, setBotCommands, botCommandList, sendPaperToChats } from "./handlers/telegram";
import {
  SOURCES,
  FRESHNESS_HOURS,
  QUERY_WINDOW_HOURS,
  KV_KEY_PREFIX,
  KV_TTL_DAYS,
  MAX_RETRIES,
  SOURCE_DELAY_MS,
  SCHEDULED_MAX_PAPERS,
  MANUAL_MAX_PAPERS,
  MANUAL_RUN_BUDGET_MS,
  MAX_SCORED_PAPERS,
  REVIEW_LIST_CAP,
  ARXIV_MAX_PAGES,
} from "../config/keywords";
import type { ExecutionContext } from "@cloudflare/workers-types";

interface FetchResult {
  totalSent: number;
  totalFailed: number;
  errors: string[];
  papersFound: number;
  papersAccepted: number;
  papersNew: number;
  decisions: Record<string, number>;
  allPapers: Paper[];  // All papers from this run (for /recent)
  sourceStatuses: SourceRunStatus[];
}

// Deduplicate papers across sources by ID
function deduplicatePapers(papers: Paper[]): Paper[] {
  const seen = new Set<string>();
  const unique: Paper[] = [];

  for (const paper of papers) {
    if (!seen.has(paper.id)) {
      seen.add(paper.id);
      unique.push(paper);
    }
  }

  return unique;
}

// Strongest match first, then newest publication date.
function sortByScoreThenDate(papers: Paper[]): Paper[] {
  return [...papers].sort((a, b) => {
    const byScore = (b.score ?? 0) - (a.score ?? 0);
    if (Math.abs(byScore) > 0.001) return byScore;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });
}

// Fetch from a single source with retry logic
async function fetchSource(
  name: string,
  fetcher: (options: any, logger: any, apiKey?: string) => Promise<SourceResult>,
  fetchOptions: any,
  logger: ReturnType<typeof createLogger>,
  apiKey?: string
): Promise<{ name: string; result: SourceResult }> {
  const startTime = Date.now();
  logger.info(`Starting fetch from ${name}...`);

  const result = await fetcher(fetchOptions, logger, apiKey);

  const duration = Date.now() - startTime;
  logger.info(`${name} completed in ${duration}ms: ${result.papers.length} papers, ${result.errors.length} errors`);

  return { name, result };
}

// Main fetch and send logic
async function fetchAndSendPapers(
  env: Env,
  logger: ReturnType<typeof createLogger>,
  opts: { maxPapers?: number; budgetMs?: number; sourceDelayMs?: number } = {}
  ): Promise<FetchResult> {
  const runStartedAt = Date.now();
  // Split the manual budget: fetching may use at most 60% of it, leaving room for
  // the send loop and — most importantly — for the report to go out afterwards.
  // arXiv paging reads logger.deadlineAt to stop early rather than swallow the run.
  const fetchDeadline = opts.budgetMs ? runStartedAt + Math.floor(opts.budgetMs * 0.7) : undefined;

  // Any budgeted (i.e. HTTP-triggered) run uses one attempt per request with a 12s
  // cap, so a single slow arXiv page cannot consume the whole invocation.
  if (opts.budgetMs) {
    if ((logger as any).maxRetries === undefined) (logger as any).maxRetries = 1;
    if ((logger as any).requestTimeoutMs === undefined) (logger as any).requestTimeoutMs = 12000;
  }
  const allErrors: string[] = [];
  let totalSent = 0;
  let totalFailed = 0;
  let papersFound = 0;
  let papersNew = 0;
  let papersAccepted = 0;

  // Calculate date range
  const now = new Date();
  const toDate = now.toISOString();
  const fromDate = new Date(now.getTime() - QUERY_WINDOW_HOURS * 60 * 60 * 1000).toISOString();

  logger.info(`Fetching papers from ${fromDate} to ${toDate}`);

  // Settings decide the field (query terms + arXiv category gate) and where papers go.
  const settings = await loadSettings(env);
  const taxonomy = await loadTaxonomy(env);
  const target = resolveDeliveryTarget(settings, env);
  const emptyResult = (reason: string): FetchResult => ({
    totalSent: 0, totalFailed: 0, errors: [reason], papersFound: 0, papersAccepted: 0, papersNew: 0,
    decisions: { strong_accept: 0, accept: 0, review: 0, reject: 0 }, allPapers: [], sourceStatuses: [],
  });
  // Spend no subrequests when nothing could be delivered or matched.
  if (anchorTermCount(taxonomy) === 0) {
    logger.warn("No topics yet (blank taxonomy): skipping the run");
    return emptyResult("No topics yet: choose a field in /settings or import a taxonomy file");
  }
  if (!target) {
    logger.warn("No delivery target: claim the bot on /setup first");
    return emptyResult("No owner or channel yet: open /setup on the Worker and claim the bot");
  }
  const queryState = await loadQueryState(env);
  const plan = buildFetchPlan(taxonomy, settings.field, queryState);
  logger.info(
    `Field: ${settings.field || "rf (default)"} · ${plan.chunks.length} query chunk(s), ${plan.keywords.length} of ${plan.totalTerms} terms this run · ` +
    `${plan.categories.length} arXiv categories · delivering to ${target.kind}`
  );

  // One request per chunk per source (see services/query.ts for the budget).
  // arXiv: the first chunk carries the field's categories and gets most of the pages.
  const n = plan.chunks.length;
  const otherPages = n >= 3 ? 1 : 2;
  const firstPages = n <= 1 ? ARXIV_MAX_PAGES : Math.max(1, ARXIV_MAX_PAGES - otherPages * (n - 1));
  const optionsFor = (sourceName: string) =>
    plan.chunks
      .map((chunk, i) => ({
        keywords: chunk,
        categories: i === 0 ? plan.categories : [],
        fromDate,
        toDate,
        maxResults: 200,
        maxPages: i === 0 ? firstPages : otherPages,
      }))
      // Semantic Scholar is rate limited and IEEE/OpenAlex are single-request
      // sources: they get the priority chunk only.
      .slice(0, sourceName === "Crossref" || sourceName === "arXiv" ? n : 1);

  const allPapers: Paper[] = [];
  const sourceStatuses: SourceRunStatus[] = [];
  // Paper.source is the VENUE (journal name), not the API source, so the ceiling has to
  // be recorded here where the source name is actually known.
  const newestBySource: Record<string, string> = {};

  // Define sources to fetch sequentially
  // Order matters: Crossref is fast and reliable, arXiv pages can be slow. Fetching
  // Crossref first guarantees it is not dropped when arXiv eats the time budget.
  const sourcesToFetch = [
    { name: "Crossref", fetcher: fetchFromCrossref, enabled: SOURCES.crossref.enabled, apiKey: undefined },
    { name: "arXiv", fetcher: fetchFromArxiv, enabled: SOURCES.arxiv.enabled, apiKey: undefined },
    // IEEE is a single fast request; place it after arXiv so the two core
    // recency sources always run first. It is cut only if the budget is
    // already exhausted (a manual scan) - the daily cron always reaches it.
    { name: "IEEE", fetcher: fetchFromIEEE, enabled: SOURCES.ieee_xplore.enabled, apiKey: env.IEEE_API_KEY },
    { name: "Semantic Scholar", fetcher: fetchFromSemanticScholar, enabled: SOURCES.semantic_scholar.enabled, apiKey: env.SEMANTIC_SCHOLAR_API_KEY },
    { name: "OpenAlex", fetcher: fetchFromOpenAlex, enabled: SOURCES.openalex.enabled, apiKey: undefined },
  ];


  // Fetch from each source sequentially with delay between them
  for (let i = 0; i < sourcesToFetch.length; i++) {
    const source = sourcesToFetch[i];

    // Respect the manual-run budget while fetching, not only while sending:
    // a slow source must never be able to swallow the whole invocation.
    if (opts.budgetMs && Date.now() - runStartedAt > opts.budgetMs) {
      logger.warn(`Time budget reached — skipping ${source.name}`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "time budget reached",
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    if (!source.enabled) {
      logger.info(`${source.name} is disabled, skipping`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "disabled in config",
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    // Skip key-gated sources when no API key is configured — report a clean
    // skip so /status and /report distinguish "not configured" from "broken".
    if ((source.name === "Semantic Scholar" || source.name === "IEEE") && !source.apiKey) {
      logger.warn(`${source.name} skipped: no API key provided`);
      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [],
        skipped: "no API key",
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    try {
      const name = source.name;
      const result: SourceResult = { source: name, papers: [], errors: [] };
      const requests = optionsFor(name);
      for (let r = 0; r < requests.length; r++) {
        if (r > 0 && fetchDeadline && Date.now() > fetchDeadline) {
          result.errors.push(`skipped ${requests.length - r} query chunk(s): time budget`);
          break;
        }
        const part = await fetchSource(name, source.fetcher, requests[r], logger, source.apiKey);
        result.papers.push(...part.result.papers);
        result.errors.push(...part.result.errors);
      }

      papersFound += result.papers.length;
      allPapers.push(...result.papers);
      for (const paper of result.papers) {
        const seen = newestBySource[name];
        if (!seen || paper.publishedAt > seen) newestBySource[name] = paper.publishedAt;
      }
      allErrors.push(...result.errors.map(e => `${name}: ${e}`));

      sourceStatuses.push({
        source: name,
        papersFound: result.papers.length,
        papersNew: 0, // Will update after dedup/freshness filter
        errors: result.errors,
        timestamp: new Date().toISOString(),
      });

      logger.info(`${name} returned ${result.papers.length} papers from ${requests.length} request(s)`);

    } catch (e) {
      const errorMsg = `${source.name} fetch failed: ${e}`;
      allErrors.push(errorMsg);
      logger.error(errorMsg);

      sourceStatuses.push({
        source: source.name,
        papersFound: 0,
        papersNew: 0,
        errors: [String(e)],
        timestamp: new Date().toISOString(),
      });
    }

    // Delay between sources (except after the last one)
    if (i < sourcesToFetch.length - 1) {
      await sleep(opts.sourceDelayMs ?? SOURCE_DELAY_MS);
    }
  }

  // Advance the rotation and remember which terms exist, so terms added later are
  // searched first on the next run.
  await saveQueryState(env, plan.nextState);

  // Deduplicate across sources
  const uniquePapers = deduplicatePapers(allPapers);
  logger.info(`Total unique papers after deduplication: ${uniquePapers.length}`);

  // Relevance gate (docs/SELECTION.md). Runs before the KV/freshness filter so
  // off-topic papers never occupy a send slot or a KV write.
  (logger as any).deadlineAt = fetchDeadline;

  const compiled = compileTaxonomy(taxonomy, categoryPolicyFor(settings.field));
  const scoredPapers = uniquePapers.slice(0, MAX_SCORED_PAPERS).map(p => scorePaper(p, compiled));
  const decisions = countDecisions(scoredPapers);

  // Log every verdict — this is the Phase A observation data.
  for (const scored of scoredPapers) {
    logger.info(
      `[gate] ${scored.decision} ${scored.score.toFixed(1)} | ${scored.matchedGroups.join(",") || "-"} | ${scored.title.slice(0, 80)}`
    );
  }

  const acceptedPapers = scoredPapers.filter(isSendable);
  papersAccepted = acceptedPapers.length;

  // The review queue: a plausible match, but too weak to send.
  const reviewEntries: ReviewEntry[] = scoredPapers
    .filter(p => p.decision === "review")
    .map(p => ({
      id: p.id,
      title: p.title,
      score: p.score,
      matchedGroups: p.matchedGroups,
      reason: p.reason,
      url: p.url,
      publishedAt: p.publishedAt,
      abstract: p.abstract,
      authors: p.authors,
      journal: p.journal,
      doi: p.doi,
      arxivId: p.arxivId,
    }));
  await saveReviewList(env, reviewEntries);
  logger.info(
    `Relevance gate: ${scoredPapers.length} scored, ${papersAccepted} accepted ` +
    `(strong=${decisions.strong_accept}, accept=${decisions.accept}, review=${decisions.review}, reject=${decisions.reject})`
  );

  // Strongest match first; ties broken by publication date.
  const sortedPapers = sortByScoreThenDate(acceptedPapers);

  // Filter by freshness and check KV for already sent
  const freshnessCutoff = new Date(now.getTime() - FRESHNESS_HOURS * 60 * 60 * 1000);

  // Batch KV checks
  const paperIds = sortedPapers
    .filter(p => new Date(p.publishedAt) >= freshnessCutoff)
    .map(p => p.id);

  const sentMap = paperIds.length > 0 ? await batchIsPaperSent(env, paperIds) : new Map<string, boolean>();

  const papersToSend: Paper[] = [];
  for (const paper of sortedPapers) {
    const paperDate = new Date(paper.publishedAt);
    if (paperDate < freshnessCutoff) continue;

    if (sentMap.get(paper.id)) continue;

    papersToSend.push(paper);
  }

  papersNew = papersToSend.length;
  logger.info(`New accepted papers to send (within ${FRESHNESS_HOURS}h): ${papersNew}`);

  // Update source statuses with new paper counts
  for (const status of sourceStatuses) {
    // Approximate: count how many papers from this source are in papersToSend
    // This is a rough estimate since we deduplicated across sources
    status.papersNew = Math.min(status.papersFound, papersNew);
  }

  // Send papers to Telegram (limit to subrequest limit)
    if (papersToSend.length > 0) {
      const maxPapers = opts.maxPapers ?? SCHEDULED_MAX_PAPERS;
      const papersToSendNow = papersToSend.slice(0, maxPapers);

      if (papersToSend.length > maxPapers) {
              logger.warn(`Limiting to ${maxPapers} papers for this run (${papersToSend.length} total new papers; the rest go on the next run)`);
            }

    const sentPaperIds: string[] = [];

    for (const paper of papersToSendNow) {
      // Never overrun the invocation budget: an unfinished send loop is what left
      // /scan runs truncated with no report. Stop cleanly and report the remainder.
      if (opts.budgetMs && Date.now() - runStartedAt > opts.budgetMs) {
        logger.warn(`Time budget of ${opts.budgetMs}ms reached — stopping sends early`);
        allErrors.push("Stopped early to stay within the time budget; remaining papers will be sent on the next run");
        break;
      }

      try {
        const result = await sendPaperToChats(env, paper, logger, target);
        totalSent += result.sent;
        totalFailed += result.failed;

        if (result.sent > 0) {
          sentPaperIds.push(paper.id);
          logger.info(`Sent paper: ${paper.title} (${result.sent} targets)`);
        }
      } catch (e) {
        totalFailed++;
        allErrors.push(`Failed to send "${paper.title}": ${e}`);
        logger.error(`Failed to send paper: ${e}`);
      }
    }

    // One KV write mapping each thumbs-up/down button code back to its paper, so a
    // vote recorded days later still resolves to a title, score and group list.
    await saveFeedbackMap(
      env,
      dayTag(),
      papersToSendNow.map(p => ({
        code: shortCode(p.id),
        id: p.id,
        title: p.title,
        score: p.score ?? 0,
        decision: p.decision ?? "unknown",
        matchedGroups: p.matchedGroups || [],
        url: p.url,
      }))
    );

    // Batch mark as sent in KV
        if (sentPaperIds.length > 0) {
          await batchMarkPaperSent(env, sentPaperIds);
        }

        // Report the real shortfall (after the loop, not before it): the budget or the
        // per-run cap can stop us well short of what was queued.
        if (sentPaperIds.length < papersToSend.length) {
          allErrors.push(
            `Sent ${sentPaperIds.length} of ${papersToSend.length} new papers; the remaining ${papersToSend.length - sentPaperIds.length} will be sent on the next scheduled run`
          );
        }
      } else {
    logger.info("No new papers to send");
  }

  // Save last run data for /recent command
  const lastRunData: LastRunData = {
    runTime: now.toISOString(),
    totalPapersFound: papersFound,
    totalPapersAccepted: papersAccepted,
    decisions,
    totalPapersNew: papersNew,
    totalSent,
    totalFailed,
    sources: sourceStatuses,
    papers: acceptedPapers, // Only relevant papers, so /recent can't replay rejects
  };
  await saveLastRun(env, lastRunData);

  // Per-run decision log kept in KV: Worker Logs only retains ~3 days on the free
  // plan, so /report reads these back during the two-week review.
  await saveRunLog(env, {
    date: dayTag(),
    runTime: now.toISOString(),
    fetched: papersFound,
    accepted: papersAccepted,
    newCount: papersNew,
    sent: totalSent,
    decisions,
    sources: sourceStatuses.map(s => ({
      source: s.source,
      found: s.papersFound,
      skipped: s.skipped,
      errorCount: s.errors.length,
    })),
    reviewTitles: reviewEntries.slice(0, REVIEW_LIST_CAP).map(e => e.title),
    newestBySource,
  });
  await saveLastRunStatus(env, sourceStatuses);

  return { totalSent, totalFailed, errors: allErrors, papersFound, papersAccepted, papersNew, decisions, allPapers, sourceStatuses };
}

// Core cron logic, shared by the real cron trigger and the protected /run-cron test endpoint
async function runScheduledFetch(
  env: Env,
  scheduledTime: number,
  opts: { maxPapers?: number; budgetMs?: number; sourceDelayMs?: number } = {}
): Promise<FetchResult | null> {
  const logger = createLogger(env);
  logger.info(`Scheduled run triggered at ${new Date(scheduledTime).toISOString()}`);

  try {
    const result = await fetchAndSendPapers(env, logger, opts);
    logger.info(`Scheduled run complete: sent=${result.totalSent}, failed=${result.totalFailed}, found=${result.papersFound}, new=${result.papersNew}`);

    if (result.errors.length > 0) {
      logger.warn(`Errors: ${result.errors.join("; ")}`);
    }

    return result;
  } catch (e) {
    logger.error(`Scheduled run failed: ${e}`);
    return null;
  }
}

// HTTP handler for webhook and manual triggers
/** "Papers per delivery" from /settings (0 = all), never above the free-plan-safe cap. */
export function scheduledMaxPapers(settings: { maxPapers?: number }): number {
  return settings.maxPapers && settings.maxPapers > 0 ? Math.min(settings.maxPapers, SCHEDULED_MAX_PAPERS) : SCHEDULED_MAX_PAPERS;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const logger = createLogger(env);
    const url = new URL(request.url);

    // Not configured yet (code pasted into a fresh Worker): only the install form,
    // the health check and a 503 for everything else. No KV access in this mode.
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

    // Self-setup page: webhook + command menu + one-time claim link
    if (url.pathname === "/setup" && (request.method === "GET" || request.method === "HEAD")) {
      return handleSetupPage(request, env, logger);
    }

    // Republish the command menu (admin route; /setup does this too)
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

    // Health check
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({
        status: "ok",
        timestamp: new Date().toISOString(),
        version: VERSION
      }), { headers: { "Content-Type": "application/json" } });
    }

    // Manual fetch trigger via HTTP - requires X-Run-Token header
    if (url.pathname === "/fetch" && request.method === "POST") {
      if (!verifyRunToken(request, env)) {
        logger.warn("Unauthorized /fetch attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }

      logger.info("Manual fetch triggered via HTTP");
            const result = await fetchAndSendPapers(env, logger, {
                    maxPapers: MANUAL_MAX_PAPERS,
                    budgetMs: MANUAL_RUN_BUDGET_MS,
                    sourceDelayMs: 500,
                  });

      return new Response(JSON.stringify(result), {
        headers: { "Content-Type": "application/json" }
      });
    }

    // Protected cron-path test: runs the exact same code as the cron trigger.
    // Use this to verify the scheduled pipeline without waiting for 02:30 UTC.
    if (url.pathname === "/run-cron" && request.method === "POST") {
      if (!verifyRunToken(request, env)) {
        logger.warn("Unauthorized /run-cron attempt: invalid or missing X-Run-Token");
        return new Response("Unauthorized", { status: 401 });
      }

      logger.info("Scheduled pipeline triggered manually via /run-cron");
      // ?full=1 runs the CRON profile (no time budget, every source, up to the
      // scheduled send cap) so 02:30 behaviour can be exercised on demand.
      // Without it the run is budget-limited like any other HTTP invocation.
      const full = url.searchParams.get("full") === "1";
      const result = await runScheduledFetch(
        env,
        Date.now(),
        full ? {} : { budgetMs: MANUAL_RUN_BUDGET_MS, sourceDelayMs: 500 }
      );

      return new Response(JSON.stringify({ status: result ? "completed" : "failed", result }), {
        headers: { "Content-Type": "application/json" }
      });
    }

    // Telegram webhook - verify secret token
    if (url.pathname === "/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      // Verify webhook secret (explicit TELEGRAM_WEBHOOK_SECRET, or derived from the bot token)
      if (!(await verifyWebhookRequest(request, env))) {
        logger.warn("Invalid webhook secret token");
        return new Response("Unauthorized", { status: 401 });
      }

      // Read body FIRST before returning response
      const update = await request.json();
      // After a one-click update: confirm "now running vX" once (one KV read when idle).
      ctx.waitUntil(checkPendingUpdate(env, logger).catch(e => logger.warn(`pending-update check failed: ${e}`)));
      const promise = handleTelegramUpdate(env, update, logger, () =>
              fetchAndSendPapers(env, logger, {
                              maxPapers: MANUAL_MAX_PAPERS,
                              budgetMs: MANUAL_RUN_BUDGET_MS,
                              sourceDelayMs: 500,
                            })
            );
      ctx.waitUntil(promise);
      return new Response("OK");
    }

    // Default response: a small status page that points at /setup
    // Opening the Worker's address runs the same idempotent setup as /setup
    // (connects the webhook and shows the Open in Telegram button).
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) return handleSetupPage(request, env, logger);
    return new Response("Not found", { status: 404 });
  },

  // Cron trigger handler.
  // MUST be a property of this default export object. A separate top-level
  // `export async function scheduled(...)` is IGNORED whenever a default export
  // exists, and every cron firing then dies instantly with
  // "Handler does not export a scheduled() function" (0 subrequests, KV untouched).
  //
  // The cron fires every 30 minutes; deliveries run at the owner's chosen local
  // times (every day, twice a day or weekly; see /settings). A tick that is not due
  // costs one KV read.
  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (needsInstall(env) || !env.PAPER_KV) return;
    const logger = createLogger(env);
    await checkPendingUpdate(env, logger).catch(e => logger.warn(`pending-update check failed: ${e}`));
    const settings = await loadSettings(env);
    if (!isDueHour(event.scheduledTime, settings)) return;
    const lastRunDate = await env.PAPER_KV.get(SCHEDULE_GUARD_KEY);
    const { due, localDate } = isDue(event.scheduledTime, settings, lastRunDate);
    if (!due) return;
    // Mark the day first, so an overlapping tick cannot start a second run.
    await env.PAPER_KV.put(SCHEDULE_GUARD_KEY, localDate, { expirationTtl: 9 * 86400 });
    // "Papers per delivery" from /settings, never above the free-plan-safe cap.
    const maxPapers = scheduledMaxPapers(settings);
    await runScheduledFetch(env, event.scheduledTime, { maxPapers });
    // Once a day, after the digest: one request to see whether a new version exists.
    const ownerChat = operatorIds(env, settings.ownerId)[0];
    await notifyIfUpdateAvailable(env, ownerChat, logger).catch(e => logger.warn(`update check failed: ${e}`));
  },
};
