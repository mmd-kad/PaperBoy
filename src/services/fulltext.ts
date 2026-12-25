// 📰 Read now, full paper: fetch an openly available full text and convert
// it to Telegram rich Markdown (headings, table of contents, figures,
// tables, math). Sources, best first: arXiv HTML, Europe PMC open-access
// XML, a publisher TDM HTML/XML link from Crossref. When none exists
// (paywalled IEEE/Springer/Wiley…), the caller falls back to the abstract
// message with links — a PDF alone cannot be parsed inside a Worker.
// Converted parts are cached in KV so re-taps are instant.

import { Env } from "../types";
import { decodeHtmlEntities, escapeHtml, Logger } from "../utils/helpers";
import { buildRichHeader, buildRichPaper, chunkRichBlocks, escapeMarkdown, markdownUrl, RichPaper } from "./digest";

const UA = "paperboy/1.6 (+https://github.com/mmd-kad/PaperBoy)";
const FETCH_TIMEOUT_MS = 8000;
/**
 * CPU guard (v1.6.6): Workers Free allows ~10 ms CPU per request, and
 * converting a whole paper is the most CPU-heavy thing Paperboy does.
 * Measured locally after optimization: 485 KB / 269 equations ≈ 27 ms,
 * 1.07 MB ≈ 53 ms, 1.22 MB ≈ 53 ms (the 485 KB paper converted fine live
 * on a free Worker even before optimization, at ≈93 ms local). So papers
 * up to 1.2 MB convert — roughly half the proven-live cost — and anything
 * larger, or with an extreme equation count, degrades to abstract + link
 * instead of risking error 1102 (Exceeded CPU Time Limits).
 */
export const MAX_FULLTEXT_BYTES = 1_200_000;
export const MAX_EQUATIONS = 1200;
const MAX_FIGURES = 30;
const MAX_BODY_CHARS = 240_000; // ~8 rich messages; beyond that, link out
const CACHE_PREFIX = "fulltext:";
const CACHE_TTL_SECONDS = 30 * 86400;
const CACHE_MAX_BYTES = 500_000;

export type FullTextSource = "arxiv-html" | "europepmc" | "crossref-tdm" | "abstract" | "too-large";

/** One equation: TeX for Telegram rich Markdown, original MathML for the
 *  HTML file (browsers render MathML natively — real equations, not TeX
 *  text). In the Markdown parts each equation is wrapped in markers,
 *  ⟦math:N⟧$tex$⟦/math⟧, so the HTML renderer can swap in entry N's MathML
 *  while the Telegram sender just strips the markers. */
export interface MathEntry {
  tex: string;
  mathml?: string;
  display?: boolean;
}

export interface ReadNowResult {
  parts: string[];
  source: FullTextSource;
  math?: MathEntry[];
  /** Cache format version; entries without it predate MathML and regenerate. */
  v?: number;
}

export const MATH_MARKER = /⟦math:(\d+)⟧(\$\$?[\s\S]*?\$\$?)⟦\/math⟧/g;

/** Rich-Markdown parts ready for Telegram: math markers stripped, $TeX$ kept. */
export function toRichParts(parts: string[]): string[] {
  return parts.map(part => part.replace(MATH_MARKER, "$2"));
}

// ---------------------------------------------------------------------------
// Tiny DOM (enough for LaTeXML HTML and JATS XML; no parser dependency)
// ---------------------------------------------------------------------------

interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Array<Node | string>;
}

const VOID_TAGS = new Set(["img", "br", "hr", "meta", "link", "input", "graphic", "inline-graphic", "col", "embed"]);

// Hoisted: compiling these per tag / per document was measurable CPU on
// megabyte papers. parseMarkup is synchronous and never re-entrant, so
// shared regexes with reset lastIndex are safe.
const TOKEN_RE = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|</g;
const ATTR_RE = /([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const CLOSE_SCRIPT_RE = /<\/script/gi;
const CLOSE_STYLE_RE = /<\/style/gi;

export function parseMarkup(markup: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [] };
  const stack: Node[] = [root];
  const token = TOKEN_RE;
  token.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = token.exec(markup)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) { top.children.push(m[1]); continue; } // CDATA, literal
    if (m[6] !== undefined) { top.children.push(decodeHtmlEntities(m[6])); continue; }
    if (m[0] === "<") { top.children.push("<"); continue; }
    if (!m[3]) continue; // comment / doctype / PI
    const tag = m[3].toLowerCase();
    if (m[2] === "/") {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    if (m[4]) {
      const attrRe = ATTR_RE;
      attrRe.lastIndex = 0;
      let a: RegExpExecArray | null;
      while ((a = attrRe.exec(m[4])) !== null) {
        attrs[a[1].toLowerCase()] = decodeHtmlEntities(a[2] ?? a[3] ?? a[4] ?? "");
      }
    }
    const node: Node = { tag, attrs, children: [] };
    top.children.push(node);
    if (m[5] === "/" || VOID_TAGS.has(tag)) continue;
    if (tag === "script" || tag === "style") {
      // Skip raw content up to the closing tag. (Previously this lowercased
      // the whole document per script/style tag — O(n) copy each time.)
      const closeRe = tag === "script" ? CLOSE_SCRIPT_RE : CLOSE_STYLE_RE;
      closeRe.lastIndex = token.lastIndex;
      const close = closeRe.exec(markup);
      token.lastIndex = close ? close.index : markup.length;
      continue;
    }
    stack.push(node);
  }
  return root;
}

const classSets = new WeakMap<Node, Set<string>>();
function hasClass(node: Node, name: string): boolean {
  // walk() checks up to 9 skip-classes per node; splitting the class string
  // on every check was pure waste. Cache the set per node.
  let set = classSets.get(node);
  if (!set) {
    set = new Set((node.attrs.class || "").split(/\s+/).filter(Boolean));
    classSets.set(node, set);
  }
  return set.has(name);
}
function findFirst(node: Node, pred: (n: Node) => boolean): Node | null {
  if (pred(node)) return node;
  for (const c of node.children) {
    if (typeof c !== "string") {
      const hit = findFirst(c, pred);
      if (hit) return hit;
    }
  }
  return null;
}
function plainText(node: Node): string {
  const parts: string[] = [];
  const collect = (n: Node) => {
    for (const c of n.children) {
      if (typeof c === "string") parts.push(c);
      else collect(c);
    }
  };
  collect(node);
  return parts.join("").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Markup -> rich Markdown blocks
// ---------------------------------------------------------------------------

export interface ConvertedPaper {
  blocks: string[];
  toc: Array<{ level: number; text: string }>;
  figures: number;
  abstract?: string;
  math: MathEntry[];
}

interface Ctx {
  baseUrl: string;
  toc: Array<{ level: number; text: string }>;
  figures: number;
  abstract?: string;
  inReferences: boolean;
  referenceChars: number;
  math: MathEntry[];
  mathMlBytes: number;
}

const MAX_MATHML_TOTAL = 350_000; // cache budget; beyond this, TeX fallback
const MAX_MATHML_ONE = 20_000;

/** Serialize a MathML subtree for the HTML file, sanitized: math elements
 *  and presentation attributes only — no scripts, event handlers, styles or
 *  javascript: links can ride along from an untrusted publisher page. */
const MATH_ATTRS = new Set([
  "display", "mathvariant", "mathsize", "mathcolor", "mathbackground", "stretchy",
  "fence", "separator", "lspace", "rspace", "movablelimits", "symmetric",
  "maxsize", "minsize", "largeop", "accent", "accentunder", "linethickness",
  "numalign", "denomalign", "bevelled", "notation", "width", "height", "depth",
  "voffset", "columnalign", "rowalign", "columnspan", "rowspan", "columnlines",
  "rowlines", "frame", "framespacing", "equalrows", "equalcolumns",
  "displaystyle", "scriptlevel", "scriptsizemultiplier", "scriptminsize",
  "infixlinebreakstyle", "decimalpoint", "form", "close", "open", "separators",
]);
function serializeMathMl(node: Node, display: boolean): string {
  const tag = node.tag.replace(/^mml:/, "");
  if (tag === "annotation" || tag === "annotation-xml") return "";
  if (tag === "semantics") return node.children.map(c => typeof c === "string" ? escapeHtml(c) : serializeMathMl(c, display)).join("");
  if (!/^m[a-z]+$/.test(tag) && tag !== "none") return "";
  const attrs: string[] = [];
  for (const [name, value] of Object.entries(node.attrs)) {
    const clean = name.replace(/^mml:/, "");
    if (clean === "href" || name === "xlink:href") {
      if (/^(#|https?:\/\/)/i.test(value)) attrs.push(`href="${escapeHtml(value)}"`);
    } else if (MATH_ATTRS.has(clean)) {
      attrs.push(`${clean}="${escapeHtml(value)}"`);
    }
  }
  if (tag === "math" && display && !node.attrs.display) attrs.push('display="block"');
  const inner = node.children.map(c => typeof c === "string" ? escapeHtml(c) : serializeMathMl(c, display)).join("");
  return `<${tag}${attrs.length ? " " + attrs.join(" ") : ""}>${inner}</${tag}>`;
}

/** Register one equation and return its marked-up Markdown form. */
function mathMarkdown(node: Node, ctx: Ctx, display: boolean): string {
  // One traversal for all three lookups (was three findFirst scans per
  // equation — hundreds of equations per paper).
  let mathNode: Node | null = node.tag === "math" || node.tag === "mml:math" ? node : null;
  let annotation: Node | null = null;
  let texMath: Node | null = null;
  const scan = (n: Node) => {
    if (mathNode && annotation && texMath) return;
    if (!mathNode && (n.tag === "math" || n.tag === "mml:math")) mathNode = n;
    else if (!annotation && n.tag === "annotation") annotation = n;
    else if (!texMath && n.tag === "tex-math") texMath = n;
    for (const c of n.children) {
      if (typeof c !== "string") scan(c);
      if (mathNode && annotation && texMath) return;
    }
  };
  scan(node);
  const tex = (node.attrs.alttext || mathNode?.attrs.alttext
    || (annotation ? plainText(annotation) : "")
    || (texMath ? plainText(texMath) : "")
    || (mathNode ? plainText(mathNode) : ""))
    .replace(/\s+/g, " ").trim().slice(0, 500);
  let mathml: string | undefined;
  if (mathNode && ctx.mathMlBytes < MAX_MATHML_TOTAL) {
    const serialized = serializeMathMl(mathNode, display);
    const hasContent = serialized.replace(/<\/?math[^>]*>/g, "").trim().length > 0;
    if (hasContent && serialized.length <= MAX_MATHML_ONE) {
      mathml = serialized;
      ctx.mathMlBytes += serialized.length;
    }
  }
  if (!tex && !mathml) return "";
  const index = ctx.math.length;
  ctx.math.push({ tex, mathml, display: display || undefined });
  // Markers hug the $$…$$ so blank-line block splitting (HTML renderer,
  // chunker) never separates an equation from its MathML entry.
  return display
    ? `\n\n⟦math:${index}⟧$$${tex}$$⟦/math⟧\n\n`
    : `⟦math:${index}⟧$${tex}$⟦/math⟧`;
}

function resolveUrl(href: string, baseUrl: string): string {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function inline(node: Node | string, ctx: Ctx): string {
  if (typeof node === "string") return escapeMarkdown(node);
  const tag = node.tag;
  const inner = () => node.children.map(c => inline(c, ctx)).join("");
  if (tag === "math" || tag === "mml:math" || tag === "inline-formula" || tag === "disp-formula") {
    return mathMarkdown(node, ctx, node.attrs.display === "block" || tag === "disp-formula");
  }
  if (tag === "annotation" || tag === "semantics") return tag === "semantics" ? "" : "";
  if (tag === "a" || tag === "xref" || tag === "ext-link") {
    const href = node.attrs.href || node.attrs["xlink:href"] || "";
    const text = inner().trim();
    if (!text) return "";
    if (!href || href.startsWith("#")) return text;
    return `[${text}](${markdownUrl(resolveUrl(href, ctx.baseUrl))})`;
  }
  if (tag === "strong" || tag === "b") { const t = inner().trim(); return t ? `**${t}**` : ""; }
  if (tag === "em" || tag === "i" || tag === "italic") { const t = inner().trim(); return t ? `*${t}*` : ""; }
  if (tag === "code" || tag === "tt" || tag === "monospace") { const t = plainText(node); return t ? `\`${t.replace(/`/g, "'")}\`` : ""; }
  if (tag === "br") return " ";
  if (tag === "img" || tag === "graphic" || tag === "inline-graphic" || tag === "object" || tag === "embed") return "";
  if (hasClass(node, "ltx_tag")) return inner().trim() + " "; // section/figure numbers
  return inner();
}

function inlineText(node: Node, ctx: Ctx): string {
  return node.children.map(c => inline(c, ctx)).join("").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

const IMAGE_EXT = /\.(svg|png|jpe?g|gif|webp)(\?|#|$)/i;

/** Image URL of an <img>/<graphic>/<object>/<embed>, or "" when not an image.
 *  arXiv HTML embeds vector figures as <object type="image/svg+xml" data=…>,
 *  not <img> — missing those silently dropped Fig. 1 of real papers. */
function imageSrc(node: Node): string {
  const src = node.attrs.src || node.attrs.data || node.attrs["data-src"]
    || (node.attrs.srcset || "").split(",")[0]?.trim().split(/\s+/)[0]
    || node.attrs["xlink:href"] || "";
  if (!src) return "";
  const type = (node.attrs.type || "").toLowerCase();
  if (type && !type.startsWith("image/")) return "";
  if ((node.tag === "object" || node.tag === "embed") && !type && !IMAGE_EXT.test(src)) return "";
  return src;
}

function figureBlocks(node: Node, ctx: Ctx): string[] {
  const blocks: string[] = [];
  const imgs: Node[] = [];
  const collect = (n: Node) => {
    if (["img", "graphic", "object", "embed"].includes(n.tag) && imageSrc(n)) imgs.push(n);
    // An <object>'s children are fallback content for browsers without SVG
    // support; collecting them too would duplicate the figure.
    if (n.tag === "object" && imageSrc(n)) return;
    for (const c of n.children) if (typeof c !== "string") collect(c);
  };
  collect(node);
  const captionNode = findFirst(node, n =>
    n.tag === "figcaption" || n.tag === "caption" || hasClass(n, "ltx_caption"));
  const caption = captionNode ? inlineText(captionNode, ctx) : "";
  const svgLinks: string[] = [];
  for (const img of imgs) {
    const src = imageSrc(img);
    if (!src || src.includes("arxiv-logo")) continue;
    if (img.attrs["content-type"] === "thumb") continue;
    const url = resolveUrl(src, ctx.baseUrl);
    if (ctx.figures < MAX_FIGURES) {
      ctx.figures++;
      // GFM image syntax; Telegram rich Markdown renders media blocks from it.
      // Alt text is plain: strip math markers (truncation could split a
      // marker pair and leak it into the message / HTML attribute).
      const alt = caption.replace(MATH_MARKER, "$2").replace(/\$/g, "")
        .replace(/\\(.)/g, "$1").replace(/[\[\]]/g, "").slice(0, 200);
      blocks.push(`![${alt || "Figure"}](${markdownUrl(url)})`);
      // Telegram may not render SVG inline; the caption link below guarantees
      // the figure is reachable either way, never silently missing.
      if (/\.svg(\?|#|$)/i.test(url) || (img.attrs.type || "").includes("svg")) svgLinks.push(url);
    }
  }
  if (caption || svgLinks.length) {
    const links = svgLinks.map(u => `[open figure](${markdownUrl(u)})`).join(" · ");
    blocks.push(`*${caption}${caption && links ? " — " : ""}${links}*`);
  }
  if (imgs.length && ctx.figures >= MAX_FIGURES && caption) {
    blocks.push("*More figures in the original paper (link at top).*");
  }
  return blocks;
}

function tableBlock(node: Node, ctx: Ctx): string[] {
  if (hasClass(node, "ltx_equation") || hasClass(node, "ltx_eqn_table")) {
    const maths: Node[] = [];
    const collect = (n: Node) => {
      if (n.tag === "math" || n.tag === "mml:math") { maths.push(n); return; }
      for (const c of n.children) if (typeof c !== "string") collect(c);
    };
    collect(node);
    return maths.map(m => mathMarkdown(m, ctx, true).trim()).filter(Boolean);
  }
  const rows: string[][] = [];
  const collectRows = (n: Node) => {
    if (n.tag === "tr") {
      const cells: string[] = [];
      for (const c of n.children) {
        if (typeof c !== "string" && (c.tag === "td" || c.tag === "th")) {
          cells.push(inlineText(c, ctx).replace(/\|/g, "\\|").replace(/\n/g, " ") || " ");
        }
      }
      if (cells.length) rows.push(cells);
      return;
    }
    for (const c of n.children) if (typeof c !== "string") collectRows(c);
  };
  collectRows(node);
  if (!rows.length) return [];
  const width = Math.min(Math.max(...rows.map(r => r.length)), 8);
  const capped = rows.slice(0, 60).map(r => [...r, ...Array(width).fill(" ")].slice(0, width));
  const lines = [
    `| ${capped[0].join(" | ")} |`,
    `| ${Array(width).fill("---").join(" | ")} |`,
    ...capped.slice(1).map(r => `| ${r.join(" | ")} |`),
  ];
  if (rows.length > 60 || Math.max(...rows.map(r => r.length)) > 8) {
    lines.push("", "*Table trimmed — full table in the original paper.*");
  }
  return [lines.join("\n")];
}

const SKIP_CLASSES = [
  "ltx_page_navbar", "ltx_toclist", "ltx_authors", "ltx_dates", "ltx_title_document",
  "ltx_page_logo", "ltx_page_footer", "ltx_pagination", "ltx_role_affiliation",
];
const SKIP_TAGS = new Set(["script", "style", "nav", "header", "footer", "form", "button", "svg", "head"]);

function walk(node: Node, ctx: Ctx, blocks: string[], secDepth: number): void {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const tag = child.tag;
    if (SKIP_TAGS.has(tag) || SKIP_CLASSES.some(c => hasClass(child, c))) continue;
    if (hasClass(child, "ltx_abstract") || tag === "abstract") {
      if (!ctx.abstract) ctx.abstract = plainText(child).replace(/^Abstract\.?\s*/i, "");
      continue;
    }
    if (/^h[2-6]$/.test(tag) || (tag === "title" && secDepth > 0)) {
      const level = tag === "title" ? Math.min(secDepth + 1, 4) : Math.min(Number(tag[1]), 4);
      const text = inlineText(child, ctx);
      const dupReferences = /references|bibliography/i.test(text)
        && ctx.toc.some(t => /references|bibliography/i.test(t.text));
      if (text && !dupReferences) {
        blocks.push(`${"#".repeat(level)} ${text}`);
        if (level <= 3) ctx.toc.push({ level, text: text.replace(/\\(.)/g, "$1").replace(/[*`]/g, "") });
        if (/references|bibliography/i.test(text)) ctx.inReferences = true;
      }
      continue;
    }
    if (tag === "h1") continue; // header already carries the title
    if (tag === "p" || tag === "para") {
      const text = inlineText(child, ctx);
      if (text) blocks.push(text);
      continue;
    }
    if (tag === "figure" || tag === "fig" || hasClass(child, "ltx_figure") || hasClass(child, "ltx_table")) {
      // Caption may wrap a table too (ltx_table): emit table then caption.
      const table = findFirst(child, n => n.tag === "table");
      if (table && tag !== "figure" && tag !== "fig") blocks.push(...tableBlock(table, ctx));
      blocks.push(...figureBlocks(child, ctx));
      continue;
    }
    if (tag === "table" || tag === "table-wrap") {
      const captionNode = findFirst(child, n => n.tag === "caption" || hasClass(n, "ltx_caption"));
      if (captionNode) {
        const cap = inlineText(captionNode, ctx);
        if (cap) blocks.push(`*${cap}*`);
      }
      const table = tag === "table" ? child : findFirst(child, n => n.tag === "table");
      if (table) blocks.push(...tableBlock(table, ctx));
      continue;
    }
    if (tag === "img" || tag === "graphic" || tag === "object" || tag === "embed") {
      blocks.push(...figureBlocks(child, ctx));
      continue;
    }
    if (tag === "ul" || tag === "ol" || tag === "list" || tag === "itemize" || tag === "enumerate") {
      const items: string[] = [];
      let n = 0;
      for (const li of child.children) {
        if (typeof li === "string" || (li.tag !== "li" && li.tag !== "list-item" && li.tag !== "item")) continue;
        n++;
        const text = inlineText(li, ctx);
        if (text) items.push(tag === "ol" || tag === "enumerate" ? `${n}. ${text}` : `- ${text}`);
      }
      if (items.length) blocks.push(items.join("\n"));
      continue;
    }
    if (tag === "pre" || tag === "code-block" || hasClass(child, "ltx_listing")) {
      const text = plainText(child).slice(0, 6000);
      if (text) blocks.push("```\n" + text.replace(/```/g, "'''") + "\n```");
      continue;
    }
    if (tag === "blockquote" || tag === "quote" || tag === "boxed-text") {
      const text = inlineText(child, ctx);
      if (text) blocks.push(text.split("\n").map(l => `> ${l}`).join("\n"));
      continue;
    }
    if (tag === "hr") { blocks.push("---"); continue; }
    if (tag === "math" || tag === "mml:math" || tag === "disp-formula") {
      const text = inline(child, ctx).trim();
      if (text) blocks.push(text);
      continue;
    }
    if (tag === "ref-list" || hasClass(child, "ltx_bibliography")) {
      if (!ctx.inReferences && !ctx.toc.some(t => /references|bibliography/i.test(t.text))) {
        blocks.push("## References"); ctx.toc.push({ level: 2, text: "References" });
      }
      ctx.inReferences = true;
      walk(child, ctx, blocks, secDepth);
      continue;
    }
    if (tag === "ref" || hasClass(child, "ltx_bibitem")) {
      const text = inlineText(child, ctx);
      if (text && ctx.referenceChars < 10_000) {
        ctx.referenceChars += text.length;
        blocks.push(`- ${text.slice(0, 500)}`);
      }
      continue;
    }
    if (tag === "sec") { walk(child, ctx, blocks, secDepth + 1); continue; }
    if (tag === "front" || tag === "article-meta" || tag === "journal-meta") continue;
    // Transparent containers: div, section, article, body, span wrappers…
    walk(child, ctx, blocks, secDepth);
  }
}

/** Convert arXiv HTML / publisher HTML / JATS XML to rich-Markdown blocks. */
export function convertFullText(markup: string, baseUrl: string): ConvertedPaper {
  const root = parseMarkup(markup.slice(0, MAX_FULLTEXT_BYTES));
  const article = findFirst(root, n => n.tag === "article" || n.tag === "body") || root;
  const ctx: Ctx = { baseUrl, toc: [], figures: 0, inReferences: false, referenceChars: 0, math: [], mathMlBytes: 0 };
  const blocks: string[] = [];
  walk(article, ctx, blocks, 0);
  // Dedupe consecutive identical blocks (nested figure wrappers).
  const deduped = blocks.filter((b, i) => b !== blocks[i - 1]);
  return { blocks: deduped, toc: ctx.toc, figures: ctx.figures, abstract: ctx.abstract, math: ctx.math };
}

// ---------------------------------------------------------------------------
// Fetching sources
// ---------------------------------------------------------------------------

type MarkupFetch = { text: string } | { tooLarge: true } | null;

/**
 * Fetch markup with a hard byte cap: a declared Content-Length over the cap
 * is refused without downloading, and the body is streamed and aborted the
 * moment it crosses the cap — a huge paper never lands in memory whole,
 * let alone reaches the converter.
 */
async function fetchMarkup(url: string, accept: string): Promise<MarkupFetch> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const declared = Number(res.headers?.get?.("content-length") || 0);
    if (declared > MAX_FULLTEXT_BYTES) {
      try { await res.body?.cancel(); } catch { /* already closed */ }
      return { tooLarge: true };
    }
    const reader = res.body?.getReader?.();
    if (!reader) {
      const text = await res.text();
      if (new TextEncoder().encode(text).length > MAX_FULLTEXT_BYTES) return { tooLarge: true };
      return text.length > 200 ? { text } : null;
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > MAX_FULLTEXT_BYTES) {
        try { await reader.cancel(); } catch { /* already closed */ }
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const text = new TextDecoder().decode(bytes);
    return text.length > 200 ? { text } : null;
  } catch {
    return null;
  }
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    count++;
    if (count > MAX_EQUATIONS) return count; // early exit: only the cap matters
    i = haystack.indexOf(needle, i + needle.length);
  }
  return count;
}

/**
 * Convert, or return null when the paper is too equation-dense to convert
 * safely / the converter throws on pathological markup. Callers then try
 * the next source and finally degrade to the abstract — never silence.
 */
function tryConvert(markup: string, baseUrl: string, logger: Logger): ConvertedPaper | "too-large" | null {
  if (countOccurrences(markup, "<math") + countOccurrences(markup, "<mml:math") > MAX_EQUATIONS) {
    return "too-large";
  }
  try {
    const converted = convertFullText(markup, baseUrl);
    return converted.blocks.length >= 3 ? converted : null;
  } catch (e) {
    logger.warn(`read-now conversion failed, trying next source: ${e}`);
    return null;
  }
}

async function fetchJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

interface Enrichment {
  arxivId?: string;
  openAccessPdf?: string;
  license?: string;
  keywords?: string[];
  abstract?: string;
  tdmUrl?: string;
}

async function crossrefEnrichment(doi: string): Promise<Enrichment> {
  const data = await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  const work = data?.message;
  if (!work) return {};
  const links: any[] = Array.isArray(work.link) ? work.link : [];
  const tdm = links.find(l => /text\/(html|xml)|application\/xml/.test(l["content-type"] || "") && l.URL);
  const license = Array.isArray(work.license) && work.license[0]?.URL
    ? String(work.license[0].URL).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")
    : undefined;
  return {
    tdmUrl: tdm?.URL,
    license,
    keywords: Array.isArray(work.subject) ? work.subject.slice(0, 12) : undefined,
    abstract: typeof work.abstract === "string"
      ? decodeHtmlEntities(work.abstract.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim() || undefined
      : undefined,
  };
}

async function semanticScholarEnrichment(paper: RichPaper): Promise<Enrichment> {
  const id = paper.doi ? `DOI:${paper.doi}` : paper.arxivId ? `arXiv:${paper.arxivId}` : null;
  if (!id) return {};
  const data = await fetchJson(
    `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}?fields=openAccessPdf,externalIds`);
  if (!data) return {};
  return {
    arxivId: data.externalIds?.ArXiv || undefined,
    openAccessPdf: data.openAccessPdf?.url || undefined,
  };
}

async function europePmcFullText(doi: string): Promise<{ xml: string; pmcid: string } | { tooLarge: true; pmcid: string } | null> {
  const search = await fetchJson(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`DOI:"${doi}"`)}&format=json&resultType=core&pageSize=1`);
  const hit = search?.resultList?.result?.[0];
  const pmcid = hit?.pmcid || hit?.fullTextIdList?.fullTextId?.[0];
  if (!pmcid) return null;
  const fetched = await fetchMarkup(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`,
    "application/xml");
  if (!fetched) return null;
  return "tooLarge" in fetched ? { tooLarge: true, pmcid } : { xml: fetched.text, pmcid };
}

function assemble(paper: RichPaper, converted: ConvertedPaper, sourceNote: string): { parts: string[]; math: MathEntry[] } {
  const enriched: RichPaper = {
    ...paper,
    abstract: paper.abstract || converted.abstract,
  };
  const head = buildRichHeader(enriched, sourceNote);
  const blocks = [...head];
  const docHasAbstract = converted.blocks.some(b => /^##\s+Abstract\b/i.test(b));
  if (enriched.abstract && !docHasAbstract) {
    blocks.push("## Abstract", escapeMarkdown(enriched.abstract.replace(/\s+/g, " ").trim()));
  }
  if (converted.toc.length >= 2) {
    const toc = converted.toc.slice(0, 60)
      .map(t => `${"  ".repeat(Math.max(0, t.level - 2))}- ${escapeMarkdown(t.text)}`)
      .join("\n");
    blocks.push("## Contents", toc);
  }
  let used = 0;
  for (const block of converted.blocks) {
    if (used + block.length > MAX_BODY_CHARS) {
      blocks.push("*…the rest of this very long paper is in the original (link at top).*");
      break;
    }
    used += block.length;
    blocks.push(block);
  }
  return { parts: chunkRichBlocks(blocks, enriched.title), math: converted.math };
}

/** Cached read-now result for a paper, if a previous tap already fetched it. */
export async function peekCachedReadNow(env: Env, paperId?: string): Promise<ReadNowResult | null> {
  if (!paperId) return null;
  try {
    const cached = await env.PAPER_KV.get(CACHE_PREFIX + paperId);
    if (!cached) return null;
    const parsed = JSON.parse(cached);
    // Pre-1.6.4 entries have no MathML for the HTML file — regenerate them.
    if (parsed.v !== 2) return null;
    return Array.isArray(parsed.parts) && parsed.parts.length ? parsed as ReadNowResult : null;
  } catch {
    return null;
  }
}

/**
 * The whole paper when an open full text exists; otherwise the abstract
 * message with every link we could find. Never throws.
 */
export async function buildReadNow(env: Env, paper: RichPaper & { id?: string }, logger: Logger): Promise<ReadNowResult> {
  const cacheKey = paper.id ? CACHE_PREFIX + paper.id : null;
  const cached = await peekCachedReadNow(env, paper.id);
  if (cached) return cached;

  const finish = async (result: ReadNowResult): Promise<ReadNowResult> => {
    result = { ...result, v: 2 };
    if (cacheKey && result.source !== "abstract") {
      try {
        const value = JSON.stringify(result);
        if (value.length <= CACHE_MAX_BYTES) {
          await env.PAPER_KV.put(cacheKey, value, { expirationTtl: CACHE_TTL_SECONDS });
        }
      } catch { /* best-effort */ }
    }
    return result;
  };

  let enrichment: Enrichment = {};
  let tooLargeUrl: string | undefined;
  try {
    let arxivId = paper.arxivId?.replace(/v\d+$/, "");

    if (!arxivId && paper.doi) {
      // Parallel: who has an open copy, and what metadata can we add?
      const [s2, crossref] = await Promise.all([
        semanticScholarEnrichment(paper),
        crossrefEnrichment(paper.doi),
      ]);
      enrichment = { ...crossref, ...s2 };
      arxivId = s2.arxivId?.replace(/v\d+$/, "");
    }

    if (arxivId) {
      const fetched = await fetchMarkup(`https://arxiv.org/html/${arxivId}`, "text/html");
      if (fetched && "tooLarge" in fetched) {
        tooLargeUrl = `https://arxiv.org/html/${arxivId}`;
      } else if (fetched && /ltx_|<article|<section/i.test(fetched.text)) {
        const converted = tryConvert(fetched.text, "https://arxiv.org/html/", logger);
        if (converted === "too-large") {
          tooLargeUrl = `https://arxiv.org/html/${arxivId}`;
        } else if (converted) {
          return finish({
            ...assemble({ ...paper, arxivId, ...pickMeta(enrichment) }, converted,
              `📖 *Full text from [arXiv HTML](https://arxiv.org/abs/${arxivId}) — figures, tables and references included.*`),
            source: "arxiv-html",
          });
        }
      }
    }

    if (paper.doi) {
      const [epmc, crossref] = await Promise.all([
        europePmcFullText(paper.doi),
        enrichment.tdmUrl || enrichment.license ? Promise.resolve(enrichment) : crossrefEnrichment(paper.doi),
      ]);
      enrichment = { ...crossref, ...enrichment };
      if (epmc && "tooLarge" in epmc) {
        tooLargeUrl = tooLargeUrl || `https://europepmc.org/article/MED/${epmc.pmcid}`;
      } else if (epmc) {
        const converted = tryConvert(epmc.xml, `https://europepmc.org/articles/${epmc.pmcid}/bin/`, logger);
        if (converted === "too-large") {
          tooLargeUrl = tooLargeUrl || `https://europepmc.org/article/MED/${epmc.pmcid}`;
        } else if (converted) {
          return finish({
            ...assemble({ ...paper, ...pickMeta(enrichment) }, converted,
              `📖 *Open-access full text from [Europe PMC](https://europepmc.org/article/MED/${epmc.pmcid}) — figures, tables and references included.*`),
            source: "europepmc",
          });
        }
      }
      if (enrichment.tdmUrl) {
        const fetched = await fetchMarkup(enrichment.tdmUrl, "text/html,application/xml");
        if (fetched && "tooLarge" in fetched) {
          tooLargeUrl = tooLargeUrl || enrichment.tdmUrl;
        } else if (fetched) {
          const converted = tryConvert(fetched.text, enrichment.tdmUrl, logger);
          if (converted === "too-large") {
            tooLargeUrl = tooLargeUrl || enrichment.tdmUrl;
          } else if (converted) {
            return finish({
              ...assemble({ ...paper, ...pickMeta(enrichment) }, converted,
                "📖 *Publisher open full text — figures, tables and references included where provided.*"),
              source: "crossref-tdm",
            });
          }
        }
      }
      if (!enrichment.openAccessPdf) {
        const s2 = await semanticScholarEnrichment(paper);
        enrichment = { ...enrichment, ...s2 };
      }
    }
  } catch (e) {
    logger.warn(`read-now full text failed, abstract fallback: ${e}`);
  }

  if (tooLargeUrl) {
    // Degrade, never die: abstract + links + a clear reason and the way to
    // the full text. Cached (deterministic for this paper) so re-taps don't
    // re-download a megabyte just to refuse it again.
    const note = `📚 *This paper is very large — converting it here could exceed the Worker's CPU limit, so here's the abstract. [Read the full text](${markdownUrl(tooLargeUrl)}).*`;
    return finish({
      parts: buildRichPaper({ ...paper, ...pickMeta(enrichment), abstract: paper.abstract || enrichment.abstract }, note),
      source: "too-large",
    });
  }

  const pdf = enrichment.openAccessPdf;
  const note = pdf
    ? `📄 *No open HTML full text found — [open-access PDF](${markdownUrl(pdf)}) is available; abstract below.*`
    : "📄 *No open full text found (publisher copy may be paywalled) — abstract and links below.*";
  return {
    parts: buildRichPaper({ ...paper, ...pickMeta(enrichment), abstract: paper.abstract || enrichment.abstract }, note),
    source: "abstract",
  };
}

function pickMeta(e: Enrichment): Partial<RichPaper> {
  const out: Partial<RichPaper> = {};
  if (e.license) out.license = e.license;
  if (e.keywords?.length) out.keywords = e.keywords;
  return out;
}
