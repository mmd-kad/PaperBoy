// 🌐 HTML file choice under 📰 Read now: the same whole paper as one
// standalone .html document the owner can keep, search and read offline.
// Rendered from the rich-Markdown parts buildReadNow already produced (and
// cached in KV), so both choices share one fetch and one cache — no second
// copy stored. No external CSS/JS; only figure images are hotlinked.
// Equations arrive as ⟦math:N⟧$TeX$⟦/math⟧ markers plus a MathEntry list:
// the original MathML is embedded so the browser renders real equations
// natively; TeX text is only the fallback when no MathML was available.

import { escapeHtml } from "../utils/helpers";
import { RichPaper } from "./digest";
import type { MathEntry } from "./fulltext";

function safeUrl(url: string): string {
  const decoded = url.replace(/%20/g, " ").replace(/%28/g, "(").replace(/%29/g, ")");
  return /^(https?:\/\/|mailto:|#)/i.test(decoded) ? escapeHtml(decoded) : "#";
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/\\(.)/g, "$1").replace(/[*`]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "section";
}

/** paperboy-<arxiv id>.html, else a title slug. */
export function htmlFilename(paper: RichPaper): string {
  if (paper.arxivId) return `paperboy-${paper.arxivId.replace(/v\d+$/, "")}.html`;
  if (paper.doi) return `paperboy-${slugify(paper.doi)}.html`;
  return `paperboy-${slugify(paper.title).slice(0, 60)}.html`;
}

/** Inline rich Markdown -> HTML. Input is our own generated Markdown, but
 *  paper text inside it is untrusted, so everything is escaped by default. */
/** One equation as HTML: native MathML when we have it, styled TeX otherwise. */
function mathHtml(entry: MathEntry | undefined, tex: string): string {
  if (entry?.mathml) return entry.mathml;
  const clean = (entry?.tex || tex).replace(/^\$+|\$+$/g, "").trim();
  return clean ? `<span class="math">${escapeHtml(clean)}</span>` : "";
}

export function inlineHtml(md: string, math: MathEntry[] = []): string {
  let out = "";
  let i = 0;
  const plain = (s: string) => escapeHtml(s.replace(/\\(.)/g, "$1"));
  while (i < md.length) {
    const rest = md.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^⟦math:(\d+)⟧\s*(\$\$?[\s\S]*?\$\$?)\s*⟦\/math⟧/))) {
      out += mathHtml(math[Number(m[1])], m[2]);
    } else if ((m = rest.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/))) {
      out += `<img src="${safeUrl(m[2])}" alt="${escapeHtml(m[1])}" loading="lazy">`;
    } else if ((m = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/))) {
      out += `<a href="${safeUrl(m[2])}">${inlineHtml(m[1], math)}</a>`;
    } else if ((m = rest.match(/^\*\*([^*]+)\*\*/))) {
      out += `<strong>${inlineHtml(m[1], math)}</strong>`;
    } else if ((m = rest.match(/^\*([^*]+)\*/))) {
      out += `<em>${inlineHtml(m[1], math)}</em>`;
    } else if ((m = rest.match(/^`([^`]+)`/))) {
      out += `<code>${escapeHtml(m[1])}</code>`;
    } else if ((m = rest.match(/^\$\$([^$]+)\$\$/)) || (m = rest.match(/^\$([^$\n]+)\$/))) {
      out += `<span class="math">${escapeHtml(m[1].trim())}</span>`;
    } else if ((m = rest.match(/^\\(.)/))) {
      out += escapeHtml(m[1]);
    } else {
      // Plain run up to the next markup character.
      const next = rest.slice(1).search(/[!\[*`$\\⟦]/);
      const take = next === -1 ? rest.length : next + 1;
      out += plain(rest.slice(0, take));
      i += take;
      continue;
    }
    i += m[0].length;
  }
  return out;
}

const CSS = `
:root{color-scheme:light dark}
body{font-family:Georgia,'Times New Roman',serif;line-height:1.65;margin:0 auto;max-width:46rem;padding:2rem 1.25rem 4rem;color:#1a1a1a;background:#fdfdfa}
h1{font-size:1.7rem;line-height:1.3}h2{font-size:1.35rem;margin-top:2.2rem}h3{font-size:1.15rem;margin-top:1.8rem}h4{font-size:1.02rem}
a{color:#0b5cad}figure{margin:1.5rem 0;text-align:center}figure img{max-width:100%;height:auto;background:#fff}
figcaption,.caption{font-size:.9rem;color:#555;margin-top:.5rem;text-align:left}
.table-wrap{overflow-x:auto}table{border-collapse:collapse;font-size:.92rem;margin:1rem 0}
th,td{border:1px solid #bbb;padding:.35rem .6rem;text-align:left}
code{font-family:ui-monospace,monospace;font-size:.9em}pre{overflow-x:auto;background:#f0f0ea;padding:1rem}
.math{font-family:'Times New Roman',serif;font-style:italic}math{font-size:1.02em}.math-block{text-align:center;margin:1.1rem 0;overflow-x:auto;padding:.2rem 0}.math-block math{font-size:1.12em}
nav.toc{background:#f4f4ee;border:1px solid #ddd;border-radius:.5rem;padding:.5rem 1.5rem;margin:1.5rem 0}
blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1rem;color:#444}
footer{margin-top:3rem;font-size:.85rem;color:#777;border-top:1px solid #ddd;padding-top:1rem}
@media (prefers-color-scheme:dark){body{color:#e6e6e0;background:#17181a}a{color:#7db8f0}
nav.toc{background:#1f2023;border-color:#333}th,td{border-color:#444}pre{background:#222}
figcaption,.caption{color:#aaa}blockquote{color:#bbb;border-color:#444}footer{color:#999;border-color:#333}}
`.trim();

/**
 * Whole paper as one standalone HTML document. `parts` are the rich-Markdown
 * messages from buildReadNow (header, Contents, sections…); continued-part
 * headings are dropped and the Contents list becomes anchor links.
 */
export function renderPaperHtml(paper: RichPaper, parts: string[], math: MathEntry[] = []): string {
  const blocks: string[] = [];
  for (const part of parts) {
    for (const block of part.split(/\n\n+/)) {
      const b = block.trim();
      if (!b || /^##\s+📰.*\(continued\)$/.test(b)) continue;
      blocks.push(b);
    }
  }

  // Heading anchors first, so Contents items can link to them.
  const anchors = new Map<string, string>();
  const used = new Set<string>();
  for (const b of blocks) {
    const h = b.match(/^(#{2,4})\s+(.+)$/s);
    if (!h) continue;
    const text = h[2].replace(/\s+/g, " ").trim();
    let id = slugify(text);
    for (let n = 2; used.has(id); n++) id = `${slugify(text)}-${n}`;
    used.add(id);
    if (!anchors.has(slugify(text))) anchors.set(slugify(text), id);
  }

  const out: string[] = [];
  let inToc = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const heading = b.match(/^(#{1,4})\s+(.+)$/s);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].replace(/\s+/g, " ").trim();
      inToc = level === 2 && /^Contents$/i.test(text);
      if (level === 1) {
        out.push(`<h1>${inlineHtml(text.replace(/^📰\s*/, ""), math)}</h1>`);
      } else {
        out.push(`<h${level} id="${anchors.get(slugify(text)) || slugify(text)}">${inlineHtml(text, math)}</h${level}>`);
      }
      continue;
    }
    if (b === "---") { out.push("<hr>"); inToc = false; continue; }
    if (/^```/.test(b)) {
      out.push(`<pre>${escapeHtml(b.replace(/^```\n?/, "").replace(/\n?```$/, ""))}</pre>`);
      inToc = false; continue;
    }
    const displayMath = b.match(/^⟦math:(\d+)⟧\s*(\$\$[\s\S]*\$\$)\s*⟦\/math⟧$/);
    if (displayMath || /^\$\$[\s\S]+\$\$$/.test(b)) {
      const inner = displayMath
        ? mathHtml(math[Number(displayMath[1])], displayMath[2])
        : `<span class="math">${escapeHtml(b.slice(2, -2).trim())}</span>`;
      out.push(`<div class="math-block">${inner}</div>`);
      inToc = false; continue;
    }
    const image = b.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (image) {
      // The following italic block is the caption; fold it into the figure.
      let caption = "";
      const next = blocks[i + 1] || "";
      if (/^\*[^*][\s\S]*\*$/.test(next) && !next.startsWith("**")) {
        caption = `<figcaption>${inlineHtml(next.slice(1, -1), math)}</figcaption>`;
        i++;
      }
      out.push(`<figure><img src="${safeUrl(image[2])}" alt="${escapeHtml(image[1])}" loading="lazy">${caption}</figure>`);
      inToc = false; continue;
    }
    const lines = b.split("\n");
    if (lines.length >= 2 && lines[0].startsWith("|") && /^\|[\s:|-]+\|$/.test(lines[1])) {
      const cells = (line: string) => line.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const head = cells(lines[0]).map(c => `<th>${inlineHtml(c, math)}</th>`).join("");
      const rows = lines.slice(2).filter(l => l.startsWith("|"))
        .map(l => `<tr>${cells(l).map(c => `<td>${inlineHtml(c, math)}</td>`).join("")}</tr>`).join("");
      out.push(`<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`);
      inToc = false; continue;
    }
    if (lines.every(l => /^\s*(-|\d+\.)\s+/.test(l))) {
      const ordered = /^\s*\d+\./.test(lines[0]);
      const items = lines.map(l => {
        const indent = (l.match(/^\s*/)![0].length / 2) || 0;
        const text = l.replace(/^\s*(-|\d+\.)\s+/, "");
        const anchor = inToc ? anchors.get(slugify(text)) : undefined;
        const inner = anchor
          ? `<a href="#${anchor}">${inlineHtml(text, math)}</a>`
          : inlineHtml(text, math);
        return `<li${indent ? ` style="margin-left:${indent * 1.2}rem"` : ""}>${inner}</li>`;
      }).join("");
      const list = `<${ordered ? "ol" : "ul"}>${items}</${ordered ? "ol" : "ul"}>`;
      out.push(inToc ? `<nav class="toc">${list}</nav>` : list);
      inToc = false; continue;
    }
    if (lines.every(l => l.startsWith("> "))) {
      out.push(`<blockquote>${inlineHtml(lines.map(l => l.slice(2)).join(" "), math)}</blockquote>`);
      inToc = false; continue;
    }
    inToc = false;
    out.push(`<p>${inlineHtml(b.replace(/\n/g, " "), math)}</p>`);
  }

  const title = paper.title.replace(/\s+/g, " ").trim() || "Paper";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
${out.join("\n")}
<footer>Saved with Paperboy. Figures are loaded from the original paper's site; links above go to the publisher / arXiv record.</footer>
</body>
</html>
`;
}
