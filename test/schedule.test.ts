// The cron handler: period logic (daily / twice a day / weekly) through the real
// scheduled() entry point, with every network call mocked to "nothing new".
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker, { scheduledMaxPapers } from "../src/index";
import { SCHEDULE_GUARD_KEY } from "../src/services/settings";
import { fakeEnv } from "./fakes";

let urls: string[];
beforeEach(() => {
  urls = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ ok: true, result: true }), { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

// The scan itself sleeps between sources; fake timers keep the test instant.
const tick = async (env: any, iso: string) => {
  vi.useFakeTimers();
  try {
    const p = worker.scheduled({ scheduledTime: Date.parse(iso), cron: "0,30 * * * *" } as any, env, {} as any);
    await vi.runAllTimersAsync();
    await p;
  } finally {
    vi.useRealTimers();
  }
};
const withSettings = async (s: object) => {
  const env = fakeEnv();
  await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "chat", ...s }));
  return env;
};

describe("scheduled(): period and guard", () => {
  it("weekly runs on the chosen weekday only (Monday 09:00 at UTC+3:30)", async () => {
    const env = await withSettings({ period: "weekly", weekday: 1, utcOffsetMinutes: 210, hour: 9 });
    await tick(env, "2026-01-05T05:30:00Z"); // Monday 09:00 local
    expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBe("2026-01-05");
    const ran = urls.length;
    expect(ran).toBeGreaterThan(0);
    await tick(env, "2026-01-06T05:30:00Z"); // Tuesday: not due, no network at all
    expect(urls.length).toBe(ran);
    await tick(env, "2026-01-12T05:30:00Z"); // next Monday
    expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBe("2026-01-12");
  });

  it("twice a day: both slots run, each once", async () => {
    const env = await withSettings({ period: "twice", utcOffsetMinutes: 210, hour: 7 });
    await tick(env, "2026-01-10T03:30:00Z"); // 07:00 local
    expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBe("2026-01-10@07");
    const ran = urls.length;
    await tick(env, "2026-01-10T04:00:00Z"); // 07:30 local: guarded
    expect(urls.length).toBe(ran);
    await tick(env, "2026-01-10T15:30:00Z"); // 19:00 local
    expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBe("2026-01-10@19");
    expect(urls.length).toBeGreaterThan(ran);
  });

  it("a tick that is not due costs no network", async () => {
    const env = await withSettings({ period: "daily", utcOffsetMinutes: 0, hour: 6 });
    await tick(env, "2026-01-10T12:00:00Z");
    expect(urls).toEqual([]);
    expect(await env.PAPER_KV.get(SCHEDULE_GUARD_KEY)).toBeNull();
  });
});

describe("papers per delivery cap", () => {
  it("10 and 20 pass through; 0 (all) and unset use the safe cap", () => {
    expect(scheduledMaxPapers({ maxPapers: 10 })).toBe(10);
    expect(scheduledMaxPapers({ maxPapers: 20 })).toBe(20);
    expect(scheduledMaxPapers({ maxPapers: 0 })).toBe(38);
    expect(scheduledMaxPapers({})).toBe(38);
    expect(scheduledMaxPapers({ maxPapers: 500 })).toBe(38);
  });
});
