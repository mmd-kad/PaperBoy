import { describe, it, expect } from "vitest";
import { PRESETS, PRESET_IDS, isPresetId, categoryPolicyFor, RF_CATEGORY_POLICY } from "../config/presets";
import { parseTaxonomy, validateImportedTaxonomy, anchorTermCount, exportTaxonomyText, addTerm } from "../src/services/taxonomy";
import { compileTaxonomy, scorePaper, isSendable } from "../src/services/relevance";
import {
  deriveQueryKeywords,
  buildFetchPlan,
  searchUniverse,
  chunkTerms,
  MAX_QUERY_KEYWORDS,
  MAX_QUERY_CHUNKS_PER_RUN,
} from "../src/services/query";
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
  const universeOf = (text: string) => searchUniverse(parseTaxonomy(text));

  it("RF searches come from the RF topic list and still cover the old hand-tuned keywords", () => {
    const t = parseTaxonomy(PRESETS.rf.text);
    const universe = searchUniverse(t);
    // Every old fixed keyword is still searched (as is, or via a more specific phrase).
    const norm = (s: string) => s.toLowerCase().replace(/-/g, " ");
    for (const k of ALL_KEYWORDS) {
      const kk = norm(k);
      expect(universe.some(u => norm(u) === kk || norm(u).includes(kk) || kk.includes(norm(u))), k).toBe(true);
    }
    for (const field of [undefined, "rf"] as const) {
      const plan = buildFetchPlan(t, field, null);
      expect(plan.categories).toEqual(ARXIV_CATEGORIES);
      expect(plan.chunks.length).toBeLessThanOrEqual(MAX_QUERY_CHUNKS_PER_RUN);
      for (const c of plan.chunks) expect(c.length).toBeLessThanOrEqual(MAX_QUERY_KEYWORDS);
    }
  });

  it("an edit to the RF list changes what is searched (no fixed list any more)", () => {
    const t = parseTaxonomy(PRESETS.rf.text.replace("[include.keywords]\n", "[include.keywords]\ngraphene plasmonics\n"));
    const plan = buildFetchPlan(t, "rf", null);
    expect(plan.chunks[0][0]).toBe("graphene plasmonics");
  });

  it("a non-RF preset queries its own terms and categories, not RF terms", () => {
    const t = parseTaxonomy(PRESETS.ml.text);
    const plan = buildFetchPlan(t, "ml", null);
    expect(plan.keywords.length).toBeGreaterThan(0);
    expect(plan.categories).toEqual(PRESETS.ml.arxivCategories);
    expect(plan.keywords).not.toContain("radar");
    const q = buildArxivQuery(plan.chunks[0], plan.categories, "2026-01-01T00:00:00Z", "2026-01-08T00:00:00Z");
    expect(q).toContain("cat:cs.LG");
    expect(q).not.toMatch(/eess\.SP|antenna/);
  });

  it("a small custom list is searched in full on every run, keywords first, no categories", () => {
    const t = parseTaxonomy(`[include.keywords]\nmarine heatwave\n\n[include.ocean_core]\ncoral reef\nocean acidification\n\n[exclude.titles]\nerratum\n`);
    const plan = buildFetchPlan(t, "custom", null);
    expect(plan.categories).toEqual([]);
    expect(plan.chunks).toEqual([["marine heatwave", "coral reef", "ocean acidification"]]);
    expect(plan.cycleRuns).toBe(1);
    const q = buildArxivQuery(plan.chunks[0], plan.categories, "2026-01-01T00:00:00Z", "2026-01-08T00:00:00Z");
    expect(q).not.toContain("cat:");
    expect(q).toContain('all:"coral reef"');
  });

  it("never drops terms: a long list is chunked and rotated until every term is searched", () => {
    const many = Array.from({ length: 130 }, (_, i) => `term number ${i}`).join("\n");
    const t = parseTaxonomy(`[include.x_core]\n${many}\n`);
    const universe = searchUniverse(t);
    expect(universe.length).toBe(130);
    const searched = new Set<string>();
    let state = null as any;
    let plan = buildFetchPlan(t, "custom", state);
    for (let run = 0; run < plan.cycleRuns; run++) {
      plan = buildFetchPlan(t, "custom", state);
      expect(plan.chunks.length).toBeLessThanOrEqual(MAX_QUERY_CHUNKS_PER_RUN);
      for (const c of plan.chunks) {
        expect(c.length).toBeLessThanOrEqual(MAX_QUERY_KEYWORDS);
        c.forEach(x => searched.add(x));
      }
      state = plan.nextState;
    }
    expect(searched.size).toBe(130);
    expect(chunkTerms(universe).length).toBe(7);
  });

  it("a term added since the last run is searched on the very next run, even at the end of a long list", () => {
    const many = Array.from({ length: 130 }, (_, i) => `term number ${i}`).join("\n");
    const before = parseTaxonomy(`[include.x_core]\n${many}\n`);
    const first = buildFetchPlan(before, "custom", null);
    const after = parseTaxonomy(`[include.x_core]\n${many}\nbrand new topic\n`);
    const next = buildFetchPlan(after, "custom", first.nextState);
    expect(next.chunks[0]).toContain("brand new topic");
    // And only once: the run after that treats it as known.
    const later = buildFetchPlan(after, "custom", next.nextState);
    expect(later.nextState.known).toContain("brand new topic");
  });

  it("the owner's keywords lead the priority chunk on every run", () => {
    const many = Array.from({ length: 130 }, (_, i) => `term number ${i}`).join("\n");
    const t = parseTaxonomy(`[include.x_core]\n${many}\n\n[include.keywords]\nmy topic\n`);
    let state = null as any;
    for (let run = 0; run < 4; run++) {
      const plan = buildFetchPlan(t, "custom", state);
      expect(plan.chunks[0][0]).toBe("my topic");
      state = plan.nextState;
    }
  });

  it("search-only words are searched but never score", () => {
    expect(universeOf("[include.a_core]\nalpha topic\n[search.extra]\nbroad word\n")).toEqual(["alpha topic", "broad word"]);
    const c = compileTaxonomy(parseTaxonomy("[include.a_core]\nalpha topic\n[search.extra]\nbroad word\n"), null);
    expect(scorePaper(paper("A broad word paper", "Only the broad word appears."), c).decision).toBe("reject");
  });

  it("deriveQueryKeywords still returns the first chunk", () => {
    const t = parseTaxonomy(`[include.x_core]\nalpha one\nbeta two\n`);
    expect(deriveQueryKeywords(t)).toEqual(["alpha one", "beta two"]);
  });
});

describe("own keywords through the filter (custom .txt end to end)", () => {
  const txt = "# my file\n[include.keywords]\nspin qubit\nquantum dot\n\n[exclude.hard_title]\nerratum\n";

  it("a paper mentioning one keyword in the abstract is delivered", () => {
    const t = parseTaxonomy(txt);
    expect(validateImportedTaxonomy(t).ok).toBe(true);
    const c = compileTaxonomy(t, categoryPolicyFor("custom"));
    const s = scorePaper(paper("Coherent control in silicon", "We demonstrate a spin qubit with long coherence."), c);
    expect(isSendable(s)).toBe(true);
  });

  it("a keyword in the title alone is delivered too, and exclusions still win", () => {
    const c = compileTaxonomy(parseTaxonomy(txt), categoryPolicyFor("custom"));
    expect(isSendable(scorePaper(paper("Quantum dot lasers", ""), c))).toBe(true);
    expect(isSendable(scorePaper(paper("Erratum: spin qubit results", "spin qubit"), c))).toBe(false);
    expect(isSendable(scorePaper(paper("Unrelated work", "Nothing relevant here."), c))).toBe(false);
  });

  it("an RF user's own keyword is delivered even from an arXiv category outside RF", () => {
    const t = parseTaxonomy(PRESETS.rf.text.replace("[include.keywords]\n", "[include.keywords]\ngraphene plasmonics\n"));
    const c = compileTaxonomy(t, categoryPolicyFor("rf"));
    const p = { ...paper("Tunable graphene plasmonics", "We study graphene plasmonics in the infrared."), source: "arXiv: cond-mat.mes-hall", category: "cond-mat.mes-hall" };
    expect(isSendable(scorePaper(p, c))).toBe(true);
  });

  it("the export file explains how to edit and round-trips through import", () => {
    const t = parseTaxonomy(PRESETS.ml.text);
    const out = exportTaxonomyText(t);
    expect(out).toContain("HOW TO EDIT THIS FILE");
    expect(out).toContain("[include.keywords]");
    const back = parseTaxonomy(out.replace("[include.keywords]\n", "[include.keywords]\nworld model\n"));
    expect(validateImportedTaxonomy(back).ok).toBe(true);
    expect(back.sections["include.keywords"].terms).toEqual(["world model"]);
    expect(Object.keys(back.sections).length).toBe(Object.keys(t.sections).length);
  });

  it("/add accepts the short section name", () => {
    const r = addTerm(parseTaxonomy(PRESETS.rf.text), "keywords", "Graphene Plasmonics");
    expect(r.ok).toBe(true);
    expect(r.taxonomy.sections["include.keywords"].terms).toContain("graphene plasmonics");
  });
});
