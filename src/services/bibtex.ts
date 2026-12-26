// BibTeX export of ⭐ bookmarks (/bib). Pure formatting, no I/O.

import type { Bookmark } from "./history";

function bibEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/[{}$&#^_~%]/g, c => "\\" + c);
}

/** Citation key: firstauthorlastname + year + first title word, deduped. */
function citeKey(b: Bookmark, used: Set<string>): string {
  const author = (b.authors && b.authors[0]) || "anon";
  const last = author.trim().split(/\s+/).pop() || "anon";
  const year = (b.publishedAt || "").slice(0, 4) || "nd";
  const word = (b.title.toLowerCase().match(/[a-z]{3,}/) || ["paper"])[0];
  let key = (last + year + word).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!key) key = "paper";
  let candidate = key;
  let n = 2;
  while (used.has(candidate)) candidate = key + n++;
  used.add(candidate);
  return candidate;
}

export function bookmarksToBibtex(bookmarks: Bookmark[]): string {
  const used = new Set<string>();
  const entries = bookmarks.map(b => {
    const type = b.arxivId && !b.venue ? "misc" : "article";
    const fields: Array<[string, string]> = [["title", b.title]];
    if (b.authors?.length) fields.push(["author", b.authors.join(" and ")]);
    if (b.venue) fields.push([type === "article" ? "journal" : "howpublished", b.venue]);
    const year = (b.publishedAt || "").slice(0, 4);
    if (/^\d{4}$/.test(year)) fields.push(["year", year]);
    if (b.doi) fields.push(["doi", b.doi]);
    if (b.arxivId) {
      fields.push(["eprint", b.arxivId.replace(/v\d+$/, "")]);
      fields.push(["archivePrefix", "arXiv"]);
      if (!b.url) fields.push(["url", `https://arxiv.org/abs/${b.arxivId.replace(/v\d+$/, "")}`]);
    }
    if (b.url) fields.push(["url", b.url]);
    const body = fields.map(([k, v]) => `  ${k} = {${bibEscape(v)}}`).join(",\n");
    return `@${type}{${citeKey(b, used)},\n${body}\n}`;
  });
  return entries.join("\n\n") + (entries.length ? "\n" : "");
}
