// Taxonomy store: parse/serialize the human-editable [section] .txt, persist in KV.

import {
  DEFAULT_TAXONOMY,
  TAXONOMY_KEY,
  SECTION_ORDER,
  SectionRole,
  roleForSection,
  EXPORT_GUIDE,
  EXPORT_GUIDE_MARKER,
} from "../../config/taxonomy";

export interface TaxonomySection {
  name: string;
  role: SectionRole;
  terms: string[];
}

export interface Taxonomy {
  sections: Record<string, TaxonomySection>;
  raw: string;
  updatedAt?: string;
}

/** Parse the [section] text format. Comments and blank lines are ignored. */
export function parseTaxonomy(raw: string): Taxonomy {
  const sections: Record<string, TaxonomySection> = {};
  let current: TaxonomySection | null = null;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      const name = header[1].trim().toLowerCase();
      if (!sections[name]) {
        sections[name] = { name, role: roleForSection(name), terms: [] };
      }
      current = sections[name];
      continue;
    }

    if (!current) continue;
    const term = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (!current.terms.includes(term)) current.terms.push(term);
  }

  return { sections, raw };
}

/** Serialize back to the .txt format, sections in canonical order. */
export function serializeTaxonomy(t: Taxonomy): string {
  const lines: string[] = [
    "# Paper Sift relevance taxonomy — one term per line, [section] headers, # comments",
  ];
  for (const name of orderedSectionNames(t)) {
    lines.push("", "[" + name + "]");
    lines.push(...t.sections[name].terms);
  }
  return lines.join("\n") + "\n";
}

/** Section names: canonical order first, then any extra sections the user created. */
export function orderedSectionNames(t: Taxonomy): string[] {
  const known = SECTION_ORDER.filter(n => t.sections[n]);
  const extra = Object.keys(t.sections).filter(n => !SECTION_ORDER.includes(n)).sort();
  return [...known, ...extra];
}

export function defaultTaxonomy(): Taxonomy {
  return parseTaxonomy(DEFAULT_TAXONOMY);
}

export function sectionCounts(t: Taxonomy): Array<{ name: string; role: SectionRole; count: number }> {
  return orderedSectionNames(t).map(name => ({
    name,
    role: t.sections[name].role,
    count: t.sections[name].terms.length,
  }));
}

/** Read the taxonomy from KV, seeding the default on first use. */
export async function loadTaxonomy(env: any): Promise<Taxonomy> {
  const stored = await env.PAPER_KV.get(TAXONOMY_KEY);
  if (stored && stored.trim()) return parseTaxonomy(stored);

  const seed = defaultTaxonomy();
  await env.PAPER_KV.put(TAXONOMY_KEY, seed.raw);
  return seed;
}

export async function saveTaxonomy(env: any, t: Taxonomy): Promise<Taxonomy> {
  const raw = serializeTaxonomy(t);
  const next: Taxonomy = { ...parseTaxonomy(raw), raw, updatedAt: new Date().toISOString() };
  await env.PAPER_KV.put(TAXONOMY_KEY, raw);
  return next;
}

/** Add a term to a section (creating the section if needed). */
/** "keywords" -> "include.keywords"; "radar_core" -> "include.radar_core" when that exists. */
export function resolveSectionName(t: Taxonomy, section: string): string {
  const name = section.trim().toLowerCase();
  if (name.includes(".")) return name;
  if (name === "keywords" || name === "keyword") return "include.keywords";
  const match = Object.keys(t.sections).find(n => n.endsWith("." + name));
  return match || name;
}

export function addTerm(t: Taxonomy, section: string, term: string): { ok: boolean; message: string; taxonomy: Taxonomy } {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  if (!value) return { ok: false, message: "Empty term.", taxonomy: t };

  const target = t.sections[name] ?? { name, role: roleForSection(name), terms: [] };
  if (target.terms.includes(value)) {
    return { ok: false, message: "Already in [" + name + "].", taxonomy: t };
  }
  target.terms.push(value);
  return {
    ok: true,
    message: 'Added "' + value + '" to [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: target } },
  };
}

/** Remove a term from a section. */
export function removeTerm(t: Taxonomy, section: string, term: string): { ok: boolean; message: string; taxonomy: Taxonomy } {
  const name = resolveSectionName(t, section);
  const value = term.trim().toLowerCase().replace(/\s+/g, " ");
  const target = t.sections[name];
  if (!target) return { ok: false, message: "Unknown section [" + name + "].", taxonomy: t };

  const index = target.terms.indexOf(value);
  if (index === -1) return { ok: false, message: '"' + value + '" is not in [' + name + "].", taxonomy: t };

  const terms = target.terms.slice();
  terms.splice(index, 1);
  return {
    ok: true,
    message: 'Removed "' + value + '" from [' + name + "].",
    taxonomy: { ...t, sections: { ...t.sections, [name]: { ...target, terms } } },
  };
}
export interface TaxonomyDiff {
  added: Array<{ section: string; term: string }>;
  removed: Array<{ section: string; term: string }>;
  sectionsAdded: string[];
  sectionsRemoved: string[];
  termCount: number;
  previousTermCount: number;
}

/** What changed between two taxonomies, for the /import confirmation. */
export function diffTaxonomy(before: Taxonomy, after: Taxonomy): TaxonomyDiff {
  const added: Array<{ section: string; term: string }> = [];
  const removed: Array<{ section: string; term: string }> = [];
  const sectionsAdded: string[] = [];
  const sectionsRemoved: string[] = [];

  for (const name of orderedSectionNames(after)) {
    if (!before.sections[name]) {
      sectionsAdded.push(name);
      for (const term of after.sections[name].terms) added.push({ section: name, term });
      continue;
    }
    const previous = new Set(before.sections[name].terms);
    for (const term of after.sections[name].terms) {
      if (!previous.has(term)) added.push({ section: name, term });
    }
  }

  for (const name of orderedSectionNames(before)) {
    if (!after.sections[name]) {
      sectionsRemoved.push(name);
      continue;
    }
    const current = new Set(after.sections[name].terms);
    for (const term of before.sections[name].terms) {
      if (!current.has(term)) removed.push({ section: name, term });
    }
  }

  const count = (tax: Taxonomy) =>
    Object.values(tax.sections).reduce((sum, section) => sum + section.terms.length, 0);

  return {
    added,
    removed,
    sectionsAdded,
    sectionsRemoved,
    termCount: count(after),
    previousTermCount: count(before),
  };
}

/**
 * Validate an uploaded taxonomy before it replaces a working one. Refuses files that
 * are clearly not a taxonomy rather than wiping the live config with them.
 */
export function validateImportedTaxonomy(tax: Taxonomy): { ok: boolean; reason?: string } {
  const names = Object.keys(tax.sections);
  if (names.length === 0) {
    return {
      ok: false,
      reason:
        "No [section] headers found. Put your keywords under a line that says [include.keywords] (use /export to get a file to start from).",
    };
  }

  const includeTerms = Object.values(tax.sections)
    .filter(s => s.role === "anchor" || s.role === "keyword")
    .reduce((sum, s) => sum + s.terms.length, 0);
  if (includeTerms === 0) {
    return {
      ok: false,
      reason:
        "No keywords found. Add at least one line under [include.keywords] (or another [include.…] section). Lines starting with # are ignored.",
    };
  }

  return { ok: true };
}

/** The /export file: a plain-words editing guide on top, then the list itself. */
export function exportTaxonomyText(t: Taxonomy): string {
  const body = t.raw && t.raw.trim() ? t.raw : serializeTaxonomy(t);
  if (body.includes(EXPORT_GUIDE_MARKER)) return body;
  // Make sure the owner always sees where their own keywords go.
  const withKeywords = /^\s*\[include\.keywords\]\s*$/im.test(body)
    ? body
    : "[include.keywords]\n# Your own keywords, one per line.\n\n" + body;
  return EXPORT_GUIDE + "\n" + withKeywords;
}

/** Number of terms in anchor sections: zero means "no topics yet" (e.g. the blank preset). */
export function anchorTermCount(t: Taxonomy): number {
  return Object.values(t.sections)
    .filter(s => s.role === "anchor" || s.role === "keyword")
    .reduce((sum, s) => sum + s.terms.length, 0);
}
