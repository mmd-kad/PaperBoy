import { describe, expect, it } from "vitest";
import {
  parseTaxonomy,
  defaultTaxonomy,
  addTerm,
  removeTerm,
  diffTaxonomy,
  validateImportedTaxonomy,
  serializeTaxonomy,
} from "../src/services/taxonomy";

describe("diffTaxonomy (the /import confirmation)", () => {
  it("reports added and removed terms per section", () => {
    let edited = addTerm(defaultTaxonomy(), "include.radar_core", "quantum illumination").taxonomy;
    edited = addTerm(edited, "exclude.soft_abstract", "weather radar").taxonomy;
    edited = removeTerm(edited, "include.radar_core", "radar").taxonomy;

    const diff = diffTaxonomy(defaultTaxonomy(), edited);
    expect(diff.added).toContainEqual({ section: "include.radar_core", term: "quantum illumination" });
    expect(diff.added).toContainEqual({ section: "exclude.soft_abstract", term: "weather radar" });
    expect(diff.removed).toContainEqual({ section: "include.radar_core", term: "radar" });
    expect(diff.termCount).toBe(diff.previousTermCount + 1);
  });

  it("reports an empty diff for an identical file", () => {
    const diff = diffTaxonomy(defaultTaxonomy(), defaultTaxonomy());
    expect(diff.added).toHaveLength(0);
    expect(diff.removed).toHaveLength(0);
  });

  it("detects whole sections appearing and disappearing", () => {
    const withExtra = parseTaxonomy("[include.radar_core]\nradar\n[include.custom]\nmy term\n");
    const diff = diffTaxonomy(defaultTaxonomy(), withExtra);
    expect(diff.sectionsAdded).toContain("include.custom");
    expect(diff.sectionsRemoved.length).toBeGreaterThan(0);
  });

  it("survives an export -> edit -> import round trip", () => {
    const exported = serializeTaxonomy(defaultTaxonomy());
    const reimported = parseTaxonomy(exported);
    const diff = diffTaxonomy(defaultTaxonomy(), reimported);
    expect(diff.added).toHaveLength(0);
    expect(diff.removed).toHaveLength(0);
  });
});

describe("validateImportedTaxonomy", () => {
  it("accepts a sane taxonomy", () => {
    expect(validateImportedTaxonomy(defaultTaxonomy()).ok).toBe(true);
  });

  it("refuses an empty or unrelated file", () => {
    expect(validateImportedTaxonomy(parseTaxonomy("just some prose\nno sections here")).ok).toBe(false);
  });

  it("refuses a file with no anchor section", () => {
    const noAnchors = parseTaxonomy("[exclude.titles]\nsome title\n[include.conditional]\n5g\n");
    const result = validateImportedTaxonomy(noAnchors);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("No keywords found");
  });

  it("accepts a short list of the owner's own keywords", () => {
    const tiny = parseTaxonomy("[include.keywords]\ngraph neural network\nprotein folding\n");
    expect(validateImportedTaxonomy(tiny).ok).toBe(true);
  });

  it("explains a file with no section headers in plain words", () => {
    const result = validateImportedTaxonomy(parseTaxonomy("graph neural network\nprotein folding\n"));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("[include.keywords]");
  });
});