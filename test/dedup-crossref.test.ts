// v1.5.1 fixes: arXiv version-suffix duplicates (incl. the legacy sent-ledger
// keys written before normalization) and Crossref papers missed because
// recency was judged on the publication date instead of the deposit date.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  generatePaperId,
  normalizeArxivId,
  isPaperSent,
  markPaperSent,
  batchIsPaperSent,
  createLogger,
} from "../src/utils/helpers";
import { fetchFromCrossref, parseCrossrefWork } from "../src/services/crossref";
import { fakeEnv } from "./fakes";
import type { Paper } from "../src/types";

const logger = createLogger({ LOG_LEVEL: "error" });
afterEach(() => vi.unstubAllGlobals());

function paperWith(patch: Partial<Paper>): Paper {
  const base = {
    title: "Wideband Antenna Array",
    source: "arXiv",
    url: "https://arxiv.org/abs/2301.12345",
    abstract: "An antenna array.",
    publishedAt: "2026-12-20T00:00:00Z",
    ...patch,
  } as Paper;
  return { ...base, id: generatePaperId(base) };
}

describe("arXiv version-suffix dedup", () => {
  it("v1 and v2 of the same paper get the same id", () => {
    const v1 = paperWith({ arxivId: "2301.12345v1" });
    const v2 = paperWith({ arxivId: "2301.12345v2" });
    expect(v1.id).toBe("arxiv:2301.12345");
    expect(v2.id).toBe(v1.id);
    expect(normalizeArxivId("hep-th/9901001v2")).toBe("hep-th/9901001");
    expect(normalizeArxivId("2301.12345")).toBe("2301.12345");
  });

  it("the same preprint via Semantic Scholar (no version) gets the same id", () => {
    const arxiv = paperWith({ arxivId: "2301.12345v2" });
    const s2 = paperWith({ source: "Semantic Scholar", arxivId: "2301.12345" });
    expect(s2.id).toBe(arxiv.id);
  });

  it("cross-source: sent as arXiv, recognised via Semantic Scholar's DOI id (and back)", async () => {
    const env = fakeEnv();
    const arxiv = paperWith({ arxivId: "2301.12345v1" });
    const s2 = paperWith({ source: "Semantic Scholar", arxivId: "2301.12345", doi: "10.1000/xyz" });
    expect(s2.id).toBe("doi:10.1000/xyz");
    await markPaperSent(env, arxiv);
    expect(await isPaperSent(env, s2)).toBe(true);

    const env2 = fakeEnv();
    await markPaperSent(env2, s2);
    expect(await isPaperSent(env2, paperWith({ arxivId: "2301.12345v3" }))).toBe(true);
  });

  it("old versioned sent keys still count after the upgrade (v1 sent, v1 or v2 returns)", async () => {
    const env = fakeEnv();
    // Written by v1.5.0 and earlier, before IDs were normalized.
    await env.PAPER_KV.put("sent:arxiv:2301.12345v1", "1");
    expect(await isPaperSent(env, paperWith({ arxivId: "2301.12345v1" }))).toBe(true);
    expect(await isPaperSent(env, paperWith({ arxivId: "2301.12345v2" }))).toBe(true);
    expect(await isPaperSent(env, paperWith({ arxivId: "2301.99999v1" }))).toBe(false);
  });

  it("batch check maps each paper to its own result, legacy keys included", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("sent:arxiv:2301.12345v1", "1");
    await markPaperSent(env, paperWith({ arxivId: "2302.00003v1" }));
    const papers = [
      paperWith({ arxivId: "2301.12345v2" }), // sent (legacy v1 key)
      paperWith({ arxivId: "2302.00002v1" }), // not sent
      paperWith({ arxivId: "2302.00003v2" }), // sent (normalized key)
    ];
    const sent = await batchIsPaperSent(env, papers);
    expect(papers.map(p => sent.get(p.id))).toEqual([true, false, true]);
  });
});

describe("Crossref recency by created/deposited date", () => {
  const day = 24 * 3600e3;
  const iso = (t: number) => new Date(t).toISOString();

  function work(patch: Record<string, unknown>) {
    return {
      DOI: "10.1109/x",
      title: ["Wideband Antenna Array"],
      abstract: "An antenna array.",
      published: { "date-parts": [[2026, 12]] },
      "published-print": null,
      "published-online": null,
      author: [{ given: "A", family: "B" }],
      URL: null,
      "container-title": ["IEEE Access"],
      type: "journal-article",
      ...patch,
    } as any;
  }

  it("parse keeps the displayed publication date and records the deposit date separately", () => {
    const created = iso(Date.now() - day);
    const p = parseCrossrefWork(work({ created: { "date-time": created } }));
    expect(p?.publishedAt).toBe("2026-12-01"); // month-only date, unchanged
    expect(p?.indexedAt).toBe(created);
  });

  it("fetch filters on created date: month-only but newly deposited is kept, old deposit dropped", async () => {
    const now = Date.now();
    const items = [
      // Month-only publication date long outside the window, deposited yesterday.
      work({
        DOI: "10.1109/new",
        published: { "date-parts": [[2020, 1]] },
        created: { "date-time": iso(now - day) },
      }),
      // Published yesterday on paper, but Crossref received it a month ago:
      // not new, and the old publication-date filter would have kept it.
      work({
        DOI: "10.1109/old",
        published: { "date-parts": [[2026, 12, 24]] },
        created: { "date-time": iso(now - 30 * day) },
      }),
    ];
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify({ message: { items } }), {
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await fetchFromCrossref(
      { keywords: ["radar"], categories: [], fromDate: iso(now - 7 * day), toDate: iso(now), maxResults: 50 },
      logger
    );

    expect(seen[0]).toContain("from-created-date:");
    expect(seen[0]).toContain("until-created-date:");
    expect(seen[0]).not.toContain("from-pub-date");
    expect(seen[0]).toContain("sort=deposited");
    expect(seen[0]).toContain("created");
    expect(res.papers.map(p => p.doi)).toEqual(["10.1109/new"]);
    expect(res.papers[0].publishedAt).toBe("2020-01-01");
    expect(res.papers[0].indexedAt).toBe(iso(now - day));
  });
});
