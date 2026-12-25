// 📰 Read now full paper (v1.6.2): arXiv HTML / Europe PMC OA / Crossref TDM
// conversion to rich Markdown, source fallback, KV cache. Synthetic fixtures.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convertFullText, buildReadNow, peekCachedReadNow } from "../src/services/fulltext";
import { renderPaperHtml, htmlFilename, inlineHtml } from "../src/services/html_file";
import { RICH_MESSAGE_LIMIT } from "../src/services/digest";
import { createLogger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

const logger = createLogger({ LOG_LEVEL: "error" });

const ARXIV_HTML = `<html><head><title>x</title><script>evil()</script></head><body>
<nav class="ltx_page_navbar">menu</nav>
<article class="ltx_document">
<h1 class="ltx_title ltx_title_document">A Synthetic Paper</h1>
<div class="ltx_authors">Jane Lee</div>
<section id="S1" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag ltx_tag_section">1</span>Intro &amp; Setup</h2>
<p class="ltx_p">Gain is <math alttext="G = \\frac{a}{b}"><semantics><annotation encoding="application/x-tex">G = \\frac{a}{b}</annotation></semantics></math> at 5 &lt; 6 GHz, see <a href="https://example.org/ref">ref</a> and <a href="#S2">Section 2</a>.</p>
<figure class="ltx_figure"><img src="2401.00001v1/fig1.png" class="ltx_graphics" alt="x">
<figcaption class="ltx_caption"><span class="ltx_tag">Figure 1:</span> Measured |S11| &amp; gain.</figcaption></figure>
<ul><li>First point</li><li>Second *point*</li></ul>
</section>
<section id="S2" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">2</span>Results</h2>
<table class="ltx_tabular"><tr><th>Freq</th><th>Gain</th></tr><tr><td>5 GHz</td><td>7 dBi</td></tr></table>
<p>Done.</p></section>
<section class="ltx_bibliography"><h2>References</h2><ul><li class="ltx_bibitem">[1] Someone, 2020.</li></ul></section>
</article></body></html>`;

const JATS = `<?xml version="1.0"?><article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>
<body><sec><title>Methods</title><p>We did things.</p>
<fig><label>Figure 1</label><caption><p>A caption.</p></caption><graphic xlink:href="fig1.jpg" content-type="image"/></fig>
<sec><title>Details</title><p>More text.</p></sec></sec>
<sec><title>Results</title><p>It worked.</p></sec></body>
<back><ref-list><ref><label>1</label><mixed-citation>Doe J. 2021.</mixed-citation></ref></ref-list></back></article>`;

describe("convertFullText", () => {
  it("arXiv HTML: TOC, headings, math, figure+caption, table, list, references", () => {
    const c = convertFullText(ARXIV_HTML, "https://arxiv.org/html/");
    const md = c.blocks.join("\n\n");
    expect(c.toc.map(t => t.text)).toEqual(["1 Intro & Setup", "2 Results", "References"]);
    expect(md).toContain("## 1 Intro \\& Setup".replace("\\&", "&"));
    expect(md).toContain("$G = \\frac{a}{b}$");
    expect(md).toContain("5 \\< 6 GHz");
    expect(md).toContain("[ref](https://example.org/ref)");
    expect(md).toContain("![");
    expect(md).toContain("(https://arxiv.org/html/2401.00001v1/fig1.png)");
    expect(md).toContain("Figure 1: Measured \\|S11\\| & gain.");
    expect(md).toContain("- First point");
    expect(md).toContain("| Freq | Gain |");
    expect(md).toContain("| 5 GHz | 7 dBi |");
    expect(md).toContain("Someone, 2020.");
    expect(md).not.toContain("evil()");
    expect(md).not.toContain("menu");
    expect(c.figures).toBe(1);
  });

  it("JATS XML: sections, nested heading levels, graphic URL, ref-list", () => {
    const c = convertFullText(JATS, "https://europepmc.org/articles/PMC1/bin/");
    const md = c.blocks.join("\n\n");
    expect(c.toc.map(t => t.text)).toContain("Methods");
    expect(md).toContain("## Methods");
    expect(md).toContain("### Details");
    expect(md).toContain("(https://europepmc.org/articles/PMC1/bin/fig1.jpg)");
    expect(md).toContain("## References");
    expect(md).toContain("Doe J. 2021.");
  });
});

describe("buildReadNow source selection", () => {
  const realFetch = global.fetch;
  let calls: string[] = [];
  function mockFetch(handler: (url: string) => { ok?: boolean; body?: string; json?: any } | null) {
    global.fetch = vi.fn(async (url: any) => {
      calls.push(String(url));
      const r = handler(String(url));
      if (!r) return { ok: false, status: 404, text: async () => "", json: async () => ({}) } as any;
      return {
        ok: r.ok !== false, status: r.ok === false ? 404 : 200,
        text: async () => r.body || "",
        json: async () => r.json ?? {},
      } as any;
    }) as any;
  }
  beforeEach(() => { calls = []; });
  afterEach(() => { global.fetch = realFetch; });

  const paper = {
    id: "arxiv:2401.00001", title: "A Synthetic Paper", url: "https://arxiv.org/abs/2401.00001",
    abstract: "Short abstract.", authors: ["Jane Lee"], arxivId: "2401.00001v2", publishedAt: "2026-12-01",
  };

  it("arXiv HTML wins, includes Contents + full text, caches in KV", async () => {
    mockFetch(url => url.includes("arxiv.org/html/") ? { body: ARXIV_HTML } : null);
    const env = fakeEnv();
    const r = await buildReadNow(env, paper, logger);
    expect(r.source).toBe("arxiv-html");
    const md = r.parts.join("\n");
    expect(md).toContain("## Contents");
    expect(md).toContain("- 1 Intro & Setup");
    expect(md).toContain("Full text from");
    for (const p of r.parts) expect(p.length).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    const before = calls.length;
    const r2 = await buildReadNow(env, paper, logger);
    expect(r2.source).toBe("arxiv-html");
    expect(calls.length).toBe(before); // cache hit, no refetch
  });

  it("arXiv 404 + no DOI falls back to abstract with note", async () => {
    mockFetch(() => null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("abstract");
    expect(r.parts.join("\n")).toContain("No open full text found");
    expect(r.parts.join("\n")).toContain("Short abstract.");
  });

  it("DOI paper: Europe PMC OA XML wins", async () => {
    mockFetch(url => {
      if (url.includes("europepmc") && url.includes("search")) {
        return { json: { resultList: { result: [{ pmcid: "PMC1" }] } } };
      }
      if (url.includes("fullTextXML")) return { body: JATS };
      if (url.includes("api.crossref.org")) return { json: { message: { license: [{ URL: "https://creativecommons.org/licenses/by/4.0/" }], subject: ["Antennas"] } } };
      if (url.includes("semanticscholar")) return { json: { externalIds: {}, openAccessPdf: null } };
      return null;
    });
    const r = await buildReadNow(fakeEnv(), {
      id: "doi:10.1/x", title: "Bio Paper", abstract: "Abs.", doi: "10.1/x", authors: ["A B"],
    }, logger);
    expect(r.source).toBe("europepmc");
    const md = r.parts.join("\n");
    expect(md).toContain("Europe PMC");
    expect(md).toContain("## Methods");
  });

  it("paywalled DOI: abstract fallback carries OA PDF link when S2 has one", async () => {
    mockFetch(url => {
      if (url.includes("semanticscholar")) return { json: { externalIds: {}, openAccessPdf: { url: "https://example.org/oa.pdf" } } };
      if (url.includes("api.crossref.org")) return { json: { message: {} } };
      return null;
    });
    const r = await buildReadNow(fakeEnv(), {
      id: "doi:10.1109/y", title: "IEEE Paper", abstract: "Abs.", doi: "10.1109/y",
    }, logger);
    expect(r.source).toBe("abstract");
    expect(r.parts.join("\n")).toContain("[open-access PDF](https://example.org/oa.pdf)");
  });

  it("long paper chunks under the rich limit", async () => {
    const big = `<article>${Array.from({ length: 40 }, (_, i) =>
      `<section><h2>Section ${i}</h2><p>${"word ".repeat(400)}</p></section>`).join("")}</article>`;
    mockFetch(url => url.includes("arxiv.org/html/") ? { body: big } : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.parts.length).toBeGreaterThan(1);
    for (const p of r.parts) expect(p.length).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    expect(r.parts[1]).toContain("(continued)");
  });
});

describe("object/embed figures (arXiv SVG)", () => {
  const SVG_HTML = `<article><section><h2>Intro</h2>
  <figure class="ltx_figure"><object type="image/svg+xml" data="2612.38170v1/fig1_rcs_method.svg" class="ltx_graphics"><img src="fallback.png"></object>
  <figcaption class="ltx_caption"><span class="ltx_tag">Fig. 1:</span> Classification of methods.</figcaption></figure>
  <figure><embed type="image/png" src="fig2.png"><figcaption>Second.</figcaption></figure>
  <figure><object type="application/pdf" data="supplement.pdf"></object><figcaption>Not a figure.</figcaption></figure>
  <p>Text.</p></section></article>`;

  it("SVG <object> becomes an image plus a tappable caption link, no fallback duplicate", () => {
    const c = convertFullText(SVG_HTML, "https://arxiv.org/html/");
    const md = c.blocks.join("\n\n");
    expect(md).toContain("(https://arxiv.org/html/2612.38170v1/fig1_rcs_method.svg)");
    expect(md).toContain("[open figure](https://arxiv.org/html/2612.38170v1/fig1_rcs_method.svg)");
    expect(md).toContain("Fig. 1: Classification of methods.");
    expect(md).not.toContain("fallback.png");
    expect(md).toContain("(https://arxiv.org/html/fig2.png)"); // raster <embed> like <img>
    expect(md).not.toContain("supplement.pdf"); // non-image object ignored
    expect(c.figures).toBe(2);
  });

  it("peekCachedReadNow returns the cached result, null when absent", async () => {
    const env = fakeEnv();
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull();
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({ parts: ["a", "b"], source: "arxiv-html" }));
    expect((await peekCachedReadNow(env, "arxiv:1"))?.parts).toHaveLength(2);
  });
});

describe("renderPaperHtml (🌐 HTML file)", () => {
  const parts = [
    "# 📰 [A <Paper> & Friends](https://arxiv.org/abs/2401.00001)\n\nJane Lee\n\n*🏛 arXiv: cs.CE · 2026-12-23*",
    "## Abstract\n\nGain $G = a/b$ at 5 \\< 6 GHz.",
    "## Contents\n\n- 1 Intro & Setup\n  - 1.1 Details\n- 2 Results",
    "## 1 Intro & Setup\n\nText with **bold** and [a link](https://example.org/x).",
    "![Fig. 1: Methods.](https://arxiv.org/html/2401.00001v1/fig1.svg)\n\n*Fig. 1: Methods. — [open figure](https://arxiv.org/html/2401.00001v1/fig1.svg)*",
    "### 1.1 Details\n\n$$E = mc^2$$",
    "## 📰 A <Paper> & Friends (continued)\n\n## 2 Results\n\n| Freq | Gain |\n| --- | --- |\n| 5 GHz | 7 dBi |",
  ];
  const html = renderPaperHtml(
    { title: "A <Paper> & Friends", arxivId: "2401.00001v2", url: "https://arxiv.org/abs/2401.00001" }, parts);

  it("standalone document: TOC anchors, figure+caption, table, math, escaping", () => {
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>A &#60;Paper&#62; &#38; Friends</title>");
    expect(html).toContain('<a href="#1-intro-setup">1 Intro &#38; Setup</a>');
    expect(html).toContain('<h2 id="1-intro-setup">');
    expect(html).toContain('<a href="#2-results">2 Results</a>');
    expect(html).toContain('<figure><img src="https://arxiv.org/html/2401.00001v1/fig1.svg"');
    expect(html).toContain("<figcaption>Fig. 1: Methods. — <a href=");
    expect(html).toContain("<th>Freq</th>");
    expect(html).toContain("<td>7 dBi</td>");
    expect(html).toContain('<span class="math">E = mc^2</span>');
    expect(html).toContain("5 &#60; 6 GHz");
    expect(html).not.toContain("(continued)");
    // No external CSS/JS — only figure/link URLs leave the file.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<link");
    expect(html).toContain("@media (prefers-color-scheme:dark)");
  });

  it("filename from arXiv id, DOI, or title slug", () => {
    expect(htmlFilename({ title: "X", arxivId: "2612.38170v1" })).toBe("paperboy-2612.38170.html");
    expect(htmlFilename({ title: "X", doi: "10.1109/TAP.2026.1" })).toBe("paperboy-10-1109-tap-2026-1.html");
    expect(htmlFilename({ title: "Wideband Metasurface Antenna!" })).toBe("paperboy-wideband-metasurface-antenna.html");
  });

  it("inlineHtml escapes untrusted text and refuses javascript: links", () => {
    expect(inlineHtml("<script>alert(1)</script>")).toContain("&#60;script&#62;");
    expect(inlineHtml("[x](javascript:alert)")).toContain('href="#"');
  });
});
