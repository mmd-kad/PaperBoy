import { describe, expect, it } from "vitest";
import {
  parseTaxonomy,
  serializeTaxonomy,
  defaultTaxonomy,
  addTerm,
  removeTerm,
  orderedSectionNames,
  sectionCounts,
} from "../src/services/taxonomy";
import { roleForSection, SECTION_ORDER } from "../config/taxonomy";

describe("roleForSection", () => {
  it("maps every canonical section to a role", () => {
    expect(roleForSection("include.radar_core")).toBe("anchor");
    expect(roleForSection("include.weak_anchor")).toBe("weak_anchor");
    expect(roleForSection("include.conditional")).toBe("conditional");
    expect(roleForSection("context.rf")).toBe("context");
    expect(roleForSection("exclude.hard_title")).toBe("hard_title");
    expect(roleForSection("exclude.soft_abstract")).toBe("soft_abstract");
    expect(roleForSection("exclude.titles")).toBe("titles");
  });
});

describe("parseTaxonomy", () => {
  it("reads sections, ignores comments and blank lines", () => {
    const tax = parseTaxonomy(`
# a comment
[include.radar_core]
radar
  fmcw
# another comment

[exclude.titles]
A Survey of Radar Charts
`);
    expect(tax.sections["include.radar_core"].terms).toEqual(["radar", "fmcw"]);
    expect(tax.sections["exclude.titles"].terms).toEqual(["a survey of radar charts"]);
    expect(tax.sections["include.radar_core"].role).toBe("anchor");
  });

  it("dedupes repeated terms", () => {
    const tax = parseTaxonomy("[include.antennas]\nantenna array\nantenna array\n");
    expect(tax.sections["include.antennas"].terms).toEqual(["antenna array"]);
  });

  it("orders known sections before ad-hoc ones", () => {
    const tax = parseTaxonomy("[zzz.custom]\nx\n[include.radar_core]\nradar\n");
    const names = orderedSectionNames(tax);
    expect(names[0]).toBe("include.radar_core");
    expect(names[names.length - 1]).toBe("zzz.custom");
  });
});

describe("editing (the /add and /remove commands)", () => {
  it("adds a term and reports it", () => {
    const result = addTerm(defaultTaxonomy(), "include.radar_core", "Photonics Radar");
    expect(result.ok).toBe(true);
    expect(result.message).toContain("photonics radar");
    expect(result.taxonomy.sections["include.radar_core"].terms).toContain("photonics radar");
  });

  it("refuses a duplicate", () => {
    const once = addTerm(defaultTaxonomy(), "include.radar_core", "radar");
    expect(once.ok).toBe(false);
    expect(once.message).toContain("Already");
  });

  it("removes a term", () => {
    const result = removeTerm(defaultTaxonomy(), "include.radar_core", "radar");
    expect(result.ok).toBe(true);
    expect(result.taxonomy.sections["include.radar_core"].terms).not.toContain("radar");
  });

  it("reports unknown sections and missing terms", () => {
    expect(removeTerm(defaultTaxonomy(), "include.nope", "x").ok).toBe(false);
    expect(removeTerm(defaultTaxonomy(), "include.radar_core", "not-a-term").ok).toBe(false);
  });

  it("survives a serialize -> parse round trip", () => {
    const edited = addTerm(defaultTaxonomy(), "exclude.soft_abstract", "weather radar").taxonomy;
    const reparsed = parseTaxonomy(serializeTaxonomy(edited));
    expect(reparsed.sections["exclude.soft_abstract"].terms).toContain("weather radar");
    expect(reparsed.sections["include.radar_core"].terms.length).toBe(
      edited.sections["include.radar_core"].terms.length
    );
  });
});

describe("default taxonomy sanity", () => {
  it("ships every canonical section, with the weak anchors in their own section", () => {
    const tax = defaultTaxonomy();
    for (const name of SECTION_ORDER) {
      expect(tax.sections[name], name).toBeDefined();
    }
    expect(tax.sections["include.weak_anchor"].terms).toContain("phased array");
    expect(tax.sections["include.radar_core"].terms).toContain("radar");
    // ambiguous acronyms must not be standalone anchors
    expect(tax.sections["include.radar_core"].terms).not.toContain("beamforming");
  });

  it("reports counts per section for /config", () => {
    const rows = sectionCounts(defaultTaxonomy());
    const radar = rows.find(r => r.name === "include.radar_core");
    expect(radar?.count).toBeGreaterThan(10);
    expect(radar?.role).toBe("anchor");
  });
});