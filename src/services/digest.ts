// The end-of-run digest as a Telegram rich message (Bot API 10.1+
// sendRichMessage): GitHub-flavored Markdown rendered natively in the chat —
// headings, a venue table, and each abstract in a collapsible <details>
// section. One message holds 32,768 characters, so a whole delivery fits in
// one readable message instead of only the individual paper posts.
//
// The individual silent paper posts (with 👍/👎) are unchanged; this digest is
// the final, sounding report. If Telegram rejects the rich format, the caller
// falls back to the plain text report, so the report is never lost.

import { venueLabel } from "./stats";

/** Stay safely under Telegram's 32,768-character rich-message limit. */
export const RICH_DIGEST_LIMIT = 30000;
/** Abstracts are capped in the digest; the paper post has the excerpt too. */
const DIGEST_ABSTRACT_CHARS = 1200;
const DIGEST_TITLE_CHARS = 500;

export interface DigestPaper {
  title: string;
  url: string;
  abstract?: string;
  authors?: string[];
  journal?: string;
  source: string;
  category?: string;
  publishedAt: string;
}

export interface DigestInput {
  /** e.g. "2026-12-25" */
  date: string;
  checked: number;
  matched: number;
  notSentBefore: number;
  papers: DigestPaper[];
  /** Extra plain lines for the header (problems, more coming, …), already plain text. */
  notes?: string[];
}

/** Escape text for rich Markdown. Paper titles/abstracts are untrusted markup. */
export function escapeMarkdown(text: string): string {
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

function paperBlock(paper: DigestPaper): string {
  const title = paper.title.replace(/\s+/g, " ").trim().slice(0, DIGEST_TITLE_CHARS) || "Untitled paper";
  const lines = [`### [${escapeMarkdown(title)}](${markdownUrl(paper.url)})`];
  const meta: string[] = [];
  const authors = (paper.authors || []).filter(Boolean);
  if (authors.length) {
    meta.push(authors.length <= 3 ? authors.join(", ") : `${authors[0]} et al.`);
  }
  const venue = venueLabel(paper);
  if (venue && venue !== "Other / no venue") meta.push(venue);
  const date = (paper.publishedAt || "").slice(0, 10);
  if (date) meta.push(date);
  if (meta.length) lines.push(`*${escapeMarkdown(meta.join(" · "))}*`);
  const abstract = (paper.abstract || "").replace(/\s+/g, " ").trim();
  if (abstract) {
    const shown = abstract.length > DIGEST_ABSTRACT_CHARS
      ? abstract.slice(0, DIGEST_ABSTRACT_CHARS).trimEnd() + "…"
      : abstract;
    lines.push(`<details><summary>Abstract</summary>\n\n${escapeMarkdown(shown)}\n\n</details>`);
  } else {
    lines.push("*No abstract available from the publisher — open the title link.*");
  }
  return lines.join("\n\n");
}

/**
 * Build the digest as one or more rich-Markdown messages, each under
 * RICH_DIGEST_LIMIT, split only at paper boundaries. Papers are grouped by
 * venue (biggest venue first, delivery order kept inside a group).
 */
export function buildRichDigest(input: DigestInput): string[] {
  const delivered = input.papers.length;
  const header = [
    `# 📬 Paperboy digest — ${input.date}`,
    `**${delivered} new paper${delivered === 1 ? "" : "s"}** · checked ${input.checked} → matched ${input.matched} → not sent before ${input.notSentBefore} → delivered ${delivered}`,
    ...(input.notes || []).map(n => escapeMarkdown(n)),
  ].join("\n\n");

  // Group by venue.
  const groups = new Map<string, DigestPaper[]>();
  for (const paper of input.papers) {
    const venue = venueLabel(paper);
    if (!groups.has(venue)) groups.set(venue, []);
    groups.get(venue)!.push(paper);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);

  const table = ordered.length > 1
    ? ["| Venue | Papers |", "|---|---:|", ...ordered.map(([v, ps]) => `| ${escapeMarkdown(v)} | ${ps.length} |`)].join("\n")
    : "";

  const blocks: string[] = [header];
  if (table) blocks.push(table);
  for (const [venue, papers] of ordered) {
    if (ordered.length > 1) blocks.push(`## ${escapeMarkdown(venue)} (${papers.length})`);
    for (const paper of papers) blocks.push(paperBlock(paper));
  }

  const continued = `## 📬 Paperboy digest — ${input.date} (continued)`;
  const parts: string[] = [];
  let current = "";
  for (const block of blocks) {
    const candidate = current ? current + "\n\n" + block : block;
    if (candidate.length <= RICH_DIGEST_LIMIT) {
      current = candidate;
      continue;
    }
    if (current) parts.push(current);
    // A single block over the limit (shouldn't happen with the caps above):
    // hard-truncate rather than lose the report.
    current = (parts.length ? continued + "\n\n" : "") + block;
    if (current.length > RICH_DIGEST_LIMIT) current = current.slice(0, RICH_DIGEST_LIMIT);
  }
  if (current) parts.push(current);
  return parts;
}
