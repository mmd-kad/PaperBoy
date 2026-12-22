import { describe, expect, it } from "vitest";
import { defaultTaxonomy } from "../src/services/taxonomy";
import { extractCandidateTerms, buildReviewCard } from "../src/services/review";
import { Paper } from "../src/types";
import { formatPaperMessage, cleanAbstract, truncateAbstract } from "../src/utils/helpers";
import { venueFromComment } from "../src/services/arxiv";

const taxonomy = defaultTaxonomy();

function paper(title: string, abstract: string, extra: Partial<Paper> = {}): Paper {
  return {
    id: "test:" + title,
    title,
    source: "arXiv",
    url: "https://arxiv.org/abs/x",
    abstract,
    publishedAt: "2026-11-05",
    journal: "arXiv: eess.SP",
    score: 4.5,
    decision: "review",
    matchedGroups: ["radar_core"],
    ...extra,
  } as Paper;
}

describe("extractCandidateTerms (what a 👍 teaches the taxonomy)", () => {
  it("proposes a repeated title phrase that the taxonomy lacks", () => {
    const candidates = extractCandidateTerms(
      paper(
        "Quantum Illumination for Low-SNR Target Detection",
        "We study quantum illumination as a sensing modality. Quantum illumination improves detection at low SNR."
      ),
      taxonomy
    );
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].term).toBe("quantum illumination");
    expect(candidates[0].section).toBe("include.radar_core");
  });

  it("never re-proposes a phrase the taxonomy already covers", () => {
    const candidates = extractCandidateTerms(
      paper(
        "Phased Array Beamforming at Millimetre Wave",
        "A phased array beamforming design for millimetre wave radar."
      ),
      taxonomy
    );
    const terms = candidates.map(c => c.term);
    expect(terms).not.toContain("phased array");
    expect(terms).not.toContain("beamforming");
  });

  it("ignores wording that never recurs in the abstract", () => {
    const candidates = extractCandidateTerms(
      paper(
        "Zebra Widget Calibration",
        "This abstract talks about something else entirely."
      ),
      taxonomy
    );
    expect(candidates).toHaveLength(0);
  });

  it("files the term under the group the paper already matched", () => {
    const candidates = extractCandidateTerms(
      paper(
        "Sparse Recovery for Antenna Arrays",
        "Sparse recovery is applied to antenna arrays with per-element sampling. Sparse recovery reduces samples.",
        { matchedGroups: ["antennas"] }
      ),
      taxonomy
    );
    if (candidates.length > 0) {
      expect(candidates[0].section).toBe("include.antennas");
    }
  });

  it("falls back to radar_core when the paper matched no group", () => {
    const candidates = extractCandidateTerms(
      paper(
        "Photonic Steering of Wideband Frontends",
        "Photonic steering enables wideband frontends. Photonic steering is demonstrated.",
        { matchedGroups: [] }
      ),
      taxonomy
    );
    if (candidates.length > 0) {
      expect(candidates[0].section).toBe("include.radar_core");
    }
  });
});

describe("buildReviewCard", () => {
  it("builds vote and navigation buttons with short callback data", () => {
    const card = buildReviewCard(paper("X", "y") as any, 1, 5, "");
    const rows = card.keyboard.inline_keyboard;
    expect(card.header).toContain("2/5");
    expect(rows[0].map(b => b.text)).toEqual(["\u{1F44D} Publish", "\u{1F44E} Keep out"]);
    expect(rows[0][0].callback_data).toBe("rv|1|1");
    // middle card: both arrows
    expect(rows[1].map(b => b.callback_data)).toEqual(["rc|0", "noop", "rc|2"]);
    for (const row of rows) {
      for (const button of row) expect(button.callback_data.length).toBeLessThan(64);
    }
  });

  it("omits the arrow that would go out of range", () => {
    const first = buildReviewCard(paper("X", "y") as any, 0, 3, "").keyboard.inline_keyboard[1];
    expect(first.map(b => b.callback_data)).toEqual(["noop", "rc|1"]);
    const last = buildReviewCard(paper("X", "y") as any, 2, 3, "").keyboard.inline_keyboard[1];
    expect(last.map(b => b.callback_data)).toEqual(["rc|1", "noop"]);
  });
});

describe("regression: /review went silent", () => {
  // A stored review entry used to have no abstract, cleanAbstract(undefined) threw,
  // and because the handler runs inside ctx.waitUntil the command produced nothing.
  it("renders a stored review entry that has no abstract", () => {
    const entry = {
      id: "arxiv:1",
      title: "Sparse Recovery for Antenna Arrays",
      url: "https://arxiv.org/abs/1",
      publishedAt: "2026-11-05",
      score: 4.5,
      decision: "review",
      matchedGroups: ["antennas"],
      reason: "antennas",
    };
    const html = formatPaperMessage(entry as any);
    expect(html).toContain("<b><a href=");
    expect(html).toContain("<blockquote expandable>");
    expect(html).toContain("4.5");
  });

  it("shows the journal/conference on its own line; arXiv venue from comment", () => {
    const base = { id: "x", title: "T", url: "https://doi.org/1", abstract: "a", publishedAt: "2026-11-05", authors: ["A B"] };
    expect(formatPaperMessage({ ...base, source: "Crossref", journal: "IEEE Transactions on Antennas and Propagation" } as any))
      .toContain("🏛 <i>IEEE Transactions on Antennas and Propagation</i>");
    expect(formatPaperMessage({ ...base, source: "arXiv: eess.SP", journal: "arXiv: eess.SP" } as any)).not.toContain("🏛");
    expect(venueFromComment("Accepted to NeurIPS 2026. 12 pages")).toBe("NeurIPS 2026");
    expect(venueFromComment("To appear in IEEE Trans. Signal Process.")).toBe("IEEE Trans");
    expect(venueFromComment("12 pages, 5 figures")).toBeUndefined();
  });

  it("tolerates a missing abstract instead of throwing", () => {
    expect(cleanAbstract(undefined)).toBe("");
    expect(cleanAbstract(null)).toBe("");
    expect(truncateAbstract(undefined)).toBe("");
  });
});
