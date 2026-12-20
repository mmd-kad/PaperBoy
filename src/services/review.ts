// Review cards: show a paper the same way the channel does, and let one tap either
// publish it or keep it out — with a concrete, reversible taxonomy edit attached.

import { Paper } from "../types";
import { Taxonomy } from "./taxonomy";
import { normalizeText } from "./relevance";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "into", "over", "under", "using", "based", "via",
  "this", "that", "these", "those", "their", "its", "our", "new", "novel", "toward",
  "towards", "study", "analysis", "approach", "method", "methods", "results", "paper",
  "design", "performance", "system", "systems", "application", "applications", "review",
  "using", "can", "may", "are", "was", "were", "has", "have", "been", "not", "but",
]);

export interface Candidate {
  term: string;
  section: string;
  score: number;
}

function isContentWord(word: string): boolean {
  return word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word);
}

/**
 * Pull short phrases from the title that also occur in the abstract and are not
 * already covered by the taxonomy. Deterministic and conservative: it only proposes
 * phrases the paper actually repeats, so the edit is attributable to that paper.
 */
export function extractCandidateTerms(paper: Paper, taxonomy: Taxonomy, limit = 3): Candidate[] {
  const existing = new Set<string>();
  for (const section of Object.values(taxonomy.sections)) {
    for (const term of section.terms) {
      const normalised = normalizeText(term).trim();
      if (normalised) existing.add(normalised);
    }
  }

  const titleWords = normalizeText(paper.title).trim().split(" ").filter(Boolean);
  const abstractText = " " + normalizeText(paper.abstract).trim() + " ";
  const counts = new Map<string, number>();

  for (let size = 2; size <= 3; size++) {
    for (let i = 0; i + size <= titleWords.length; i++) {
      const words = titleWords.slice(i, i + size);
      if (!words.every(isContentWord)) continue;

      const phrase = words.join(" ");
      if (phrase.length < 8) continue;
      if (existing.has(phrase)) continue;

      // Skip anything already covered by a longer existing term, or that is only a
      // fragment of one.
      let covered = false;
      for (const term of existing) {
        if (term.includes(phrase) || phrase.includes(term)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;

      // Must recur in the abstract, otherwise it is just title wording.
      const occurrences = abstractText.split(" " + phrase + " ").length - 1;
      if (occurrences < 1) continue;

      counts.set(phrase, size * 10 + occurrences);
    }
  }

  const preferred = paper.matchedGroups && paper.matchedGroups.length > 0
    ? "include." + paper.matchedGroups[0]
    : fallbackSection(taxonomy);

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([term, score]) => ({ term, section: preferred, score }));
}

/** Where a phrase goes when the paper matched no group: the first *_core anchor, else any anchor. */
function fallbackSection(taxonomy: Taxonomy): string {
  const anchors = Object.values(taxonomy.sections).filter(s => s.role === "anchor").map(s => s.name);
  return anchors.find(n => n.endsWith("_core")) || anchors[0] || "include.core";
}

export interface ReviewCardPaper extends Paper {
  reviewIndex?: number;
}

/** Header + body + keyboard for one review card. */
export function buildReviewCard(
  paper: ReviewCardPaper,
  index: number,
  total: number,
  body: string
): { header: string; keyboard: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } } {
  const score = typeof paper.score === "number" ? paper.score.toFixed(1) : "?";
  const header = `\u{1F50E} <b>Review ${index + 1}/${total}</b> \u00B7 score ${score} \u00B7 <i>not sent</i>`;

  const nav: Array<{ text: string; callback_data: string }> = [];
  if (index > 0) nav.push({ text: "\u25C0", callback_data: `rc|${index - 1}` });
  nav.push({ text: `${index + 1}/${total}`, callback_data: "noop" });
  if (index < total - 1) nav.push({ text: "\u25B6", callback_data: `rc|${index + 1}` });

  return {
    header,
    keyboard: {
      inline_keyboard: [
        [
          { text: "\u{1F44D} Publish", callback_data: `rv|1|${index}` },
          { text: "\u{1F44E} Keep out", callback_data: `rv|0|${index}` },
        ],
        nav,
      ],
    },
  };
}