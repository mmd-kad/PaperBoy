import { describe, expect, it } from "vitest";
import {
  dayTag,
  shortCode,
  saveReviewList,
  getReviewList,
  saveRunLog,
  getRunLogs,
  saveFeedbackMap,
  getFeedbackRecord,
  recordFeedback,
  getFeedbackSummary,
} from "../src/services/history";

function fakeKV() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async list({ prefix }: { prefix: string }) {
      return {
        keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })),
        list_complete: true,
        cursor: "",
      };
    },
  };
}

const reviewEntry = {
  id: "doi:10.1/abc",
  title: "Ambiguity Elimination via Successive Estimation in ISAC",
  score: 4.5,
  matchedGroups: ["radar_core"],
  reason: "radar_core",
  url: "https://doi.org/10.1/abc",
  publishedAt: "2026-11-05",
};

describe("shortCode / dayTag", () => {
  it("is deterministic and short enough for callback_data", () => {
    const code = shortCode("doi:10.1109/tap.2026.001");
    expect(code).toBe(shortCode("doi:10.1109/tap.2026.001"));
    expect(code.length).toBeLessThanOrEqual(6);
    // callback_data = f|1|20261106|<code> must stay under Telegram's 64 bytes
    const data = `f|1|${dayTag()}|${code}`;
    expect(data.length).toBeLessThan(64);
  });

  it("produces different codes for different papers", () => {
    expect(shortCode("arxiv:2611.08470")).not.toBe(shortCode("arxiv:2611.08460"));
  });
});

describe("review queue", () => {
  it("round-trips through KV", async () => {
    const env = { PAPER_KV: fakeKV() };
    await saveReviewList(env, [reviewEntry]);
    const loaded = await getReviewList(env);
    expect(loaded.entries).toHaveLength(1);
    expect(loaded.entries[0].score).toBe(4.5);
    expect(loaded.updatedAt).toBeTruthy();
  });

  it("returns an empty list when nothing was stored", async () => {
    const env = { PAPER_KV: fakeKV() };
    expect((await getReviewList(env)).entries).toHaveLength(0);
  });
});

describe("run log (/report)", () => {
  it("stores one entry per day and reads newest first", async () => {
    const env = { PAPER_KV: fakeKV() };
    for (const [date, fetched] of [["20261104", 100], ["20261105", 150], ["20261106", 229]]) {
      await saveRunLog(env, {
        date,
        runTime: "2026-11-05T02:30:00Z",
        fetched,
        accepted: 40,
        newCount: 8,
        sent: 8,
        decisions: { strong_accept: 7, accept: 33, review: 15, reject: 172 },
        sources: [{ source: "arXiv", found: 200, errorCount: 0 }],
        reviewTitles: ["Ambiguity Elimination via Successive Estimation in ISAC"],
      });
    }

    const logs = await getRunLogs(env, 2);
    expect(logs.map(l => l.date)).toEqual(["20261106", "20261105"]);
    expect(logs[0].fetched).toBe(229);
    expect(logs[0].decisions.reject).toBe(172);
  });
});

describe("feedback buttons", () => {
  const record = {
    code: "k3j9x2",
    id: "doi:10.1/isac",
    title: "ISAC Beamforming",
    score: 11,
    decision: "strong_accept",
    matchedGroups: ["radar_core", "antennas"],
    url: "https://doi.org/10.1/isac",
  };

  it("resolves a button code back to its paper", async () => {
    const env = { PAPER_KV: fakeKV() };
    await saveFeedbackMap(env, "20261106", [record]);
    const found = await getFeedbackRecord(env, "20261106", "k3j9x2");
    expect(found?.title).toBe("ISAC Beamforming");
    expect(await getFeedbackRecord(env, "20261106", "missing")).toBeNull();
  });

  it("aggregates votes by decision and by group", async () => {
    const env = { PAPER_KV: fakeKV() };
    await recordFeedback(env, "20261106", "k3j9x2", "up", record);
    await recordFeedback(env, "20261106", "k3j9x2", "up", record);
    await recordFeedback(env, "20261106", "k3j9x2", "down", record);

    const summary = await getFeedbackSummary(env);
    expect(summary.total).toEqual({ up: 2, down: 1 });
    expect(summary.byDecision.strong_accept).toEqual({ up: 2, down: 1 });
    expect(summary.byGroup.radar_core).toEqual({ up: 2, down: 1 });
    expect(summary.byGroup.antennas).toEqual({ up: 2, down: 1 });
    expect(summary.recent).toHaveLength(3);
    expect(summary.recent[0].vote).toBe("down");
  });
});