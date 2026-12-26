import { describe, expect, it } from "vitest";
import { Paper } from "../src/types";
import { defaultTaxonomy } from "../src/services/taxonomy";
import { compileTaxonomy, scorePaper, countDecisions, isSendable } from "../src/services/relevance";

const compiled = compileTaxonomy(defaultTaxonomy());

function paper(title: string, abstract: string, extra: Partial<Paper> = {}): Paper {
  return {
    id: "test:" + title,
    title,
    source: "Crossref",
    url: "https://example.org/x",
    abstract,
    publishedAt: "2026-11-05",
    journal: "IEEE Transactions on Microwave Theory and Techniques",
    ...extra,
  };
}

const verdict = (p: Paper) => scorePaper(p, compiled);

describe("acceptance cases (docs/SELECTION.md §9)", () => {
  it("accepts a pure radar paper (FMCW + CFAR)", () => {
    const r = verdict(paper(
      "FMCW Radar for Automotive Target Detection Using CFAR",
      "A frequency modulated continuous wave radar with constant false alarm rate detection."
    ));
    expect(r.decision).toBe("accept");
    // Keyword spine 5.5 + bounded semantic bonus (v1.7.2 hybrid).
    expect(r.keywordScore).toBeCloseTo(5.5, 1);
    expect(r.score).toBeGreaterThan(5.5);
    expect(r.score).toBeLessThanOrEqual(7.5);
    expect(isSendable(r)).toBe(true);
  });

  it("accepts MIMO SAR imaging with compressive sensing", () => {
    const r = verdict(paper(
      "MIMO SAR Imaging with Compressive Sensing",
      "Multiple-input multiple-output synthetic aperture radar imaging using compressed sensing."
    ));
    expect(["accept", "strong_accept"]).toContain(r.decision);
  });

  it("strong-accepts ISAC in mmWave phased arrays", () => {
    const r = verdict(paper(
      "Integrated Sensing and Communication in mmWave Phased Arrays",
      "A joint radar and communication design for millimetre-wave phased array front ends."
    ));
    expect(r.decision).toBe("strong_accept");
  });

  it("strong-accepts a metasurface antenna for THz radar", () => {
    const r = verdict(paper(
      "Metasurface Antenna Design for THz Radar",
      "A metasurface antenna array for terahertz radar applications."
    ));
    expect(r.decision).toBe("strong_accept");
  });

  it("rejects 'radar chart' (hard negative)", () => {
    const r = verdict(paper(
      "Radar Chart Visualization for Business Analytics",
      "We survey radar chart visual encodings for dashboard design."
    ));
    expect(r.decision).toBe("reject");
    expect(r.reason).toContain("hard negative");
  });

  it("rejects ML for social networks (no specific anchor)", () => {
    const r = verdict(paper(
      "Machine Learning for Social Network Analysis",
      "Graph neural networks applied to social network analysis."
    ));
    expect(r.decision).toBe("reject");
    expect(r.reason).toContain("no specific anchor");
  });

  it("rejects a 5G economics survey (conditional only)", () => {
    const r = verdict(paper(
      "5G Network Economics: A Survey",
      "An overview of spectrum auctions and the economics of 5G deployment."
    ));
    expect(r.decision).toBe("reject");
  });

  it("rejects a historical antenna overview (no anchor term)", () => {
    const r = verdict(paper(
      "Antenna Theory: A Historical Overview",
      "A historical account of antenna theory from Hertz to the present."
    ));
    expect(r.decision).toBe("reject");
  });

  it("sends EM scattering to review, not to the channel", () => {
    const r = verdict(paper(
      "Electromagnetic Scattering from Rough Surfaces",
      "We derive a perturbative model for electromagnetic scattering from rough surfaces."
    ));
    expect(r.decision).toBe("review");
    expect(isSendable(r)).toBe(false);
  });

  it("rejects deep learning for wireless channels (no anchor)", () => {
    const r = verdict(paper(
      "Deep Learning for Wireless Channel Modeling",
      "Neural networks estimate wireless channel state information."
    ));
    expect(r.decision).toBe("reject");
  });
});

describe("matching robustness", () => {
  it("matches plurals and British spelling", () => {
    const r = verdict(paper(
      "Phased Arrays for Millimetre-Wave Radar",
      "A phased array design at millimetre-wave frequencies for radar."
    ));
    expect(isSendable(r)).toBe(true);
    expect(r.matchedGroups.length).toBeGreaterThan(0);
  });

  it("ignores ambiguous anchors without any RF context", () => {
    const r = verdict(paper(
      "Phased Array Beamforming for Underwater Acoustics",
      "An ultrasonic phased array beamforming study for underwater acoustics.",
      { journal: "Journal of the Acoustical Society of America" }
    ));
    expect(r.decision).toBe("reject");
  });

  it("counts a conditional term once an anchor is present", () => {
    const r = verdict(paper(
      "Deep Learning for Radar Imaging",
      "A convolutional network for radar imaging reconstruction."
    ));
    expect(isSendable(r)).toBe(true);
    expect(r.matchedGroups).toContain("conditional");
  });
});

describe("arXiv category gate", () => {
  it("lets a priority category through normally", () => {
    const r = verdict(paper(
      "Radar Signal Processing with Sparse Models",
      "Sparse recovery for radar signal processing.",
      { source: "arXiv", category: "eess.SP" }
    ));
    expect(isSendable(r)).toBe(true);
  });

  it("requires a radar_core match for a conditional category", () => {
    const r = verdict(paper(
      "Metamaterial Absorber Design",
      "A metamaterial absorber for microwave frequencies.",
      { source: "arXiv", category: "physics.optics" }
    ));
    // RF context exists, so the weak anchor counts, but there is no radar_core hit
    expect(r.decision).not.toBe("strong_accept");
  });

  it("demands a high score from an unrelated category", () => {
    const r = verdict(paper(
      "Electromagnetic Simulation of a Waveguide Component",
      "A waveguide component simulated with FDTD.",
      { source: "arXiv", category: "math.NA" }
    ));
    expect(r.decision).not.toBe("strong_accept");
  });
});

describe("decision tallies", () => {
  it("counts every decision bucket", () => {
    const papers = [
      paper("FMCW Radar for Automotive Target Detection Using CFAR", "cfar radar"),
      paper("5G Network Economics: A Survey", "economics"),
    ].map(p => scorePaper(p, compiled));
    const counts = countDecisions(papers);
    expect(counts.accept + counts.strong_accept + counts.review + counts.reject).toBe(2);
    expect(counts.reject).toBe(1);
  });
});