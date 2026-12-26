// Venue histogram: run stats kept for 30 runs, PNG drawn in the Worker.
import { describe, it, expect } from "vitest";
import {
  venueLabel, countBy, recordRunStat, loadRunStats, summarizeRuns,
  renderHistogramPng, sanitize, STATS_KEEP_RUNS, RunStat,
} from "../src/services/stats";
import { fakeEnv } from "./fakes";

const run = (i: number): RunStat => ({
  at: new Date().toISOString(), checked: 100 + i, matched: 10, delivered: 3,
  venues: { "IEEE Access": 2, "arXiv eess.SP": 1 }, sources: { Crossref: 2, arXiv: 1 },
});

describe("venue labels", () => {
  it("uses the real venue, else arXiv category, else Other", () => {
    expect(venueLabel({ journal: "IEEE Access", source: "Crossref" })).toBe("IEEE Access");
    expect(venueLabel({ journal: "Crossref", source: "Crossref" })).toBe("Other / no venue");
    expect(venueLabel({ journal: "arXiv: eess.SP", source: "arXiv", category: "eess.SP" })).toBe("arXiv: eess.SP");
    expect(venueLabel({ source: "arXiv", category: "cs.LG" })).toBe("arXiv cs.LG");
    expect(countBy([{ journal: "A", source: "Crossref" }, { journal: "A", source: "Crossref" }], venueLabel)).toEqual({ A: 2 });
  });
});

describe("run stats storage", () => {
  it("keeps only the last 30 runs and summarizes them", async () => {
    const env = fakeEnv();
    for (let i = 0; i < 35; i++) await recordRunStat(env, run(i));
    const runs = await loadRunStats(env);
    expect(runs).toHaveLength(STATS_KEEP_RUNS);
    expect(runs[0].checked).toBe(105);
    const sum = summarizeRuns(runs);
    expect(sum.delivered).toBe(90);
    expect(sum.venues[0]).toEqual(["IEEE Access", 60]);
    expect(sum.sources).toContainEqual(["arXiv", 30]);
  });
});

describe("histogram picture", () => {
  it("renders a valid PNG with the venues folded past the top 8", async () => {
    const venues: [string, number][] = Array.from({ length: 12 }, (_, i) => [`Journal of Testing ${i}`, 12 - i]);
    const png = await renderHistogramPng({ title: "Where this run's papers came from", subtitle: "11 papers delivered", venues });
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset);
    expect(view.getUint32(16)).toBe(1000); // width
    expect(view.getUint32(20)).toBeGreaterThan(400); // height
    expect(png.length).toBeGreaterThan(3000);
  });
  it("sanitizes text to the bitmap font", () => {
    expect(sanitize("IEEE Trans. Antennas · Propag. → 2026")).toBe("IEEE Trans. Antennas - Propag. -> 2026");
  });
});

describe("histogram scope: this run vs last 30 runs", () => {
  const mk = (venues: Record<string, number>, delivered: number, checked = 100): RunStat => ({
    at: new Date().toISOString(), checked, matched: delivered, delivered,
    venues, sources: { Crossref: delivered },
  });

  it("end-of-run histogram data is that exact run alone (per-run isolation)", async () => {
    const env = fakeEnv();
    // Earlier runs delivered from other venues; they must not leak into
    // the newest run's own histogram data.
    await recordRunStat(env, mk({ "Old Journal": 5 }, 5));
    await recordRunStat(env, mk({ "Older Journal": 7 }, 7));
    const thisRun = mk({ "IEEE Access": 2, "arXiv eess.SP": 1 }, 3);
    const kept = await recordRunStat(env, thisRun);
    // The scan job renders Object.entries(venues) of the delivered papers of
    // that run only; summarizing just the newest stored run must match it.
    const newest = summarizeRuns([kept[kept.length - 1]]);
    expect(newest.runs).toBe(1);
    expect(newest.delivered).toBe(3);
    expect(newest.venues).toEqual([["IEEE Access", 2], ["arXiv eess.SP", 1]]);
    expect(newest.venues.map(([v]) => v)).not.toContain("Old Journal");
    expect(newest.venues.map(([v]) => v)).not.toContain("Older Journal");
  });

  it("/stats aggregation contains all of the last 30 runs, and only those", async () => {
    const env = fakeEnv();
    // 35 runs: runs 0-4 fall out of the 30-run window, runs 5-34 remain.
    for (let i = 0; i < 35; i++) {
      await recordRunStat(env, mk({ [`Venue ${i % 3}`]: 1, "Every Run": 2 }, 3, 100 + i));
    }
    const runs = await loadRunStats(env);
    expect(runs).toHaveLength(30);
    const sum = summarizeRuns(runs); // what /stats renders
    expect(sum.runs).toBe(30);
    expect(sum.delivered).toBe(90); // 30 runs x 3, not 35 x 3
    expect(sum.checked).toBe(30 * 100 + (5 + 34) * 30 / 2); // runs 5..34 only
    expect(sum.venues).toContainEqual(["Every Run", 60]); // 2 per run x 30
    const venueTotal = sum.venues.reduce((n, [, v]) => n + v, 0);
    expect(venueTotal).toBe(sum.delivered);
    // Each of Venue 0/1/2 appears in exactly 10 of the kept runs.
    for (const v of ["Venue 0", "Venue 1", "Venue 2"]) {
      expect(sum.venues).toContainEqual([v, 10]);
    }
  });
});
