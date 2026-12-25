// Scans as resumable jobs: every step fits the free plan, a killed step resumes,
// and every job ends with a report.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index";
import {
  startScanJob,
  runScanSteps,
  loadJob,
  planSteps,
  SCAN_JOB_KEY,
  CRON_BUDGET,
  WEBHOOK_BUDGET,
  WATCHDOG_FAST_MS,
  DEFER_DELAYS_MS,
  FetcherMap,
  ScanJob,
} from "../src/services/scan_job";
import { applyPreset, handleTelegramUpdate } from "../src/handlers/telegram";
import { createLogger } from "../src/utils/helpers";
import { SCHEDULE_GUARD_KEY } from "../src/services/settings";
import { fakeEnv } from "./fakes";
import type { Paper, FetchOptions } from "../src/types";

const logger = createLogger({ LOG_LEVEL: "error" });
const noSleep = async () => {};

// Telegram is the only global fetch in these tests (sources are injected).
let tg: { method: string; body: any }[];
beforeEach(() => {
  tg = [];
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) throw new Error(`unexpected network call: ${u}`);
    const body = init?.body instanceof FormData
      ? { caption: String(init.body.get("caption") || ""), photo: init.body.get("photo"), disable_notification: init.body.get("disable_notification") }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method: u.split("/").pop()!, body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: tg.length } }), { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

/** A KV that counts operations (to check the per-invocation budget). */
function counting(env: any) {
  const kv = env.PAPER_KV;
  const ops = { n: 0 };
  for (const m of ["get", "put", "delete", "list"]) {
    const orig = kv[m].bind(kv);
    kv[m] = async (...a: any[]) => { ops.n++; return orig(...a); };
  }
  return ops;
}

const recent = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
function paper(i: number, source: string, matching = true): Paper {
  return {
    id: `${source.toLowerCase()}-${i}`,
    title: matching ? `Wideband Metasurface Antenna Design for THz Radar ${i}` : `Gut microbiome of mice ${i}`,
    abstract: matching
      ? "A metasurface antenna array for terahertz radar applications."
      : "We sequence the gut microbiome of laboratory mice.",
    authors: ["A. Author"],
    publishedAt: recent(10 + i),
    source,
    url: `https://example.org/${source}/${i}`,
  } as Paper;
}

/** Fake sources: Crossref returns `cr` papers per chunk, arXiv `ax` per page. */
function sources(opts: { cr?: number; ax?: number; matching?: boolean; calls?: string[]; hang?: () => boolean } = {}): FetcherMap {
  const calls = opts.calls ?? [];
  let n = 0;
  const make = (source: string, count: number) => async (o: FetchOptions) => {
    calls.push(`${source}:${o.startPage ?? 0}`);
    if (opts.hang?.()) throw new Error("simulated kill");
    const papers = Array.from({ length: count }, () => paper(n++, source, opts.matching ?? true));
    return { source, papers, errors: [], exhausted: source === "arXiv" ? count < 100 : undefined };
  };
  return {
    Crossref: make("Crossref", opts.cr ?? 3),
    arXiv: make("arXiv", opts.ax ?? 2),
    "Semantic Scholar": make("Semantic Scholar", 0),
  } as any;
}

async function owner(extra: object = {}) {
  const env = fakeEnv();
  await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "chat", ...extra }));
  // Default (RF) taxonomy is seeded on first read.
  return env;
}

/** Run cron-sized invocations until the job is done (like the every-minute trigger). */
async function drain(env: any, fetchers: FetcherMap, max = 40) {
  for (let i = 0; i < max; i++) {
    const job = await loadJob(env);
    if (!job || job.phase === "done") return i;
    await runScanSteps(env, logger, CRON_BUDGET, { fetchers, sleep: noSleep });
  }
  throw new Error("job did not finish");
}

const texts = () => tg.map(c => String(c.body.text ?? c.body.caption ?? c.body.rich_message?.markdown ?? ""));
const report = () => texts().find(t => /Scan finished|No new papers|couldn't finish|stopped early|That's all|Paperboy digest/.test(t));

describe("planning", () => {
  it("one source request per step; arXiv pages are separate steps", () => {
    const steps = planSteps([["a"], ["b"], ["c"]], ["eess.SP"], "f", "t", { semanticScholar: false });
    expect(steps.filter(s => s.source === "Crossref")).toHaveLength(3);
    const ax = steps.filter(s => s.source === "arXiv");
    expect(ax.every(s => s.opts.maxPages === 1)).toBe(true);
    expect(ax.map(s => s.opts.startPage)).toEqual([0, 1, 2, 0, 0]);
    expect(ax[0].opts.categories).toEqual(["eess.SP"]);
  });
});

describe("a scan job", () => {
  it("finishes with papers delivered and a report, each invocation inside the free-plan budget", async () => {
    const env = await owner();
    const ops = counting(env);
    const r = await startScanJob(env, "manual", { reportChatId: 42, maxPapers: 38 });
    expect(r.status).toBe("started");
    let maxSub = 0;
    for (let i = 0; i < 40; i++) {
      const job = await loadJob(env);
      if (!job || job.phase === "done") break;
      const before = { kv: ops.n, tg: tg.length };
      const calls: string[] = [];
      const res = await runScanSteps(env, logger, CRON_BUDGET, { fetchers: sources({ calls }), sleep: noSleep });
      const external = calls.length * (CRON_BUDGET.maxRetries + 1) + (tg.length - before.tg);
      maxSub = Math.max(maxSub, external);
      expect(external).toBeLessThanOrEqual(50); // free plan: 50 subrequests
      expect(ops.n - before.kv).toBeLessThan(1000); // KV: 1,000 per invocation
      expect(res.fetchSteps).toBeLessThanOrEqual(CRON_BUDGET.maxFetchSteps);
    }
    expect(maxSub).toBeGreaterThan(0);
    const papers = tg.filter(c => c.method === "sendMessage" && String(c.body.text).includes("Wideband"));
    expect(papers.length).toBeGreaterThan(0);
    expect(report()).toContain("Paperboy digest");
    expect(report()).toContain(`**${papers.length} new paper`);
    expect((await loadJob(env))!.phase).toBe("done");
  });

  it("papers arrive silently; only the final report makes a sound", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    await drain(env, sources({ cr: 3, ax: 0 }));
    const sends = tg.filter(c => c.method === "sendMessage");
    const papers = sends.filter(c => String(c.body.text).includes("Wideband"));
    expect(papers.length).toBeGreaterThan(0);
    expect(papers.every(c => c.body.disable_notification === true)).toBe(true);
    // The histogram photo is silent; the rich digest is the sounding report.
    const photo = tg.find(c => c.method === "sendPhoto")!;
    expect(photo).toBeDefined();
    expect(String(photo.body.caption)).toMatch(/checked \d+ .* matched \d+ .* delivered/);
    // FormData carries the flag as the string "true".
    expect(String(photo.body.disable_notification)).toBe("true");
    const digest = tg.filter(c => c.method === "sendRichMessage");
    expect(digest.length).toBeGreaterThan(0);
    expect(digest.at(-1)!.body.disable_notification).toBeFalsy();
    expect(String(digest[0].body.rich_message.markdown)).toContain("Paperboy digest");
    expect(String(digest[0].body.rich_message.markdown)).toContain("<details>");
  });

  it("always reports, also when nothing matches", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    await drain(env, sources({ matching: false }));
    expect(report()).toContain("no new papers matched your topics");
    expect(report()).toContain("/export");
  });

  it("never sends a paper twice (second scan: nothing new)", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    await drain(env, sources({ cr: 2, ax: 0 }));
    const first = texts().filter(t => t.includes("Wideband")).length;
    expect(first).toBeGreaterThan(0);
    await startScanJob(env, "manual", { reportChatId: 42 });
    await drain(env, sources({ cr: 2, ax: 0 })); // same ids again
    expect(texts().filter(t => t.includes("Wideband")).length).toBe(first);
    expect(texts().at(-1)).toContain("no new papers");
  });

  it("delivers a just-deposited Crossref paper whose publication date is month-only and old", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    // Published "2026-11" (reads as 2026-11-01, outside the freshness window)
    // but first deposited at Crossref an hour ago: it is new and must arrive.
    const monthOnly = { ...paper(7, "Crossref"), publishedAt: recent(24 * 40), indexedAt: recent(1) };
    const fetchers = {
      Crossref: async () => ({ source: "Crossref", papers: [monthOnly], errors: [] }),
      arXiv: async () => ({ source: "arXiv", papers: [], errors: [], exhausted: true }),
      "Semantic Scholar": async () => ({ source: "Semantic Scholar", papers: [], errors: [] }),
    } as any;
    await drain(env, fetchers);
    const delivered = tg.filter(c => c.method === "sendMessage" && String(c.body.text).includes("Wideband")).map(c => String(c.body.text));
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toContain(recent(24 * 40).substring(0, 10)); // displayed date unchanged
  });

  it("resumes after an invocation is killed mid-step, and skips a step that keeps dying", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    // Simulate Cloudflare killing the invocation during the first request:
    // the attempt was recorded, the lock is held, nothing else happened.
    let hang = true;
    const f = sources({ hang: () => hang });
    const killed = runScanSteps(env, logger, { ...CRON_BUDGET, maxFetchSteps: 1 }, {
      fetchers: { ...f, Crossref: () => new Promise(() => {}) } as any,
      sleep: noSleep,
    });
    void killed; // never settles, like a cancelled invocation
    await new Promise(r => setTimeout(r, 10));
    let job = (await loadJob(env)) as ScanJob;
    expect(job.tries).toBe(1);
    expect(job.next).toBe(0);
    // Locked: a tick during the lock does nothing.
    const busy = await runScanSteps(env, logger, CRON_BUDGET, { fetchers: f, sleep: noSleep });
    expect(busy.ran).toBe(false);
    // Lock expires (as it would after the kill); second try is killed too.
    job.lockUntil = 0;
    job.tries = 2;
    await env.PAPER_KV.put(SCAN_JOB_KEY, JSON.stringify(job));
    hang = false;
    await drain(env, f);
    job = (await loadJob(env)) as ScanJob;
    expect(job.phase).toBe("done");
    expect(job.errors.join(" ")).toContain("skipped");
    expect(report()).toContain("Problems");
  });

  it("a passing arXiv failure is tried again a few minutes later instead of being lost", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    let t = Date.now();
    const now = () => t;
    const f = sources({ ax: 2 });
    const okArxiv = f.arXiv;
    let failures = 2; // the first two arXiv requests fail (like 3 pages at the top of the hour)
    (f as any).arXiv = async (o: FetchOptions, lg: any) => {
      if (failures-- > 0) return { source: "arXiv", papers: [], errors: ["arXiv page 1 failed after retries (timed out)"], retryable: true };
      return okArxiv(o, lg);
    };
    let deferredSeen = false;
    for (let i = 0; i < 60; i++) {
      const job = await loadJob(env);
      if (!job || job.phase === "done") break;
      if (job.steps.some(s => s.deferrals)) deferredSeen = true;
      await runScanSteps(env, logger, CRON_BUDGET, { fetchers: f, sleep: noSleep, now });
      t += 60_000; // next minute's tick
    }
    const job = (await loadJob(env)) as ScanJob;
    expect(deferredSeen).toBe(true);
    expect(job.phase).toBe("done");
    expect(job.errors.join(" ")).not.toContain("arXiv");
    expect(report()).not.toContain("Problems");
  });

  it("an arXiv request that keeps failing is given up after two retries, with the reason", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    let t = Date.now();
    const f = sources();
    const calls: number[] = [];
    (f as any).arXiv = async (o: FetchOptions) => {
      calls.push(t);
      return { source: "arXiv", papers: [], errors: [`arXiv page ${(o.startPage ?? 0) + 1} failed after retries (rate-limited, HTTP 429)`], retryable: true };
    };
    for (let i = 0; i < 80; i++) {
      const job = await loadJob(env);
      if (!job || job.phase === "done") break;
      await runScanSteps(env, logger, CRON_BUDGET, { fetchers: f, sleep: noSleep, now: () => t });
      t += 60_000;
    }
    const job = (await loadJob(env)) as ScanJob;
    expect(job.phase).toBe("done");
    // Every arXiv request was tried three times (first try + two retries), then given up.
    const firstTries = job.steps.filter(s => s.source === "arXiv" && !s.deferrals).length;
    expect(firstTries).toBeGreaterThan(0);
    expect(calls.length).toBe(firstTries * 3);
    // The retries waited: the run spans at least both delays.
    expect(calls.at(-1)! - calls[0]).toBeGreaterThanOrEqual(DEFER_DELAYS_MS[0] + DEFER_DELAYS_MS[1]);
    expect(report()).toContain("HTTP 429");
  });

  it("an error inside a step is reported to the owner in plain words", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    const f = sources();
    (f as any).Crossref = async () => { throw new Error("Crossref is down"); };
    await drain(env, f);
    expect(report()).toContain("Crossref is down");
  });

  it("watchdog: a job that runs too long is closed with a message", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42, now: Date.now() - WATCHDOG_FAST_MS - 60000 });
    await runScanSteps(env, logger, CRON_BUDGET, { fetchers: sources(), sleep: noSleep });
    expect(report()).toContain("couldn't finish");
    expect(report()).toContain("without finishing");
    expect((await loadJob(env))!.phase).toBe("done");
  });

  it("the webhook budget does only a quick Crossref step and never arXiv or sends", async () => {
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    const calls: string[] = [];
    for (let i = 0; i < 6; i++) await runScanSteps(env, logger, WEBHOOK_BUDGET, { fetchers: sources({ calls }), sleep: noSleep });
    expect(calls.every(c => c.startsWith("Crossref"))).toBe(true);
    expect(tg).toEqual([]);
  });

  it("a second scan while one runs is refused; blank topics never start a job", async () => {
    const env = await owner();
    expect((await startScanJob(env, "manual")).status).toBe("started");
    expect((await startScanJob(env, "manual")).status).toBe("running");
    const blank = fakeEnv();
    await blank.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "chat" }));
    await applyPreset(blank, "blank" as any);
    expect((await startScanJob(blank, "manual")).status).toBe("no_topics");
    expect(await blank.PAPER_KV.get(SCAN_JOB_KEY)).toBeNull();
  });
});

describe("/scan in Telegram", () => {
  const msg = (text: string) => ({ update_id: 1, message: { message_id: 1, chat: { id: 42, type: "private" }, from: { id: 42, username: "o" }, text } });

  it("replies at once and leaves the work to the job", async () => {
    const env = await owner();
    let started = 0;
    await handleTelegramUpdate(env, msg("/scan") as any, logger, async () => { started++; return "started"; });
    expect(started).toBe(1);
    expect(texts().at(-1)).toContain("I'll message you when it's done");
  });

  it("says when a scan is already running", async () => {
    const env = await owner();
    await handleTelegramUpdate(env, msg("/scan") as any, logger, async () => "running");
    expect(texts().at(-1)).toContain("already running");
  });

  it("blank topics: explains instead of scanning", async () => {
    const env = await owner();
    await applyPreset(env, "blank" as any);
    let started = 0;
    await handleTelegramUpdate(env, msg("/scan") as any, logger, async () => { started++; return "started"; });
    expect(started).toBe(0);
    expect(texts().at(-1)).toMatch(/topics/i);
  });
});

describe("scheduled(): every-minute ticks drive the job", () => {
  it("a due tick starts a scheduled job; later ticks continue it; not-due ticks are idle", async () => {
    const env = await owner({ period: "daily", utcOffsetMinutes: 0, hour: 6 });
    const t0 = Date.parse("2026-01-10T06:00:00Z");
    vi.useFakeTimers({ now: t0 });
    try {
      const tickAt = async (ms: number) => {
        vi.setSystemTime(ms);
        const p = worker.scheduled({ scheduledTime: ms, cron: "* * * * *" } as any, env, {} as any);
        await vi.runAllTimersAsync();
        await p;
      };
      // Real sources are not reachable here: global fetch answers non-Telegram URLs with an error.
      vi.stubGlobal("fetch", async (url: string, init?: any) => {
        const u = String(url);
        if (!u.includes("api.telegram.org")) return new Response("unavailable", { status: 503 });
        const body = init?.body instanceof FormData
      ? { caption: String(init.body.get("caption") || ""), photo: init.body.get("photo"), disable_notification: init.body.get("disable_notification") }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method: u.split("/").pop()!, body });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { "Content-Type": "application/json" } });
      });
      await tickAt(t0);
      expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBe("2026-01-10");
      expect(await loadJob(env)).not.toBeNull();
      for (let i = 1; i <= 20 && (await loadJob(env))!.phase !== "done"; i++) await tickAt(t0 + i * 60000);
      expect((await loadJob(env))!.phase).toBe("done");
      // Every source failed: the owner hears about it.
      expect(report()).toMatch(/No new papers|Problems/);
      const sentBefore = tg.length;
      await tickAt(t0 + 3600e3 * 3); // 09:00: not due
      expect(tg.length).toBe(sentBefore);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("update notice without /update", () => {
  it("is sent within the hour in the daytime, once per version, never at night", async () => {
    const env = await owner({ period: "daily", utcOffsetMinutes: 210, hour: 19 }); // UTC+3:30, delivery 19:00
    let versionFetches = 0;
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes("raw.githubusercontent.com")) {
        versionFetches++;
        return new Response(JSON.stringify({ version: "99.0.0", notes: ["Something new"], bundle: "update/bundle.json", sha256: "0".repeat(64) }));
      }
      if (!u.includes("api.telegram.org")) return new Response("unavailable", { status: 503 });
      const body = init?.body instanceof FormData
      ? { caption: String(init.body.get("caption") || ""), photo: init.body.get("photo"), disable_notification: init.body.get("disable_notification") }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method: u.split("/").pop()!, body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { "Content-Type": "application/json" } });
    });
    const tick = (localIso: string) => {
      const ms = Date.parse(localIso + "Z") - 210 * 60000; // local time -> UTC
      return worker.scheduled({ scheduledTime: ms, cron: "* * * * *" } as any, env, {} as any);
    };
    const notices = () => texts().filter(t => t.includes("99.0.0") && t.includes("is available"));
    await tick("2026-01-10T00:07:00"); // night: no check at all
    await tick("2026-01-10T07:07:00");
    expect(versionFetches).toBe(0);
    await tick("2026-01-10T10:06:00"); // not the check minute
    expect(versionFetches).toBe(0);
    await tick("2026-01-10T10:07:00");
    expect(notices().length).toBe(1);
    expect(notices()[0]).toContain("Something new");
    await tick("2026-01-10T11:07:00"); // already told about this version
    expect(versionFetches).toBe(2);
    expect(notices().length).toBe(1);
  });
});

describe("cron trigger: 1.4.0 installs switch to every minute", () => {
  it("replaces the old 30-minute trigger, keeps the owner's own, then costs one KV read", async () => {
    const { ensureMinuteSchedule, SCHEDULE_MARKER_KEY } = await import("../src/services/cf_install");
    const cfCalls: { method: string; body?: any }[] = [];
    let schedules = [{ cron: "0,30 * * * *" }, { cron: "15 4 * * 1" }];
    vi.stubGlobal("fetch", async (url: string, init?: any) => {
      const method = init?.method || "GET";
      cfCalls.push({ method, body: init?.body ? JSON.parse(init.body) : undefined });
      if (method === "PUT") schedules = JSON.parse(init.body);
      return new Response(JSON.stringify({ success: true, result: { schedules } }), { headers: { "Content-Type": "application/json" } });
    });
    const env = fakeEnv();
    env.PAPER_KV.put(SCHEDULE_MARKER_KEY, "0,30 * * * *"); // what 1.4.0 stored
    const conn = async () => ({ token: "t", accountId: "a", scriptName: "paperboy" });
    expect(await ensureMinuteSchedule(env.PAPER_KV, conn)).toBe("set");
    expect(schedules).toEqual([{ cron: "* * * * *" }, { cron: "15 4 * * 1" }]);
    cfCalls.length = 0;
    expect(await ensureMinuteSchedule(env.PAPER_KV, conn)).toBe("ok");
    expect(cfCalls).toEqual([]);
  });

  it("without a saved Cloudflare key it does nothing (and doesn't ask again for a day)", async () => {
    const { ensureMinuteSchedule } = await import("../src/services/cf_install");
    const env = fakeEnv();
    expect(await ensureMinuteSchedule(env.PAPER_KV, async () => null)).toBe("no_key");
    expect(await ensureMinuteSchedule(env.PAPER_KV, async () => { throw new Error("not called"); })).toBe("later");
  });
});

describe("source requests", () => {
  it("Crossref keeps papers without abstracts (IEEE/Springer) and asks only for fields it uses", async () => {
    const { fetchFromCrossref } = await import("../src/services/crossref");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ message: { items: [] } }), { headers: { "Content-Type": "application/json" } });
    });
    await fetchFromCrossref({ keywords: ["radar"], categories: [], fromDate: recent(48), toDate: recent(0), maxResults: 50 }, logger);
    expect(seen[0]).not.toContain("has-abstract");
    expect(seen[0]).toContain("select=");
  });

  it("a Crossref paper with no abstract (typical IEEE) is kept, venue intact", async () => {
    const { parseCrossrefWork } = await import("../src/services/crossref");
    const p = parseCrossrefWork({ DOI: "10.1109/x", title: ["Wideband Antenna Array"], abstract: null,
      published: { "date-parts": [[2026, 12, 20]] }, "published-print": null, "published-online": null,
      author: [{ given: "A", family: "B" }], URL: null, "container-title": ["IEEE Transactions on Antennas and Propagation"],
      type: "journal-article", publisher: "Institute of Electrical and Electronics Engineers (IEEE)" } as any);
    expect(p?.abstract).toBe("");
    expect(p?.journal).toContain("IEEE Transactions");
  });

  it("a paper containing the word 'constructor' scores instead of crashing", async () => {
    const { compileTaxonomy, scorePaper } = await import("../src/services/relevance");
    const { loadTaxonomy } = await import("../src/services/taxonomy");
    const compiled = compileTaxonomy(await loadTaxonomy(fakeEnv()));
    const p = { ...paper(1, "arXiv"), title: "A constructor for radar waveforms", abstract: "toString valueOf constructor __proto__ radar" };
    expect(() => scorePaper(p, compiled)).not.toThrow();
  });
});
