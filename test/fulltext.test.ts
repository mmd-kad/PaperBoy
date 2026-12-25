// 📰 Read now full paper (v1.6.2): arXiv HTML / Europe PMC OA / Crossref TDM
// conversion to rich Markdown, source fallback, KV cache. Synthetic fixtures.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convertFullText, buildReadNow } from "../src/services/fulltext";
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
