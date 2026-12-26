// Relevance gate: decide whether a fetched paper is actually on-topic.
// Design and thresholds: docs/SELECTION.md. All logic here is pure (no I/O) so it
// can be unit tested directly.

import { Paper } from "../types";
import { Taxonomy, TaxonomySection } from "./taxonomy";
import { CategoryPolicy, RF_CATEGORY_POLICY } from "../../config/presets";
import {
  SemanticProfiles, LearnState, buildProfiles, semanticScore, feedbackScore,
  SEMANTIC_RESCUE_MIN, SEMANTIC_MAX_POINTS, FEEDBACK_MAX_POINTS,
} from "./semantic";

export type Decision = "strong_accept" | "accept" | "review" | "reject";

export interface ScoredPaper extends Paper {
  score: number;
  decision: Decision;
  matchedGroups: string[];
  reason: string;
  /** Hybrid breakdown (v1.7.2): keyword spine + bounded semantic/feedback. */
  keywordScore?: number;
  semanticScore?: number;
  semanticTopic?: string;
  feedbackScore?: number;
  /** AI rescue layer (ai_rescue.ts): embedding similarity that added this
   *  paper to /review. Only ever set on reject -> review promotions. */
  aiScore?: number;
  aiTopic?: string;
}

/** Optional hybrid inputs: learned centroids + auto-threshold adjustment. */
export interface ScoreOptions {
  learn?: LearnState | null;
}

const FIELD_WEIGHT_TITLE = 3;
const FIELD_WEIGHT_ABSTRACT = 2;
const FIELD_WEIGHT_VENUE = 0.5;

const CORE_BONUS = 2;
const DISTINCT_TERM_BONUS = 0.5;
const MAX_GROUP_SCORE = 5;

const SOFT_PENALTY_PER_TERM = 3;
const SOFT_PENALTY_CAP = 6;

const THRESHOLD_STRONG = 8;
const THRESHOLD_ACCEPT = 5;
const THRESHOLD_REVIEW = 3;
const EMPTY_ABSTRACT_PENALTY = 1;

// The arXiv category gate is per field (config/presets.ts). RF keeps its original
// sets; a custom taxonomy has no category gate at all.
const STRICT_ARXIV_SCORE = 9;
/** Minimum score when one of the owner's [include.keywords] matches (= the accept threshold). */
const KEYWORD_FLOOR = THRESHOLD_ACCEPT;

// British/American spellings and common ways of writing the same thing. Applied to
// BOTH the paper text and the configured terms, so either spelling matches.
const WORD_SYNONYM_LIST: Record<string, string> = {
  mmwave: "mm wave",
  millimetre: "millimeter",
  micrometre: "micrometer",
  metre: "meter",
  centre: "center",
  fibre: "fiber",
  modelling: "modeling",
  optimisation: "optimization",
  analyse: "analyze",
  thz: "terahertz",
  tHz: "terahertz",
};
// A Map, not the object: a plain-object lookup of a word like "constructor" returns
// Object.prototype.constructor, and calling .split on it crashed the whole scan.
const WORD_SYNONYMS = new Map<string, string>(Object.entries(WORD_SYNONYM_LIST));

/** Crude plural folding: arrays -> array, metasurfaces -> metasurface, rf -> rf. */
function stemWord(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ss") || word.endsWith("us") || word.endsWith("is") || word.endsWith("ics")) return word;
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

export function normalizeText(input: string | undefined): string {
  if (!input) return " ";
  // One pass: every run of non-alphanumerics (hyphens, slashes, punctuation,
  // whitespace) becomes a single space. Same result as the old four-pass version.
  const cleaned = input.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!cleaned) return " ";

  const words = cleaned.split(" ");
  for (let i = 0; i < words.length; i++) {
    const synonym = WORD_SYNONYMS.get(words[i]);
    words[i] = synonym === undefined ? stemWord(words[i]) : synonym.split(" ").map(stemWord).join(" ");
  }
  return " " + words.join(" ") + " ";
}

/** Whole-word phrase match against already-normalized text. */
function phraseMatch(term: string, normalizedText: string): boolean {
  return normalizedText.includes(" " + term + " ");
}

/**
 * Normalized text plus the set of its words. Checking a term's first word against
 * the set skips almost every substring scan: scoring got ~10x cheaper, which matters
 * on the free plan's 10 ms CPU budget per invocation.
 */
interface IndexedText {
  text: string;
  words: Set<string>;
}

function indexText(raw: string | undefined): IndexedText {
  const text = normalizeText(raw);
  return { text, words: new Set(text.split(" ")) };
}

function termIn(term: CompiledTerm, field: IndexedText): boolean {
  if (!term.text || !field.words.has(term.first)) return false;
  return phraseMatch(term.text, field.text);
}

interface CompiledTerm {
  raw: string;
  text: string;
  /** First word of `text`: a cheap pre-check before the substring scan. */
  first: string;
}

interface CompiledGroup {
  name: string;
  role: TaxonomySection["role"];
  terms: CompiledTerm[];
}

export interface CompiledTaxonomy {
  groups: CompiledGroup[];
  context: CompiledTerm[];
  hardTitle: CompiledTerm[];
  softAbstract: CompiledTerm[];
  excludedTitles: CompiledTerm[];
  priorityArxiv: Set<string> | null;
  conditionalArxiv: Set<string> | null;
  /** TF-IDF topic profiles for the semantic layer, built with the taxonomy. */
  semantic: SemanticProfiles;
}

/** Sections whose name ends in "_core" (include.radar_core, include.ml_core, ...) earn the core bonus. */
export function isCoreSection(name: string): boolean {
  return name.startsWith("include.") && name.endsWith("_core");
}

function compileTerms(section?: TaxonomySection): CompiledTerm[] {
  if (!section) return [];
  return section.terms.map(term => {
    const text = normalizeText(term).trim();
    return { raw: term, text, first: text.split(" ")[0] };
  });
}

/** Build the matcher once per invocation, then score every paper against it. */
export function compileTaxonomy(
  taxonomy: Taxonomy,
  categoryPolicy: CategoryPolicy | null = RF_CATEGORY_POLICY
): CompiledTaxonomy {
  const groups: CompiledGroup[] = [];
  const context: CompiledTerm[] = [];
  let hardTitle: CompiledTerm[] = [];
  let softAbstract: CompiledTerm[] = [];
  let excludedTitles: CompiledTerm[] = [];

  for (const section of Object.values(taxonomy.sections)) {
    switch (section.role) {
      case "context":
        context.push(...compileTerms(section));
        break;
      case "hard_title":
        hardTitle = hardTitle.concat(compileTerms(section));
        break;
      case "soft_abstract":
        softAbstract = softAbstract.concat(compileTerms(section));
        break;
      case "titles":
        excludedTitles = excludedTitles.concat(compileTerms(section));
        break;
      case "search":
        // Search-only words: used to find papers, never scored.
        break;
      default:
        groups.push({ name: section.name, role: section.role, terms: compileTerms(section) });
    }
  }

  return {
    groups,
    context,
    hardTitle,
    softAbstract,
    excludedTitles,
    priorityArxiv: categoryPolicy ? new Set(categoryPolicy.priority.map(c => c.toLowerCase())) : null,
    conditionalArxiv: categoryPolicy ? new Set(categoryPolicy.conditional.map(c => c.toLowerCase())) : null,
    semantic: buildProfiles(taxonomy),
  };
}

function bestFieldWeight(term: CompiledTerm, title: IndexedText, abstract: IndexedText, venue: IndexedText): number {
  let weight = 0;
  if (termIn(term, title)) weight = Math.max(weight, FIELD_WEIGHT_TITLE);
  if (termIn(term, abstract)) weight = Math.max(weight, FIELD_WEIGHT_ABSTRACT);
  if (termIn(term, venue)) weight = Math.max(weight, FIELD_WEIGHT_VENUE);
  return weight;
}

/** Score one paper. Pure: same input, same verdict. */
export function scorePaper(paper: Paper, compiled: CompiledTaxonomy, opts: ScoreOptions = {}): ScoredPaper {
  const title = indexText(paper.title);
  const abstract = indexText(paper.abstract);
  const venue = indexText(paper.journal || paper.source);

  // 1. Hard negatives and excluded titles come first.
  for (const term of compiled.hardTitle) {
    if (termIn(term, title)) {
      return reject(paper, 0, [], "hard negative in title: " + term.raw);
    }
  }
  for (const term of compiled.excludedTitles) {
    if (title.text.includes(term.text)) {
      return reject(paper, 0, [], "excluded title: " + term.raw);
    }
  }

  // 2. Is there RF context at all? Needed to legitimise weak anchors.
  const rfContext =
    compiled.context.some(term => termIn(term, title)) ||
    compiled.context.some(term => termIn(term, abstract)) ||
    compiled.context.some(term => termIn(term, venue));

  // 3. Score each group.
  const groupScores: Array<{ name: string; score: number; matched: string[] }> = [];
  let anchorFound = false;
  let coreInTitleOrAbstract = false;
  let conditionalMatched = false;
  let keywordHit = false;

  for (const group of compiled.groups) {
    const isWeak = group.role === "weak_anchor";
    if (isWeak && !rfContext) continue;

    const matched: string[] = [];
    let best = 0;

    for (const term of group.terms) {
      const weight = bestFieldWeight(term, title, abstract, venue);
      if (weight > 0) {
        matched.push(term.raw);
        best = Math.max(best, weight);
        if (isCoreSection(group.name) && weight >= FIELD_WEIGHT_ABSTRACT) {
          coreInTitleOrAbstract = true;
        }
      }
    }

    if (best === 0) continue;

    if (group.role === "conditional") {
      conditionalMatched = true;
    } else {
      if (group.role === "keyword" && best >= FIELD_WEIGHT_ABSTRACT) keywordHit = true;
      anchorFound = true;
    }

    const bonus = matched.length >= 2 ? DISTINCT_TERM_BONUS : 0;
    groupScores.push({
      name: group.name,
      score: Math.min(best + bonus, MAX_GROUP_SCORE),
      matched,
    });
  }

  // Hybrid layers (v1.7.2). Semantic: TF-IDF cosine vs topic profiles.
  // Feedback: liked/disliked centroids from the owner's votes. Both bounded.
  const sem = semanticScore(paper.title, paper.abstract, paper.journal || paper.source, compiled.semantic);
  const fb = feedbackScore(paper.title, paper.abstract, opts.learn);
  const softHitsEarly = compiled.softAbstract.filter(term => termIn(term, abstract));

  // 4. Conditional topics can never carry a paper on their own — but a strong
  // semantic match can rescue a no-anchor paper into /review (never straight
  // to delivery: the owner confirms first, and that vote teaches the system).
  // Only proven feedback (many liked neighbours) promotes a rescue to accept.
  if (!anchorFound) {
    const rescuePoints = sem.score * SEMANTIC_MAX_POINTS + fb.score * FEEDBACK_MAX_POINTS
      - Math.min(SOFT_PENALTY_PER_TERM * softHitsEarly.length, SOFT_PENALTY_CAP);
    // Conditional/context topics never rescue (ML-for-anything stays out),
    // and a weak-anchor topic still needs field context — that rule exists
    // precisely so ultrasonic phased arrays stay out. Anchor/keyword topics
    // are unambiguous enough to rescue on wording variants alone.
    const rescuableTopic = sem.role === "anchor" || sem.role === "keyword" ||
      (sem.role === "weak_anchor" && (rfContext || sem.contextSignal));
    if (rescuableTopic && sem.score >= SEMANTIC_RESCUE_MIN && rescuePoints >= 0.4) {
      const proven = sem.score >= 0.45 && fb.score >= 0.35;
      const score = Math.round((THRESHOLD_REVIEW + Math.max(0, rescuePoints)) * 10) / 10;
      return {
        ...paper,
        score: proven ? Math.max(score, THRESHOLD_ACCEPT) : Math.min(score, THRESHOLD_ACCEPT - 0.1),
        decision: proven ? "accept" : "review",
        matchedGroups: [],
        reason: `semantic match ${sem.topic.replace(/^include\./, "")} (${sem.score.toFixed(2)})` +
          (fb.votes ? `, feedback ${fb.score >= 0 ? "+" : ""}${fb.score.toFixed(2)}` : "") +
          (proven ? "" : " — no exact anchor, needs your OK"),
        keywordScore: 0,
        semanticScore: sem.score,
        semanticTopic: sem.topic,
        feedbackScore: fb.score,
      };
    }
    return {
      ...reject(
        paper,
        0,
        [],
        conditionalMatched ? "only conditional topics matched, no specific anchor" : "no specific anchor matched"
      ),
      keywordScore: 0,
      semanticScore: sem.score,
      semanticTopic: sem.topic,
      feedbackScore: fb.score,
    };
  }

  let total = groupScores.reduce((sum, group) => sum + group.score, 0);
  if (coreInTitleOrAbstract) total += CORE_BONUS;
  // The owner's own keywords: one mention in the title or abstract is enough to deliver.
  // Exclusions above (hard title, excluded titles) and the soft penalty below still apply.
  if (keywordHit) total = Math.max(total, KEYWORD_FLOOR);

  const softHits = softHitsEarly;
  if (softHits.length > 0) {
    total -= Math.min(SOFT_PENALTY_PER_TERM * softHits.length, SOFT_PENALTY_CAP);
  }

  const keywordScore = Math.round(total * 10) / 10;
  // Hybrid ranker: keyword spine + semantic (0..+2) + feedback (-1.5..+1.5).
  // The owner's keyword floor is a guarantee, not a ceiling: hybrid points
  // can only add on top of it, and feedback can never demote a keyword hit
  // below delivery.
  total += sem.score * SEMANTIC_MAX_POINTS + fb.score * FEEDBACK_MAX_POINTS;
  if (keywordHit) total = Math.max(total, KEYWORD_FLOOR);
  total = Math.round(total * 10) / 10;
  const matchedGroups = groupScores.map(group => group.name.replace(/^include\./, ""));

  // 5. arXiv category gate.
  const category = (paper.category || "").toLowerCase();
  const gate = compiled.priorityArxiv && compiled.conditionalArxiv;
  const isArxiv = !!gate && paper.source.toLowerCase().includes("arxiv") && !!category;
  const isStrictCategory =
    isArxiv && !compiled.priorityArxiv!.has(category) && !compiled.conditionalArxiv!.has(category);
  // A conditional category cannot reach strong_accept without a core hit.
  const strongBlocked = isArxiv && compiled.conditionalArxiv!.has(category) && !coreInTitleOrAbstract;

  // Learned auto-threshold: many 👎 on delivered papers raises the bar a
  // little, consistent 👍 eases it. Bounded in semantic.ts; keyword hits
  // are exempt below.
  let acceptThreshold = THRESHOLD_ACCEPT + (opts.learn?.thresholdAdj || 0);
  if (paper.abstract.trim() === "") acceptThreshold += EMPTY_ABSTRACT_PENALTY;
  if (strongBlocked) acceptThreshold = Math.max(acceptThreshold, THRESHOLD_STRONG);

  let decision: Decision;
  if (total >= THRESHOLD_STRONG) decision = "strong_accept";
  else if (total >= acceptThreshold) decision = "accept";
  else if (total >= THRESHOLD_REVIEW) decision = "review";
  else decision = "reject";

  if (strongBlocked && decision === "strong_accept") decision = "accept";

  // An unrelated arXiv category is not part of this reader's field at all: it can be
  // reviewed, never accepted, unless it scores above the strict bar.
  if (isStrictCategory && total < STRICT_ARXIV_SCORE) {
    decision = total >= THRESHOLD_REVIEW ? "review" : "reject";
  }

  // The owner asked for this keyword explicitly: deliver it even outside the field's
  // arXiv categories or without an abstract, unless a soft penalty pulled it down.
  if (keywordHit && total >= KEYWORD_FLOOR && (decision === "review" || decision === "reject")) {
    decision = "accept";
  }

  const breakdown =
    ` [kw ${keywordScore.toFixed(1)} + sem ${sem.score.toFixed(2)}` +
    (fb.votes ? ` + fb ${fb.score >= 0 ? "+" : ""}${fb.score.toFixed(2)}` : "") + "]";
  const reason =
    decision === "reject"
      ? "low score" + breakdown
      : matchedGroups.join(", ") + (softHits.length ? " (penalty: " + softHits.map(t => t.raw).join(", ") + ")" : "") + breakdown;

  return {
    ...paper, score: total, decision, matchedGroups, reason,
    keywordScore, semanticScore: sem.score, semanticTopic: sem.topic, feedbackScore: fb.score,
  };
}

function reject(paper: Paper, score: number, matchedGroups: string[], reason: string): ScoredPaper {
  return { ...paper, score, decision: "reject", matchedGroups, reason };
}

/** True for the decisions that are worth sending to Telegram. */
export function isSendable(scored: ScoredPaper): boolean {
  return scored.decision === "strong_accept" || scored.decision === "accept";
}

export function countDecisions(scored: ScoredPaper[]): Record<Decision, number> {
  const counts: Record<Decision, number> = { strong_accept: 0, accept: 0, review: 0, reject: 0 };
  for (const paper of scored) counts[paper.decision] += 1;
  return counts;
}