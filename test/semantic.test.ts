import { describe, expect, it } from "vitest";
import { Paper } from "../src/types";
import { defaultTaxonomy, parseTaxonomy } from "../src/services/taxonomy";
import { compileTaxonomy, scorePaper } from "../src/services/relevance";
import {
  applyVote, emptyLearnState, feedbackScore, buildProfiles, semanticScore,
  THRESHOLD_ADJ_MAX, THRESHOLD_ADJ_MIN,
} from "../src/services/semantic";

const compiled = compileTaxonomy(defaultTaxonomy());

function paper(title: string, abstract: string, extra: Partial<Paper> = {}): Paper {
  return {
    id: "test:" + title, title, source: "Crossref", url: "https://example.org/x",
    abstract, publishedAt: "2026-12-01", journal: "Proceedings of the IEEE", ...extra,
  };
}

describe("semantic rescue (synonym-miss cases)", () => {
  it("rescues electronic beam steering (no phased-array wording) to review", () => {
    const r = scorePaper(paper(
      "Electronic Beam Steering with Programmable Phase Shifters",
      "We demonstrate electronic beam steering over a wide scan angle using programmable " +
      "phase shifters and radiating elements. Sidelobe levels and beam pointing accuracy " +
      "are measured for target tracking applications."
    ), compiled);
    expect(r.keywordScore).toBe(0);
    expect(r.semanticScore).toBeGreaterThanOrEqual(0.3);
    expect(r.decision).toBe("review"); // rescue = review first, never auto-deliver
  });

  it("does not rescue conditional-only ML papers", () => {
    const r = scorePaper(paper(
      "Machine Learning for Social Network Analysis",
      "Graph neural networks applied to social network analysis."
    ), compiled);
    expect(r.decision).toBe("reject");
  });

  it("does not rescue weak anchors without field context (acoustics)", () => {
    const r = scorePaper(paper(
      "Phased Array Beamforming for Underwater Acoustics",
      "An ultrasonic phased array beamforming study for underwater acoustics.",
      { journal: "Journal of the Acoustical Society of America" }
    ), compiled);
    expect(r.decision).toBe("reject");
  });

  it("hard exclusions still win over semantic similarity", () => {
    const r = scorePaper(paper(
      "Radar Chart Design for Phased Array Dashboards",
      "Electronic beam steering phased array radar antenna beamforming visualization."
    ), compiled);
    expect(r.decision).toBe("reject");
    expect(r.reason).toContain("hard negative");
  });

  it("semantic bonus is bounded and keyword guarantee survives feedback", () => {
    const tax = parseTaxonomy("[include.keywords]\nquantum widget\n\n[include.radar_core]\nradar\n");
    const c = compileTaxonomy(tax, null);
    let learn = emptyLearnState();
    for (let i = 0; i < 15; i++) {
      learn = applyVote(learn, "down", "Quantum widget radar antenna array", "quantum widget radar antenna beamforming");
    }
    const r = scorePaper(paper("Quantum Widget Results", "A quantum widget is measured."), c, { learn });
    expect(r.decision).toBe("accept"); // owner's keyword floor is a guarantee
    expect(r.score).toBeGreaterThanOrEqual(5);
  });
});

describe("feedback learning", () => {
  it("liked centroid raises similar papers, disliked lowers them", () => {
    let learn = emptyLearnState();
    for (let i = 0; i < 6; i++) {
      learn = applyVote(learn, "up", "FMCW radar target detection", "automotive fmcw radar cfar detection range doppler");
      learn = applyVote(learn, "down", "Optical telescope wavefront control", "adaptive optics deformable mirror telescope imaging");
    }
    const liked = feedbackScore("FMCW Radar Detection", "automotive radar cfar range doppler detection", learn);
    const disliked = feedbackScore("Telescope Wavefront Imaging", "adaptive optics deformable mirror imaging", learn);
    expect(liked.score).toBeGreaterThan(0.2);
    expect(disliked.score).toBeLessThan(-0.2);
  });

  it("centroid learning shifts ranking between two borderline papers", () => {
    const a = paper("Radar Imaging with Sparse Arrays", "Radar imaging reconstruction from sparse array measurements and clutter suppression.");
    const b = paper("Radar Imaging with Optical Priors", "Radar imaging reconstruction using optical telescope priors and wavefront models.");
    const before = [scorePaper(a, compiled).score, scorePaper(b, compiled).score];
    let learn = emptyLearnState();
    for (let i = 0; i < 8; i++) {
      learn = applyVote(learn, "up", "Sparse array radar clutter suppression", "sparse array radar imaging clutter suppression measurements");
      learn = applyVote(learn, "down", "Optical telescope wavefront", "optical telescope wavefront priors imaging");
    }
    const after = [scorePaper(a, compiled, { learn }).score, scorePaper(b, compiled, { learn }).score];
    expect(after[0] - after[1]).toBeGreaterThan(before[0] - before[1]);
  });

  it("auto-threshold moves slowly and stays bounded", () => {
    let learn = emptyLearnState();
    for (let i = 0; i < 7; i++) learn = applyVote(learn, "down", "Some paper " + i, "abstract text here");
    expect(learn.thresholdAdj).toBe(0); // needs >= 8 votes
    for (let i = 0; i < 200; i++) learn = applyVote(learn, "down", "Some paper", "abstract text here");
    expect(learn.thresholdAdj).toBeGreaterThan(0);
    expect(learn.thresholdAdj).toBeLessThanOrEqual(THRESHOLD_ADJ_MAX);
    let happy = emptyLearnState();
    for (let i = 0; i < 200; i++) happy = applyVote(happy, "up", "Some paper", "abstract text here");
    expect(happy.thresholdAdj).toBeGreaterThanOrEqual(THRESHOLD_ADJ_MIN);
    expect(happy.thresholdAdj).toBeLessThan(0);
  });

  it("no votes = no feedback effect", () => {
    expect(feedbackScore("Radar", "radar", emptyLearnState()).score).toBe(0);
    expect(feedbackScore("Radar", "radar", null).score).toBe(0);
  });
});

describe("semantic profiles", () => {
  it("best topic is the section sharing the concept group", () => {
    const profiles = buildProfiles(defaultTaxonomy());
    const r = semanticScore(
      "Electronic Beam Steering", "beam steering phase shifters radiating elements sidelobe",
      "Proceedings of the IEEE", profiles
    );
    expect(r.topic).toBe("include.weak_anchor");
    expect(r.contextSignal).toBe(true);
  });
});

