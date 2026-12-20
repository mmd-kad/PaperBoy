import { describe, it, expect } from "vitest";
import { PRESETS, PRESET_IDS, isPresetId, categoryPolicyFor, RF_CATEGORY_POLICY } from "../config/presets";
import { parseTaxonomy, validateImportedTaxonomy, anchorTermCount } from "../src/services/taxonomy";
import { compileTaxonomy, scorePaper, isSendable } from "../src/services/relevance";
import { deriveQueryKeywords, buildFetchPlan, MAX_QUERY_KEYWORDS } from "../src/services/query";
import { buildArxivQuery } from "../src/services/arxiv";
import { ALL_KEYWORDS, ARXIV_CATEGORIES } from "../config/keywords";

const paper = (title: string, abstract: string, categories: string[] = []): any => ({
  id: title, title, abstract, authors: ["A. Author"], url: "https://example.test", source: "arxiv",
  publishedDate: "2026-01-01", categories,
});

describe("presets", () => {
  it("ids are recognised", () => {
    for (const id of PRESET_IDS) expect(isPresetId(id)).toBe(true);
    expect(isPresetId("custom")).toBe(false);
    expect(isPresetId("nope")).toBe(false);
  });

  for (const id of ["rf", "ml", "biomedical"] as const) {
    it(`${id} parses and passes import validation`, () => {
      const t = parseTaxonomy(PRESETS[id].text);
      expect(validateImportedTaxonomy(t).ok).toBe(true);
      expect(anchorTermCount(t)).toBeGreaterThan(10);
      expect(Object.keys(t.sections).some(n => n.startsWith("exclude."))).toBe(true);
      expect(() => compileTaxonomy(t, PRESETS[id].categoryPolicy)).not.toThrow();
    });
  }

  it("blank parses, has no anchor terms and compiles", () => {
    const t = parseTaxonomy(PRESETS.blank.text);
    expect(anchorTermCount(t)).toBe(0);
    expect(() => compileTaxonomy(t, null)).not.toThrow();
  });

  it("category policy follows the field", () => {
    expect(categoryPolicyFor(undefined)).toBe(RF_CATEGORY_POLICY);
    expect(categoryPolicyFor("rf")).toBe(RF_CATEGORY_POLICY);
    expect(categoryPolicyFor("custom")).toBeNull();
  });

  it("the ML preset accepts an ML paper and rejects an RF one", () => {
    const c = compileTaxonomy(parseTaxonomy(PRESETS.ml.text), PRESETS.ml.categoryPolicy);
    const ml = scorePaper(paper(
      "Scaling laws for transformer language models with reinforcement learning from human feedback",
      "We study large language models trained with deep learning and reinforcement learning; a transformer architecture is fine-tuned.",
      ["cs.LG"]
    ), c);
    const rf = scorePaper(paper("A wideband microstrip patch antenna", "We design a patch antenna with a ground plane and measure S11.", ["eess.SP"]), c);
    expect(isSendable(ml)).toBe(true);
    expect(isSendable(rf)).toBe(false);
  });

  it("the biomedical preset accepts a medical imaging paper", () => {
    const c = compileTaxonomy(parseTaxonomy(PRESETS.biomedical.text), PRESETS.biomedical.categoryPolicy);
    const bio = scorePaper(paper(
      "Deep learning segmentation for medical imaging in MRI and CT",
      "A medical imaging study of magnetic resonance imaging for clinical diagnosis and tumor segmentation in patients.",
      ["eess.IV"]
    ), c);
    expect(isSendable(bio)).toBe(true);
  });
});

describe("query derivation", () => {
  it("RF and legacy deployments keep the hand-tuned keywords and categories", () => {
    const t = parseTaxonomy(PRESETS.rf.text);
    for (const field of [undefined, "rf"] as const) {
      const plan = buildFetchPlan(t, field);
      expect(plan.keywords).toEqual(ALL_KEYWORDS);
      expect(plan.categories).toEqual(ARXIV_CATEGORIES);
    }
  });

  it("a non-RF preset queries its own anchors and categories, not RF terms", () => {
    const t = parseTaxonomy(PRESETS.ml.text);
    const plan = buildFetchPlan(t, "ml");
    expect(plan.keywords.length).toBeGreaterThan(0);
    expect(plan.keywords.length).toBeLessThanOrEqual(MAX_QUERY_KEYWORDS);
    expect(plan.categories).toEqual(PRESETS.ml.arxivCategories);
    for (const k of plan.keywords) expect(ALL_KEYWORDS).not.toContain(k);
    const q = buildArxivQuery(plan.keywords, plan.categories, "2026-01-01T00:00:00Z", "2026-01-08T00:00:00Z");
    expect(q).toContain("cat:cs.LG");
    expect(q).not.toMatch(/eess\.SP|antenna/);
  });

  it("an imported (custom) taxonomy searches its anchors with no category gate", () => {
    const t = parseTaxonomy(`[include.ocean_core]\ncoral reef\nocean acidification\nmarine heatwave\n\n[include.ocean_methods]\nsatellite altimetry\nargo float\n\n[exclude.title]\nerratum\n`);
    const plan = buildFetchPlan(t, "custom");
    expect(plan.categories).toEqual([]);
    expect(plan.keywords).toEqual(["coral reef", "satellite altimetry", "ocean acidification", "argo float", "marine heatwave"]);
    const q = buildArxivQuery(plan.keywords, plan.categories, "2026-01-01T00:00:00Z", "2026-01-08T00:00:00Z");
    expect(q).not.toContain("cat:");
    expect(q).toContain('all:"coral reef"');
  });

  it("caps the number of query terms and skips very short ones", () => {
    const many = Array.from({ length: 50 }, (_, i) => `term number ${i}`).join("\n");
    const t = parseTaxonomy(`[include.x_core]\necg\n${many}\n`);
    const k = deriveQueryKeywords(t);
    expect(k.length).toBe(MAX_QUERY_KEYWORDS);
    expect(k).not.toContain("ecg");
  });
});
