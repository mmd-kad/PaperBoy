// One paper as a Telegram rich message (Bot API 10.1+ sendRichMessage):
// GitHub-flavored Markdown rendered natively in the chat. Used by the 📰
// "read now" button under a delivered paper — the owner taps it and gets that
// single paper as a readable page (linked title, authors, venue, full
// abstract, links) in a new message. If Telegram rejects the rich format,
// the caller falls back to the classic formatted message.

import { venueLabel } from "./stats";
import { cleanInvisibleChars, escapeHtml } from "../utils/helpers";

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

/** Telegram also caps a rich message at 500 blocks (list items and table
 *  rows count). Stay well under: a references chapter alone can hold
 *  hundreds of one-line blocks while being nowhere near the byte limit. */
export const RICH_BLOCK_LIMIT = 400;

function blockWeight(block: string): number {
  let weight = 1;
  for (const line of block.split("\n")) {
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line) || line.startsWith("|")) weight++;
  }
  return weight;
}

/** Pack markdown blocks into rich messages under the limit, splitting an
 *  oversized block at line/word boundaries. Continued parts get a heading. */
export function chunkRichBlocks(blocks: string[], title: string, limit: number = RICH_MESSAGE_LIMIT): string[] {
  const continued = `## 📰 ${escapeMarkdown(title)} (continued)`;
  const parts: string[] = [];
  let current = "";
  let currentWeight = 0;
  const flush = () => { if (current) { parts.push(current); current = ""; currentWeight = 0; } };
  for (const block of blocks) {
    if (!block.trim()) continue;
    const candidate = current ? current + "\n\n" + block : block;
    if (utf8Bytes(candidate) <= limit
      && currentWeight + blockWeight(block) <= RICH_BLOCK_LIMIT) {
      current = candidate;
      currentWeight += blockWeight(block);
      continue;
    }
    flush();
    let rest = block;
    while (rest.length > 0) {
      const prefix = parts.length ? continued + "\n\n" : "";
      const room = limit - utf8Bytes(prefix);
      if (utf8Bytes(rest) <= room) { current = prefix + rest; currentWeight = blockWeight(current); rest = ""; break; }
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

// ---------------------------------------------------------------------------
// Rich-send robustness (v1.6.8): one construct Telegram dislikes must not
// collapse the whole paper to a classic abstract post. Every part is
// validated before sending, retried simplified on rejection, and only then
// sent as classic text chunks — per part, never whole-paper.
// ---------------------------------------------------------------------------

const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

function isSvgUrl(url: string): boolean {
  return /\.svg(\?|#|$)/i.test(url);
}

/** SVG figures embed as PNGs converted by the wsrv.nl proxy (see
 *  figureBlocks in fulltext.ts); those URLs are raster output, not SVG,
 *  even though the encoded source URL inside them ends in .svg. */
function isWsrvPngUrl(url: string): boolean {
  return /^https:\/\/wsrv\.nl\/\?/i.test(url) && /[?&]output=png(&|$)/i.test(url);
}

/** Split a pipe-table row into cells, respecting \| escapes. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  const body = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") { cur += "\\|"; i++; continue; }
    if (body[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += body[i];
  }
  cells.push(cur.trim());
  return cells;
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isTableSeparator = (line: string) => /^\s*\|[\s:|-]+\|\s*$/.test(line) && line.includes("-");

/**
 * Make a rich-Markdown part safe to send:
 * - Raw SVG figures become tappable links, not embedded media. Telegram
 *   fetches embedded images server-side and an SVG it cannot rasterise
 *   can reject the WHOLE message (prime suspect for the 1.6.3+ read-now
 *   regression: Fig. 1 of GeoCLNO is an SVG, and the first part died with
 *   it). SVG figures converted to PNG via wsrv.nl are raster and stay.
 * - Non-http(s) image URLs become links/text, never media.
 * - Pipe tables get consistent column counts (rows padded/truncated to the
 *   header width, separator normalised).
 * - <details> tags are balanced.
 */
export function validateRichMarkdown(md: string): string {
  let out = md.replace(IMAGE_RE, (whole, alt: string, url: string) => {
    if (/^https?:\/\//i.test(url) && (isWsrvPngUrl(url) || !isSvgUrl(url))) return whole;
    const label = alt.trim() || "Figure";
    return /^https?:\/\//i.test(url) ? `[🖼 ${label}](${url})` : `🖼 ${label}`;
  });

  const lines = out.split("\n");
  const fixed: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const width = Math.max(1, tableCells(lines[i]).length);
      const render = (cells: string[]) =>
        `| ${[...cells, ...Array(width).fill(" ")].slice(0, width).map(c => c || " ").join(" | ")} |`;
      fixed.push(render(tableCells(lines[i])));
      fixed.push(`| ${Array(width).fill("---").join(" | ")} |`);
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        fixed.push(render(tableCells(lines[i])));
        i++;
      }
      i--; // outer loop re-increments
      continue;
    }
    fixed.push(lines[i]);
  }
  out = fixed.join("\n");

  const opens = (out.match(/<details\b[^>]*>/gi) || []).length;
  const closes = (out.match(/<\/details>/gi) || []).length;
  if (opens > closes) out += "\n" + "</details>".repeat(opens - closes);
  else if (closes > opens) {
    let excess = closes - opens;
    out = out.replace(/<\/details>/gi, m => (excess-- > 0 ? "" : m));
  }
  return out;
}

/**
 * Second attempt after Telegram rejects a part: same content, plainer
 * constructs — pipe tables become "cell · cell" lines, every image becomes
 * a link, display math becomes inline math, <details> wrappers drop.
 */
export function simplifyRichMarkdown(md: string): string {
  // wsrv.nl proxy images drop out entirely: if the proxy is down, the
  // retry must not depend on it. The caption's original "open figure"
  // link stays, so the figure is still one tap away.
  let out = md.replace(IMAGE_RE, (_w, alt: string, url: string) =>
    isWsrvPngUrl(url) ? "" :
    /^https?:\/\//i.test(url) ? `[🖼 ${alt.trim() || "Figure"}](${url})` : `🖼 ${alt.trim() || "Figure"}`);
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, (_w, tex: string) => `$${tex.replace(/\s+/g, " ").trim()}$`);
  out = out.replace(/<\/?details\b[^>]*>|<\/?summary\b[^>]*>/gi, "");
  const lines: string[] = [];
  for (const line of out.split("\n")) {
    if (isTableSeparator(line)) continue;
    if (isTableRow(line)) {
      const cells = tableCells(line).map(c => c.replace(/\\\|/g, "|")).filter(Boolean);
      if (cells.length) lines.push(cells.join(" · "));
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Last resort for one part: classic Telegram HTML text chunks (≤3500 chars
 * each). Markdown structure becomes bold headings and real links; the text
 * itself survives even when rich rendering refuses it twice.
 */
export function richToClassicChunks(md: string, limit = 3500): string[] {
  const plain = simplifyRichMarkdown(md);
  const htmlLines: string[] = [];
  for (const rawLine of plain.split("\n")) {
    let line = rawLine;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) line = heading[1];
    // Links/images first (placeholders), then escape, then restore.
    const links: string[] = [];
    line = line.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_w, text: string, url: string) => {
      links.push(`<a href="${escapeHtml(url)}">${escapeHtml(text.replace(/\\(.)/g, "$1"))}</a>`);
      return `\u0001${links.length - 1}\u0002`;
    });
    line = escapeHtml(line)
      .replace(/\\([`*_[\]~|<>#])/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/\*([^*\n]+)\*/g, "<i>$1</i>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
    line = line.replace(/\u0001(\d+)\u0002/g, (_w, n: string) => links[Number(n)] || "");
    htmlLines.push(heading && line.trim() ? `<b>${line.trim()}</b>` : line);
  }
  const chunks: string[] = [];
  let current = "";
  const pushLine = (line: string) => {
    if (line.length > limit) {
      if (current) { chunks.push(current); current = ""; }
      // Hard-split a pathological line; placeholders are already restored,
      // and a split inside a tag is avoided by cutting at spaces.
      let rest = line;
      while (rest.length > limit) {
        let cut = rest.lastIndexOf(" ", limit);
        if (cut < limit / 2) cut = limit;
        chunks.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
      }
      if (rest) pushLine(rest);
      return;
    }
    const candidate = current ? current + "\n" + line : line;
    if (candidate.length <= limit) { current = candidate; return; }
    if (current) chunks.push(current);
    current = line;
  };
  for (const line of htmlLines) pushLine(line);
  if (current.trim()) chunks.push(current);
  return chunks.length ? chunks : ["(empty)"];
}
