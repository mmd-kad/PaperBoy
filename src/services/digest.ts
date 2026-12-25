// One paper as a Telegram rich message (Bot API 10.1+ sendRichMessage):
// GitHub-flavored Markdown rendered natively in the chat. Used by the 📰
// "read now" button under a delivered paper — the owner taps it and gets that
// single paper as a readable page (linked title, authors, venue, full
// abstract, links) in a new message. If Telegram rejects the rich format,
// the caller falls back to the classic formatted message.

import { venueLabel } from "./stats";
import { cleanInvisibleChars } from "../utils/helpers";

/**
 * Stay safely under Telegram's 32,768 rich-message limit. Counted in UTF-8
 * bytes (the stricter reading of the limit), packed close so as many papers
 * as possible arrive as one message.
 */
export const RICH_MESSAGE_LIMIT = 31000;

const encoder = new TextEncoder();
export function utf8Bytes(text: string): number {
  return encoder.encode(text).length;
}

export interface RichPaper {
  title: string;
  url?: string;
  abstract?: string;
  authors?: string[];
  /** Journal/conference name when known. */
  venue?: string;
  source?: string;
  category?: string;
  publishedAt?: string;
  doi?: string;
  arxivId?: string;
  /** Extra metadata when known (full-text header). */
  license?: string;
  keywords?: string[];
}

/** Escape text for rich Markdown. Paper titles/abstracts are untrusted markup. */
const NEEDS_ESCAPE = /[\\`*_[\]~|<>]|^\s*[#>\-+]|^\s*\d+\./m;
export function escapeMarkdown(text: string): string {
  text = cleanInvisibleChars(text);
  // Fast path: plain prose (the bulk of a full paper) needs no escaping and
  // skipping four regex passes per text node saves real Worker CPU.
  if (!NEEDS_ESCAPE.test(text)) return text;
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([`*_[\]~|<>])/g, "\\$1")
    // Line-leading markers would become headings/quotes/lists.
    .replace(/^(\s*)([#>\-+])/gm, "$1\\$2")
    .replace(/^(\s*)(\d+)\./gm, "$1$2\\.");
}

/** A URL safe inside a Markdown link destination. */
export function markdownUrl(url: string): string {
  return url.replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/</g, "%3C").replace(/>/g, "%3E");
}

function link(label: string, url?: string): string {
  return url ? `[${escapeMarkdown(label)}](${markdownUrl(url)})` : escapeMarkdown(label);
}

/**
 * Build one paper as one or more rich-Markdown messages, each under
 * RICH_MESSAGE_LIMIT. The abstract is shown in full (not the excerpt the
 * paper post carries); only a pathological abstract needs a second part.
 */
export function buildRichHeader(paper: RichPaper, note?: string): string[] {
  const title = paper.title.replace(/\s+/g, " ").trim() || "Untitled paper";
  const head: string[] = [`# 📰 ${link(title, paper.url)}`];

  const authors = (paper.authors || []).filter(Boolean);
  if (authors.length) {
    const shown = authors.length <= 20 ? authors.join(", ") : `${authors.slice(0, 20).join(", ")} et al.`;
    head.push(escapeMarkdown(shown));
  }

  const meta: string[] = [];
  const venue = venueLabel({ journal: paper.venue, source: paper.source || "", category: paper.category });
  if (venue && venue !== "Other / no venue") meta.push(`🏛 ${venue}`);
  const date = (paper.publishedAt || "").slice(0, 10);
  if (date) meta.push(date);
  if (paper.category) meta.push(paper.category);
  if (paper.license) meta.push(`License: ${paper.license}`);
  if (meta.length) head.push(`*${escapeMarkdown(meta.join(" · "))}*`);
  if (paper.keywords?.length) head.push(`*Keywords: ${escapeMarkdown(paper.keywords.slice(0, 12).join(", "))}*`);

  const links: string[] = [];
  if (paper.url) links.push(`🔗 ${link("Paper", paper.url)}`);
  if (paper.doi) links.push(link(`DOI: ${paper.doi}`, `https://doi.org/${paper.doi}`));
  if (paper.arxivId) links.push(link(`arXiv:${paper.arxivId}`, `https://arxiv.org/abs/${paper.arxivId}`));
  if (links.length) head.push(links.join(" · "));
  if (note) head.push(note);
  return head;
}

export function buildRichPaper(paper: RichPaper, note?: string): string[] {
  const head = buildRichHeader(paper, note);
  const abstract = (paper.abstract || "").replace(/\s+/g, " ").trim();
  const body = abstract
    ? ["## Abstract", escapeMarkdown(abstract)]
    : ["*No abstract available from the publisher — open the title link.*"];

  return chunkRichBlocks([...head, ...body], titleOf(paper));
}

function titleOf(paper: RichPaper): string {
  return paper.title.replace(/\s+/g, " ").trim() || "Untitled paper";
}

/** Pack markdown blocks into rich messages under the limit, splitting an
 *  oversized block at line/word boundaries. Continued parts get a heading. */
export function chunkRichBlocks(blocks: string[], title: string): string[] {
  const continued = `## 📰 ${escapeMarkdown(title)} (continued)`;
  const parts: string[] = [];
  let current = "";
  const flush = () => { if (current) { parts.push(current); current = ""; } };
  for (const block of blocks) {
    if (!block.trim()) continue;
    const candidate = current ? current + "\n\n" + block : block;
    if (utf8Bytes(candidate) <= RICH_MESSAGE_LIMIT) { current = candidate; continue; }
    flush();
    let rest = block;
    while (rest.length > 0) {
      const prefix = parts.length ? continued + "\n\n" : "";
      const room = RICH_MESSAGE_LIMIT - utf8Bytes(prefix);
      if (utf8Bytes(rest) <= room) { current = prefix + rest; rest = ""; break; }
      // Largest character cut whose UTF-8 size fits the room.
      let lo = 0, hi = rest.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (utf8Bytes(rest.slice(0, mid)) <= room) lo = mid; else hi = mid - 1;
      }
      let cut = rest.lastIndexOf("\n", lo);
      if (cut < lo / 2) cut = rest.lastIndexOf(" ", lo);
      if (cut < lo / 2) cut = lo;
      parts.push(prefix + rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
  }
  flush();
  return parts.length ? parts : [continued];
}
