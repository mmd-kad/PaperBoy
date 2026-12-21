// Main Cloudflare Worker entry point for Paperboy

import { Env, ScheduledEvent } from "./types";
import { loadSettings, isDue, isDueHour, isUpdateCheckTick, SCHEDULE_GUARD_KEY, operatorIds } from "./services/settings";
import { handleSetupPage } from "./handlers/setup";
import { needsInstall, installPage, handleInstallPost } from "./handlers/install";
import { checkPendingUpdate, notifyIfUpdateAvailable } from "./handlers/update_ui";
import { VERSION } from "./version";
import { createLogger, verifyRunToken, verifyWebhookRequest } from "./utils/helpers";
import { handleTelegramUpdate, setBotCommands, botCommandList, ScanStarter } from "./handlers/telegram";
import { SCHEDULED_MAX_PAPERS } from "../config/keywords";
import {
  startScanJob,
  runScanSteps,
  loadJob,
  isActive,
  WEBHOOK_BUDGET,
  CRON_BUDGET,
  SLOW_CRON_BUDGET,
} from "./services/scan_job";
import { ensureMinuteSchedule, INSTALL_CRON as MINUTE_CRON } from "./services/cf_install";
import { loadCfConnection } from "./services/cf_update";
import type { ExecutionContext } from "@cloudflare/workers-types";

/** Bots updated from 1.4.0 still have the 30-minute trigger: switch it once. */
async function ensureMinuteCron(env: Env, logger: ReturnType<typeof createLogger>): Promise<void> {
  const r = await ensureMinuteSchedule(env.PAPER_KV, () => loadCfConnection(env));
  if (r === "set") logger.info("cron trigger switched to every minute");
  else if (r === "failed") logger.warn("could not switch the cron trigger to every minute (will retry in an hour)");
}

/** The scan started from the webhook: queue a job and do one quick step now. */
function webhookScanStarter(env: Env, logger: ReturnType<typeof createLogger>, ctx: ExecutionContext): ScanStarter {
  return async (chatId: number) => {
    const settings = await loadSettings(env);
    const r = await startScanJob(env, "manual", { reportChatId: chatId, maxPapers: scheduledMaxPapers(settings) });
    if (r.status === "started") {
      // One Crossref request fits easily inside waitUntil's 30 s; the cron does the rest.
      ctx.waitUntil(runScanSteps(env, logger, WEBHOOK_BUDGET).catch(e => logger.warn(`scan step failed: ${e}`)));
    }
    return r.status;
  };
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
      // HTTP invocations have no wall-time limit while the client stays connected, so
      // the whole job can run here (the cron would pick up anything left over).
      const settings = await loadSettings(env);
      const started = await startScanJob(env, "manual", { maxPapers: scheduledMaxPapers(settings) });
      const run = started.status === "started" || started.status === "running"
        ? await runScanSteps(env, logger, { ...SLOW_CRON_BUDGET, maxFetchSteps: 20 })
        : null;
      return new Response(JSON.stringify({ status: started.status, run }), {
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
      const settings = await loadSettings(env);
      const started = await startScanJob(env, "scheduled", { maxPapers: scheduledMaxPapers(settings) });
      const run = started.status === "started" || started.status === "running"
        ? await runScanSteps(env, logger, { ...SLOW_CRON_BUDGET, maxFetchSteps: 20 })
        : null;
      return new Response(JSON.stringify({ status: started.status, run }), {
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
      // Old schedules (every 30 minutes) are switched to every minute once.
      ctx.waitUntil(ensureMinuteCron(env, logger).catch(e => logger.warn(`cron check failed: ${e}`)));
      ctx.waitUntil(handleTelegramUpdate(env, update, logger, webhookScanStarter(env, logger, ctx)));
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
  // The cron fires every minute (older installs: every 30 minutes); deliveries run at the owner's chosen local
  // times (every day, twice a day or weekly; see /settings). A tick that is not due
  // costs one KV read.
  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (needsInstall(env) || !env.PAPER_KV) return;
    const logger = createLogger(env);
    await checkPendingUpdate(env, logger).catch(e => logger.warn(`pending-update check failed: ${e}`));
    await ensureMinuteCron(env, logger).catch(e => logger.warn(`cron check failed: ${e}`));
    // Every-minute trigger: a few requests per tick. An older 30-minute trigger: do
    // more per tick, because the next one is half an hour away.
    const fast = (event as any).cron === MINUTE_CRON;
    const budget = fast ? CRON_BUDGET : SLOW_CRON_BUDGET;

    // 1. A scan is in progress: continue it. Deliveries wait until it's done.
    const job = await loadJob(env);
    if (isActive(job, event.scheduledTime)) {
      await runScanSteps(env, logger, budget);
      return;
    }

    // 2. Is a delivery due? (One KV read when it isn't.)
    const settings = await loadSettings(env);
    if (!isDueHour(event.scheduledTime, settings)) {
      // Once an hour in the daytime: tell the owner about a new version (once per version).
      if (isUpdateCheckTick(event.scheduledTime, settings, fast)) {
        await notifyIfUpdateAvailable(env, operatorIds(env, settings.ownerId)[0], logger)
          .catch(e => logger.warn(`update check failed: ${e}`));
      }
      return;
    }
    const lastRunDate = await env.PAPER_KV.get(SCHEDULE_GUARD_KEY);
    const { due, localDate } = isDue(event.scheduledTime, settings, lastRunDate);
    if (!due) return;
    // Mark the slot first, so an overlapping tick cannot start a second run.
    await env.PAPER_KV.put(SCHEDULE_GUARD_KEY, localDate, { expirationTtl: 9 * 86400 });
    const started = await startScanJob(env, "scheduled", { maxPapers: scheduledMaxPapers(settings) });
    if (started.status === "started") {
      await runScanSteps(env, logger, budget);
    } else {
      logger.warn(`scheduled delivery skipped: ${started.status}`);
    }
    // Once per delivery: one request to see whether a new version exists.
    const ownerChat = operatorIds(env, settings.ownerId)[0];
    await notifyIfUpdateAvailable(env, ownerChat, logger).catch(e => logger.warn(`update check failed: ${e}`));
  },
};
