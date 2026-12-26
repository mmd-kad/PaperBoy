// Semantic layer for the relevance gate (v1.7.2).
//
// Pure JS, no API, no embeddings service: TF-IDF cosine between the paper
// (title weighted x3, abstract x1, venue x0.5) and one profile document per
// taxonomy topic section. Phrases that live in the same section are treated
// as related concepts, so a paper about "electronic beam steering" scores
// against the weak_anchor profile that also contains "phased array" even
// when the exact anchor phrase never appears. That is the whole trick:
// concept groups come from the owner's own taxonomy structure, not from a
// shipped synonym dictionary that would only fit one field.
//
// Feedback learning lives here too: liked/disliked term centroids in KV
// (learn:centroid), updated on each owner vote, plus a slow auto-threshold
// adjustment driven by the 👍/👎 precision proxy. Everything is bounded so
// learning can nudge ranking, never hijack it.

import type { Taxonomy } from "./taxonomy";

export const LEARN_KEY = "learn:centroid";

/** Semantic similarity at/above this can rescue a no-anchor paper to /review. */
export const SEMANTIC_RESCUE_MIN = 0.3;
/** Max points the semantic layer may add to the keyword score. */
export const SEMANTIC_MAX_POINTS = 2;
/** Max points (either direction) feedback similarity may add. */
export const FEEDBACK_MAX_POINTS = 1.5;
/** Auto-threshold adjustment bounds (added to the accept threshold). */
export const THRESHOLD_ADJ_MIN = -0.5;
export const THRESHOLD_ADJ_MAX = 1.5;

const STOPWORDS = new Set(
  ("a an the and or of for in on to with by from at as is are was were be been " +
    "we our this that these those it its using use used based via per et al " +
    "paper study results method approach proposed novel new analysis design " +
    "system systems performance show shows shown demonstrate demonstrates " +
    "however also can could may might than then into over under between " +
    "two three one first second high low large small").split(" ")
);

/** Stem-lite: same crude plural folding as relevance.ts, plus -ing/-ed/-ation. */
export function stemLite(word: string): string {
  let w = word;
  if (w.length > 6 && w.endsWith("ation")) w = w.slice(0, -5) + "ate";
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length <= 3) return w;
  if (w.endsWith("ss") || w.endsWith("us") || w.endsWith("is") || w.endsWith("ics")) return w;
  if (w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}

/**
 * Starter concept expansions: wording variants that imply a field context
 * word. Deliberately tiny — the main concept grouping is taxonomy-derived
 * (phrases sharing a section). "Electronic beam steering" implies RF even
 * when the abstract never says antenna/radar/microwave; ultrasonic phased
 * arrays get no such implication and stay out without real context.
 */
const CONCEPT_EXPANSIONS = new Map<string, string[]>([
  ["electronic", ["rf"]],
  ["electronically", ["rf"]],
  ["radiating", ["antenna"]],
  ["sidelobe", ["antenna", "array"]],
  ["sidelobes", ["antenna", "array"]],
]);

/** Tokenize into stemmed content words (stopwords and 1-2 letter noise dropped,
 *  but short acronyms like rf/sar/cfar survive via the length>=2 + digit rule). */
export function tokenize(text: string | undefined): string[] {
  if (!text) return [];
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ");
  const out: string[] = [];
  for (const raw of words) {
    if (!raw || STOPWORDS.has(raw)) continue;
    if (raw.length < 3 && !/\d/.test(raw) && raw !== "rf" && raw !== "ml" && raw !== "ai") continue;
    out.push(stemLite(raw));
    const expansion = CONCEPT_EXPANSIONS.get(raw);
    if (expansion) out.push(...expansion);
  }
  return out;
}

/** Unigrams + adjacent bigrams ("beam_steering"), bigrams carry phrase signal. */
export function features(tokens: string[]): string[] {
  const out = tokens.slice();
  for (let i = 0; i + 1 < tokens.length; i++) out.push(tokens[i] + "_" + tokens[i + 1]);
  return out;
}

export type TermVector = Map<string, number>;

function addWeighted(vec: TermVector, feats: string[], weight: number): void {
  for (const f of feats) vec.set(f, (vec.get(f) || 0) + weight);
}

/** Paper vector: title x3, abstract x1, venue x0.5, sublinear TF. */
export function paperVector(title: string, abstract: string, venue?: string): TermVector {
  const vec: TermVector = new Map();
  addWeighted(vec, features(tokenize(title)), 3);
  addWeighted(vec, features(tokenize(abstract)), 1);
  if (venue) addWeighted(vec, features(tokenize(venue)), 0.5);
  for (const [k, v] of vec) vec.set(k, 1 + Math.log(v));
  return vec;
}

export interface TopicProfile {
  name: string;
  role: string;
  /** TF-IDF weighted, L2-normalized profile vector. */
  vec: TermVector;
}

export interface SemanticProfiles {
  topics: TopicProfile[];
  /** Tokens appearing in context sections (field-context signal). */
  contextVocab: Set<string>;
  /** IDF per feature across topic profiles (unseen feature = max IDF). */
  idf: Map<string, number>;
  maxIdf: number;
}

const PROFILE_ROLES = new Set(["anchor", "keyword", "weak_anchor", "conditional", "context"]);

/**
 * Build one profile per include/context section. IDF is computed across
 * sections: a word in every section ("radar") says less about which topic a
 * paper belongs to than a word in one ("steering"). Keyword section terms
 * get extra weight — they are the owner's own words.
 */
export function buildProfiles(taxonomy: Taxonomy): SemanticProfiles {
  const docs: Array<{ name: string; role: string; counts: TermVector }> = [];
  for (const section of Object.values(taxonomy.sections)) {
    if (!PROFILE_ROLES.has(section.role) || section.terms.length === 0) continue;
    const counts: TermVector = new Map();
    const w = section.role === "keyword" ? 2 : section.role === "conditional" ? 0.5 : 1;
    for (const term of section.terms) {
      const toks = tokenize(term);
      addWeighted(counts, features(toks), w);
      // Whole-phrase feature too, so an exact phrase hit is worth more.
      if (toks.length > 1) addWeighted(counts, [toks.join("_")], w);
    }
    if (counts.size) docs.push({ name: section.name, role: section.role, counts });
  }

  const df = new Map<string, number>();
  for (const doc of docs) for (const k of doc.counts.keys()) df.set(k, (df.get(k) || 0) + 1);
  const n = Math.max(docs.length, 1);
  const idf = new Map<string, number>();
  let maxIdf = 1;
  for (const [k, d] of df) {
    const v = Math.log(1 + n / d);
    idf.set(k, v);
    if (v > maxIdf) maxIdf = v;
  }

  const topics = docs.map(doc => {
    const vec: TermVector = new Map();
    let norm = 0;
    for (const [k, c] of doc.counts) {
      const v = (1 + Math.log(c)) * (idf.get(k) || maxIdf);
      vec.set(k, v);
      norm += v * v;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [k, v] of vec) vec.set(k, v / norm);
    return { name: doc.name, role: doc.role, vec };
  });

  const contextVocab = new Set<string>();
  for (const doc of docs) {
    if (doc.role !== "context") continue;
    for (const k of doc.counts.keys()) if (!k.includes("_")) contextVocab.add(k);
  }
  return { topics, contextVocab, idf, maxIdf };
}

function cosineWithIdf(paper: TermVector, profile: TermVector, idf: Map<string, number>, maxIdf: number): number {
  let dot = 0;
  let paperNorm = 0;
  for (const [k, v] of paper) {
    const w = v * (idf.get(k) ?? maxIdf * 0.5);
    paperNorm += w * w;
    const p = profile.get(k);
    if (p) dot += w * p;
  }
  if (paperNorm === 0 || dot === 0) return 0;
  return dot / Math.sqrt(paperNorm);
}

export interface SemanticResult {
  /** 0..1 best topic similarity. */
  score: number;
  /** Section that matched best, e.g. "include.weak_anchor". */
  topic: string;
  /** Second-best topic similarity (breadth signal). */
  second: number;
  /** Role of the best topic (anchor/keyword/weak_anchor/conditional/context). */
  role: string;
  /** Paper carries a field-context token (incl. concept expansions). */
  contextSignal: boolean;
}

/** Best-topic cosine; a small breadth bonus when two topics both match. */
export function semanticScore(
  title: string,
  abstract: string,
  venue: string | undefined,
  profiles: SemanticProfiles
): SemanticResult {
  if (profiles.topics.length === 0) return { score: 0, topic: "", second: 0, role: "", contextSignal: false };
  const vec = paperVector(title, abstract, venue);
  let best = 0;
  let second = 0;
  let topic = "";
  let role = "";
  for (const t of profiles.topics) {
    // Context/conditional profiles legitimise, they never carry a rescue alone.
    const cap = t.role === "context" || t.role === "conditional" ? 0.6 : 1;
    const s = Math.min(cosineWithIdf(vec, t.vec, profiles.idf, profiles.maxIdf), cap);
    if (s > best) {
      second = best;
      best = s;
      topic = t.name;
      role = t.role;
    } else if (s > second) {
      second = s;
    }
  }
  const combined = Math.min(1, best + 0.25 * second);
  const contextSignal = [...vec.keys()].some(k => profiles.contextVocab.has(k));
  return { score: Math.round(combined * 1000) / 1000, topic, second, role, contextSignal };
}

// ---------------------------------------------------------- feedback learning

export interface LearnState {
  liked: Record<string, number>;
  disliked: Record<string, number>;
  up: number;
  down: number;
  /** Added to the accept threshold; bounded [THRESHOLD_ADJ_MIN, THRESHOLD_ADJ_MAX]. */
  thresholdAdj: number;
  updatedAt?: string;
}

export function emptyLearnState(): LearnState {
  return { liked: {}, disliked: {}, up: 0, down: 0, thresholdAdj: 0 };
}

export async function loadLearnState(env: any): Promise<LearnState> {
  try {
    const raw = await env.PAPER_KV.get(LEARN_KEY);
    if (!raw) return emptyLearnState();
    const p = JSON.parse(raw);
    return {
      liked: p.liked && typeof p.liked === "object" ? p.liked : {},
      disliked: p.disliked && typeof p.disliked === "object" ? p.disliked : {},
      up: Number(p.up) || 0,
      down: Number(p.down) || 0,
      thresholdAdj: clampAdj(Number(p.thresholdAdj) || 0),
      updatedAt: p.updatedAt,
    };
  } catch {
    return emptyLearnState();
  }
}

function clampAdj(v: number): number {
  return Math.max(THRESHOLD_ADJ_MIN, Math.min(THRESHOLD_ADJ_MAX, Math.round(v * 100) / 100));
}

const CENTROID_CAP = 300;
const CENTROID_DECAY = 0.98;
const CENTROID_LEARN_RATE = 0.35;

function pruneCentroid(c: Record<string, number>): Record<string, number> {
  const entries = Object.entries(c).filter(([, v]) => Math.abs(v) > 0.01);
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return Object.fromEntries(entries.slice(0, CENTROID_CAP));
}

/**
 * One vote -> centroid update + slow threshold move. Pure (returns new state)
 * so it is unit-testable; the KV wrapper below persists it.
 * Precision proxy: up/(up+down) over delivered papers. Below 55% liked the
 * bar rises; above 85% it eases slightly. Moves at most 0.03 per vote and
 * only once there are >=8 votes, so a few mis-taps cannot swing it.
 */
export function applyVote(
  state: LearnState,
  vote: "up" | "down",
  title: string,
  abstract: string | undefined
): LearnState {
  const next: LearnState = {
    liked: { ...state.liked },
    disliked: { ...state.disliked },
    up: state.up + (vote === "up" ? 1 : 0),
    down: state.down + (vote === "down" ? 1 : 0),
    thresholdAdj: state.thresholdAdj,
    updatedAt: new Date().toISOString(),
  };
  for (const k of Object.keys(next.liked)) next.liked[k] *= CENTROID_DECAY;
  for (const k of Object.keys(next.disliked)) next.disliked[k] *= CENTROID_DECAY;

  const vec = paperVector(title, abstract || "");
  let norm = 0;
  for (const v of vec.values()) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  const target = vote === "up" ? next.liked : next.disliked;
  for (const [k, v] of vec) {
    target[k] = (target[k] || 0) + CENTROID_LEARN_RATE * (v / norm);
  }
  next.liked = pruneCentroid(next.liked);
  next.disliked = pruneCentroid(next.disliked);

  const total = next.up + next.down;
  if (total >= 8) {
    const precision = next.up / total;
    const goal = precision < 0.55 ? Math.min(THRESHOLD_ADJ_MAX, (0.55 - precision) * 3)
      : precision > 0.85 ? THRESHOLD_ADJ_MIN
      : 0;
    const step = Math.max(-0.03, Math.min(0.03, goal - next.thresholdAdj));
    next.thresholdAdj = clampAdj(next.thresholdAdj + step);
  }
  return next;
}

export async function recordVoteLearning(
  env: any,
  vote: "up" | "down",
  title: string,
  abstract: string | undefined
): Promise<LearnState> {
  const next = applyVote(await loadLearnState(env), vote, title, abstract);
  await env.PAPER_KV.put(LEARN_KEY, JSON.stringify(next));
  return next;
}

function centroidCosine(paper: TermVector, centroid: Record<string, number>): number {
  let dot = 0;
  let pn = 0;
  let cn = 0;
  for (const v of Object.values(centroid)) cn += v * v;
  if (cn === 0) return 0;
  for (const [k, v] of paper) {
    pn += v * v;
    const c = centroid[k];
    if (c) dot += v * c;
  }
  if (pn === 0 || dot === 0) return 0;
  return dot / (Math.sqrt(pn) * Math.sqrt(cn));
}

export interface FeedbackResult {
  /** -1..1 liked-minus-disliked similarity, confidence-scaled. */
  score: number;
  likedSim: number;
  dislikedSim: number;
  votes: number;
}

/** Confidence ramps with vote count: 0 votes = no effect, ~12 votes = full. */
export function feedbackScore(
  title: string,
  abstract: string,
  state: LearnState | null | undefined
): FeedbackResult {
  const votes = state ? state.up + state.down : 0;
  if (!state || votes === 0) return { score: 0, likedSim: 0, dislikedSim: 0, votes };
  const vec = paperVector(title, abstract);
  const likedSim = centroidCosine(vec, state.liked);
  const dislikedSim = centroidCosine(vec, state.disliked);
  const confidence = Math.min(1, votes / 12);
  const score = Math.max(-1, Math.min(1, (likedSim - dislikedSim) * confidence));
  return { score: Math.round(score * 1000) / 1000, likedSim, dislikedSim, votes };
}
