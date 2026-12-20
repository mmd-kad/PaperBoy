// What to ask the paper APIs for. RF (and legacy deployments without a chosen field)
// keep the original hand-tuned keyword list and arXiv categories; every other field
// derives its search terms from the active taxonomy, so a non-RF preset or an
// imported taxonomy actually fetches papers from that field.

import { Taxonomy } from "./taxonomy";
import { FieldId, PRESETS } from "../../config/presets";

/** arXiv and Crossref both handle ~20 OR-ed phrases comfortably in one request. */
export const MAX_QUERY_KEYWORDS = 20;

export interface FetchPlan {
  keywords: string[];
  categories: string[];
}

/**
 * Anchor terms, taken round-robin across the include.* anchor sections so every
 * section is represented. Very short terms (e.g. "ecg") are kept only when the
 * list would otherwise be thin, because they make broad full-text queries noisy.
 */
export function deriveQueryKeywords(taxonomy: Taxonomy, max: number = MAX_QUERY_KEYWORDS): string[] {
  const anchors = Object.values(taxonomy.sections)
    .filter(s => s.role === "anchor")
    .map(s => s.terms.filter(term => term.length >= 4));
  const picked: string[] = [];
  const longest = Math.max(0, ...anchors.map(a => a.length));
  for (let i = 0; i < longest && picked.length < max; i++) {
    for (const terms of anchors) {
      const term = terms[i];
      if (term && !picked.includes(term)) picked.push(term);
      if (picked.length >= max) break;
    }
  }
  return picked;
}

export function buildFetchPlan(taxonomy: Taxonomy, field: FieldId | undefined): FetchPlan {
  if (!field || field === "rf") {
    return { keywords: PRESETS.rf.queryKeywords!, categories: PRESETS.rf.arxivCategories };
  }
  const categories = field === "custom" ? [] : PRESETS[field].arxivCategories;
  return { keywords: deriveQueryKeywords(taxonomy), categories };
}
