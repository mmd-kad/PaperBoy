// What to ask the paper APIs for. In every field the search terms come from the
// active taxonomy (the topic list the owner can /export, edit and send back), so an
// edited or imported list changes what is fetched, not only what is kept.
//
// Order of the term universe:
//   1. [include.keywords]  the owner's own keywords
//   2. include.* anchors   section by section
//   3. weak anchors        (still need a context word to count in the filter)
//   4. [search.*]          extra search-only words
//
// Terms are split into chunks of MAX_QUERY_KEYWORDS (one API request per chunk per
// source). A run searches at most MAX_QUERY_CHUNKS_PER_RUN chunks so it stays inside
// the free plan's 50-subrequest limit:
//   - chunk 1 ("priority") = the owner's keywords + terms added since the last run,
//     topped up with the first terms of every section (the broad, important ones);
//   - the remaining chunks rotate through everything else with a cursor kept in KV,
//     so every term is searched within a few days (see describeCoverage()).
// Small topic lists (up to MAX_QUERY_CHUNKS_PER_RUN chunks of terms) are searched
// in full on every run.

import { Taxonomy } from "./taxonomy";
import { FieldId, PRESETS } from "../../config/presets";

/** arXiv and Crossref both handle ~20 OR-ed phrases comfortably in one request. */
export const MAX_QUERY_KEYWORDS = 20;
/** Chunks per run. Budget: arXiv ≤5 pages + Crossref ≤3 + Semantic Scholar 1 + update check 1. */
export const MAX_QUERY_CHUNKS_PER_RUN = 3;
export const QUERY_STATE_KEY = "query:state";

export interface QueryState {
  /** Rotation position in the "rest" list (in chunks). */
  cursor: number;
  /** Every term that existed at the last run; anything not in here is new. */
  known: string[];
}

export interface FetchPlan {
  /** One entry per API request: the OR-ed terms for that request. */
  chunks: string[][];
  /** arXiv categories, OR-ed into the FIRST arXiv chunk only. */
  categories: string[];
  /** Flattened, for logging and legacy callers. */
  keywords: string[];
  /** Total number of searchable terms in the topic list. */
  totalTerms: number;
  /** Runs needed to search every term at least once. */
  cycleRuns: number;
  /** Next state to store after the run. */
  nextState: QueryState;
}

function clean(term: string): string {
  return term.trim().replace(/\s+/g, " ");
}

function pushUnique(list: string[], seen: Set<string>, term: string): void {
  const t = clean(term);
  if (t.length < 2 || seen.has(t)) return;
  seen.add(t);
  list.push(t);
}

/** Every searchable term, in priority order, de-duplicated. */
export function searchUniverse(taxonomy: Taxonomy): string[] {
  const sections = Object.values(taxonomy.sections);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const role of ["keyword", "anchor", "weak_anchor", "search"] as const) {
    for (const s of sections.filter(x => x.role === role)) for (const term of s.terms) pushUnique(out, seen, term);
  }
  return out;
}

/** The first terms of each anchor/search section, round-robin (the broad "head" terms). */
function sectionHeads(taxonomy: Taxonomy): string[] {
  const lists = Object.values(taxonomy.sections)
    // Weak anchors are left to the rotation: many are broad words ("transformer",
    // "classification") that would flood the every-run request.
    .filter(s => s.role === "anchor" || s.role === "search")
    .map(s => s.terms.map(clean));
  const out: string[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map(l => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) pushUnique(out, seen, l[i]);
  return out;
}

export function chunkTerms(terms: string[], size: number = MAX_QUERY_KEYWORDS): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < terms.length; i += size) chunks.push(terms.slice(i, i + size));
  return chunks;
}

/** Kept for compatibility: the priority terms of a fresh plan. */
export function deriveQueryKeywords(taxonomy: Taxonomy, max: number = MAX_QUERY_KEYWORDS): string[] {
  return buildFetchPlan(taxonomy, "custom", null).chunks[0]?.slice(0, max) ?? [];
}

export function categoriesFor(field: FieldId | undefined): string[] {
  if (!field || field === "rf") return PRESETS.rf.arxivCategories;
  if (field === "custom" || field === "blank") return [];
  return PRESETS[field].arxivCategories;
}

/**
 * Build this run's requests. Pure: state in, plan (with the next state) out.
 * `state` null = first run: nothing counts as "new", everything starts in rotation.
 */
export function buildFetchPlan(
  taxonomy: Taxonomy,
  field: FieldId | undefined,
  state: QueryState | null = null,
  maxChunks: number = MAX_QUERY_CHUNKS_PER_RUN
): FetchPlan {
  const universe = searchUniverse(taxonomy);
  const categories = categoriesFor(field);
  const known = new Set(state?.known ?? universe);
  const all = chunkTerms(universe);

  // Small lists: search everything every run.
  if (all.length <= maxChunks) {
    return {
      chunks: all,
      categories,
      keywords: universe,
      totalTerms: universe.length,
      cycleRuns: 1,
      nextState: { cursor: 0, known: universe },
    };
  }

  // Priority chunk: own keywords, then new terms, then section heads.
  const priority: string[] = [];
  const seen = new Set<string>();
  const keywordTerms = Object.values(taxonomy.sections).filter(s => s.role === "keyword").flatMap(s => s.terms);
  for (const t of keywordTerms) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);
  for (const t of universe) if (priority.length < MAX_QUERY_KEYWORDS && !known.has(t)) pushUnique(priority, seen, t);
  for (const t of sectionHeads(taxonomy)) if (priority.length < MAX_QUERY_KEYWORDS) pushUnique(priority, seen, t);

  // Everything else rotates.
  const rest = universe.filter(t => !seen.has(t));
  const restChunks = chunkTerms(rest);
  const perRun = Math.max(1, maxChunks - 1);
  const start = restChunks.length ? ((state?.cursor ?? 0) % restChunks.length + restChunks.length) % restChunks.length : 0;
  const rotating: string[][] = [];
  for (let i = 0; i < Math.min(perRun, restChunks.length); i++) rotating.push(restChunks[(start + i) % restChunks.length]);

  const chunks = [priority, ...rotating].filter(c => c.length > 0);
  return {
    chunks,
    categories,
    keywords: chunks.flat(),
    totalTerms: universe.length,
    cycleRuns: Math.max(1, Math.ceil(restChunks.length / perRun)),
    nextState: { cursor: restChunks.length ? (start + perRun) % restChunks.length : 0, known: universe },
  };
}

export async function loadQueryState(env: { PAPER_KV: { get(k: string): Promise<string | null> } }): Promise<QueryState | null> {
  const raw = await env.PAPER_KV.get(QUERY_STATE_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s && typeof s.cursor === "number" && Array.isArray(s.known)) return s as QueryState;
  } catch {
    // ignore and start fresh
  }
  return null;
}

export async function saveQueryState(env: { PAPER_KV: { put(k: string, v: string): Promise<void> } }, state: QueryState): Promise<void> {
  await env.PAPER_KV.put(QUERY_STATE_KEY, JSON.stringify(state));
}

/** "Searches all 97 terms every 2 days" style sentence for /config. */
export function describeCoverage(plan: Pick<FetchPlan, "totalTerms" | "cycleRuns">): string {
  if (plan.totalTerms === 0) return "No search terms yet.";
  if (plan.cycleRuns <= 1) return `All ${plan.totalTerms} terms are searched on every run.`;
  return `${plan.totalTerms} terms: your keywords, new terms and each section's first terms are searched every run; the rest rotate, so every term is searched at least once every ${plan.cycleRuns} runs.`;
}
