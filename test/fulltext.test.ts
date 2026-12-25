// 📰 Read now full paper (v1.6.2): arXiv HTML / Europe PMC OA / Crossref TDM
// conversion to rich Markdown, source fallback, KV cache. Synthetic fixtures.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convertFullText, buildReadNow, peekCachedReadNow, MAX_FULLTEXT_BYTES, MAX_EQUATIONS } from "../src/services/fulltext";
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
<p class="ltx_p">Gain is <math alttext="G = \\frac{a}{b}" onclick="evil()"><semantics><mrow><mi>G</mi><mo>=</mo><mfrac><mi>a</mi><mi>b</mi></mfrac></mrow><annotation encoding="application/x-tex">G = \\frac{a}{b}</annotation></semantics></math> at 5 &lt; 6 GHz, see <a href="https://example.org/ref">ref</a> and <a href="#S2">Section 2</a>.</p>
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
    expect(md).not.toContain("⟦math:");
    expect(md).not.toContain("onclick");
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

describe("math as rich Markdown", () => {
  it("JATS mml:math inline and display equations become $TeX$ / $$TeX$$", () => {
    const jats = `<article><body><sec><title>Methods</title>
    <p>Inline <inline-formula><mml:math><mml:mi>x</mml:mi></mml:math></inline-formula> here.</p>
    <disp-formula><mml:math display="block"><mml:mrow><mml:mi>y</mml:mi><mml:mo>=</mml:mo><mml:mn>2</mml:mn></mml:mrow></mml:math></disp-formula>
    </sec></body></article>`;
    const md = convertFullText(jats, "https://europepmc.org/articles/PMC1/bin/").blocks.join("\n\n");
    expect(md).toContain("$x$");
    expect(md).toContain("$$y=2$$");
    expect(md).not.toContain("⟦math:");
  });

  it("equation tables (ltx_equation) become display math", () => {
    const html = `<article><section><h2>S</h2>
    <table class="ltx_equation"><tr><td><math alttext="a=b"><mrow><mi>a</mi><mo>=</mo><mi>b</mi></mrow></math></td></tr></table>
    </section></article>`;
    const c = convertFullText(html, "https://arxiv.org/html/");
    expect(c.blocks[1]).toContain("$$a=b$$");
  });
});

describe("buildReadNow source selection", () => {
  const realFetch = global.fetch;
  let calls: string[] = [];
  function mockFetch(handler: (url: string) => { ok?: boolean; body?: string; json?: any; headers?: Record<string, string>; stream?: Uint8Array[] } | null) {
    global.fetch = vi.fn(async (url: any) => {
      calls.push(String(url));
      const r = handler(String(url));
      if (!r) return { ok: false, status: 404, text: async () => "", json: async () => ({}) } as any;
      let cancelled = false;
      return {
        ok: r.ok !== false, status: r.ok === false ? 404 : 200,
        headers: { get: (name: string) => r.headers?.[name.toLowerCase()] ?? null },
        body: r.stream ? {
          cancel: async () => { cancelled = true; },
          getReader: () => {
            let i = 0;
            return {
              read: async () => i < r.stream!.length
                ? { done: false, value: r.stream![i++] }
                : { done: true, value: undefined },
              cancel: async () => { cancelled = true; },
              get cancelled() { return cancelled; },
            };
          },
        } : undefined,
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
    const md = r.parts.map(p => p.markdown).join("\n");
    expect(md).toContain("## Contents");
    expect(md).toContain("- 1 Intro & Setup");
    expect(md).toContain("Full text from");
    for (const p of r.parts) expect(p.markdown.length).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    const before = calls.length;
    const r2 = await buildReadNow(env, paper, logger);
    expect(r2.source).toBe("arxiv-html");
    expect(calls.length).toBe(before); // cache hit, no refetch
  });

  it("arXiv 404 + no DOI falls back to abstract with note", async () => {
    mockFetch(() => null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("abstract");
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("No open full text found");
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("Short abstract.");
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
    const md = r.parts.map(p => p.markdown).join("\n");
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
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("[open-access PDF](https://example.org/oa.pdf)");
  });

  it("long paper packs into few long parts under the rich limit", async () => {
    const big = `<article>${Array.from({ length: 40 }, (_, i) =>
      `<section><h2>Section ${i}</h2><p>${"word ".repeat(400)}</p></section>`).join("")}</article>`;
    mockFetch(url => url.includes("arxiv.org/html/") ? { body: big } : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    // Continuous packing (v1.7.1): as FEW long parts as the limit allows,
    // not one per section — long parts collapse behind "Show more".
    expect(r.parts.length).toBeGreaterThanOrEqual(2);
    expect(r.parts.length).toBeLessThan(10);
    for (const p of r.parts) expect(p.markdown.length).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    for (const p of r.parts.slice(0, -1)) expect(p.markdown.length).toBeGreaterThan(15000);
    expect(r.parts[0].markdown).toContain("## Contents");
    const all = r.parts.map(p => p.markdown).join("\n");
    expect(all).toContain("## Section 0");
    expect(all).toContain("## Section 39");
  });

  it("CPU guard: declared Content-Length over cap degrades without downloading", async () => {
    mockFetch(url => url.includes("arxiv.org/html/")
      ? { body: ARXIV_HTML, headers: { "content-length": String(MAX_FULLTEXT_BYTES + 1) } }
      : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("too-large");
    const md = r.parts.map(p => p.markdown).join("\n");
    expect(md).toContain("very large");
    expect(md).toContain("CPU limit");
    expect(md).toContain("[Read the full text](https://arxiv.org/html/2401.00001)");
    expect(md).toContain("Short abstract.");
  });

  it("CPU guard: streamed body crossing the byte cap aborts and degrades", async () => {
    const chunk = new TextEncoder().encode("x".repeat(400_000));
    mockFetch(url => url.includes("arxiv.org/html/")
      ? { stream: [chunk, chunk, chunk, chunk] } // 1.6 MB total, no content-length
      : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("too-large");
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("Short abstract.");
  });

  it("CPU guard: extreme equation count degrades even when bytes are small", async () => {
    const eqs = `<article><section><h2>S</h2><p>${"<math><mi>x</mi></math>".repeat(MAX_EQUATIONS + 1)}</p><p>a</p><p>b</p></section></article>`;
    mockFetch(url => url.includes("arxiv.org/html/") ? { body: eqs } : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("too-large");
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("very large");
  });

  it("converter throw on pathological markup falls back to abstract, never silence", async () => {
    // &#999999999; makes String.fromCodePoint throw inside entity decoding.
    const evil = `<article><section><h2>S</h2><p>bad &#999999999; entity</p><p>a</p><p>b</p></section></article>`;
    mockFetch(url => url.includes("arxiv.org/html/") ? { body: evil } : null);
    const r = await buildReadNow(fakeEnv(), paper, logger);
    expect(r.source).toBe("abstract");
    expect(r.parts.map(p => p.markdown).join("\n")).toContain("Short abstract.");
  });

  it("too-large result is cached so re-taps do not re-download", async () => {
    mockFetch(url => url.includes("arxiv.org/html/")
      ? { body: ARXIV_HTML, headers: { "content-length": String(MAX_FULLTEXT_BYTES + 1) } }
      : null);
    const env = fakeEnv();
    await buildReadNow(env, paper, logger);
    const before = calls.length;
    const r2 = await buildReadNow(env, paper, logger);
    expect(r2.source).toBe("too-large");
    expect(calls.length).toBe(before);
  });
});

describe("object/embed figures (arXiv SVG)", () => {
  const SVG_HTML = `<article><section><h2>Intro</h2>
  <figure class="ltx_figure"><object type="image/svg+xml" data="2612.38170v1/fig1_rcs_method.svg" class="ltx_graphics"><img src="fallback.png"></object>
  <figcaption class="ltx_caption"><span class="ltx_tag">Fig. 1:</span> Classification of methods.</figcaption></figure>
  <figure><embed type="image/png" src="fig2.png"><figcaption>Second.</figcaption></figure>
  <figure><object type="application/pdf" data="supplement.pdf"></object><figcaption>Not a figure.</figcaption></figure>
  <p>Text.</p></section></article>`;

  it("SVG <object> embeds via wsrv.nl PNG conversion plus a tappable caption link, no fallback duplicate", () => {
    const c = convertFullText(SVG_HTML, "https://arxiv.org/html/");
    const md = c.blocks.join("\n\n");
    expect(md).toContain("![Fig. 1: Classification of methods.](https://wsrv.nl/?url=" +
      encodeURIComponent("https://arxiv.org/html/2612.38170v1/fig1_rcs_method.svg") +
      "&output=png&w=1600&bg=white)");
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
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // pre-1.6.7 entry regenerates
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({ parts: ["a", "b"], source: "arxiv-html", v: 2 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v2 math markers regenerate
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({ parts: ["a", "b"], source: "arxiv-html", v: 3 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v3 byte-packed parts regenerate as chapters
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({ parts: ["a", "b"], source: "arxiv-html", v: 4 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v4 untitled parts regenerate
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({
      parts: [{ title: "Front matter", markdown: "a" }, { title: "1 Intro", markdown: "b" }],
      source: "arxiv-html", v: 5 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v5 SVG-as-link parts regenerate
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({
      parts: [{ title: "Front matter", markdown: "a" }, { title: "1 Intro", markdown: "b" }],
      source: "arxiv-html", v: 6 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v6 show-more wrapper regenerates
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({
      parts: [{ title: "Front matter", markdown: "a" }, { title: "1 Intro", markdown: "b" }],
      source: "arxiv-html", v: 7 }));
    expect(await peekCachedReadNow(env, "arxiv:1")).toBeNull(); // v7 pager pages regenerate
    await env.PAPER_KV.put("fulltext:arxiv:1", JSON.stringify({
      parts: [{ title: "Front matter", markdown: "a" }, { title: "T (continued)", markdown: "b" }],
      source: "arxiv-html", v: 8 }));
    expect((await peekCachedReadNow(env, "arxiv:1"))?.parts).toHaveLength(2);
  });
});


describe("tables in rich reading", () => {
  it("arXiv ltx_table figure: caption stays, table body renders with math cells", () => {
    const html = `<article><section><h2>Data</h2>
    <figure class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag">TABLE II: </span>Dataset Settings</figcaption>
    <div class="ltx_flex_figure"><div class="ltx_flex_cell">
    <table class="ltx_tabular"><thead><tr><th>Dataset</th><th><math alttext="f"><mi>f</mi></math> (GHz)</th><th>Samples</th></tr></thead>
    <tbody><tr><td>Basic</td><td>1.0</td><td><math alttext="4\\times 910"><mi>4</mi></math></td></tr></tbody></table>
    </div></div></figure>
    <p>After.</p></section></article>`;
    const md = convertFullText(html, "https://arxiv.org/html/").blocks.join("\n\n");
    expect(md).toContain("*TABLE II: Dataset Settings*");
    expect(md).toContain("| Dataset | $f$ (GHz) | Samples |");
    expect(md).toContain("| Basic | 1\\.0 | $4\\times 910$ |");
    expect(md.indexOf("TABLE II")).toBeLessThan(md.indexOf("| Dataset |"));
  });

  it("colspan/rowspan expand without shifting columns", () => {
    const html = `<article><section><h2>S</h2><table>
    <tr><th rowspan="2">Method</th><th colspan="2">Score</th></tr>
    <tr><th>A</th><th>B</th></tr>
    <tr><td>X</td><td>1</td><td>2</td></tr>
    <tr><td colspan="3">note</td></tr></table></section></article>`;
    const md = convertFullText(html, "https://arxiv.org/html/").blocks.join("\n\n");
    expect(md).toContain("| Method | Score / A | Score / B |"); // multi-row header merged per column
    expect(md).toContain("| X | 1 | 2 |");
    expect(md).toContain("| note |   |   |");
  });

  it("very wide tables degrade to key-value rows, nothing dropped", () => {
    const head = Array.from({ length: 14 }, (_, i) => `<th>C${i}</th>`).join("");
    const row = Array.from({ length: 14 }, (_, i) => `<td>v${i}</td>`).join("");
    const html = `<article><section><h2>S</h2>
    <figure class="ltx_table"><figcaption>TABLE I: Wide</figcaption>
    <table><tr>${head}</tr><tr>${row}</tr></table></figure></section></article>`;
    const md = convertFullText(html, "https://arxiv.org/html/").blocks.join("\n\n");
    expect(md).toContain("*TABLE I: Wide*");
    expect(md).toContain("- **C0:** v0");
    expect(md).toContain("- **C13:** v13");
    expect(md).not.toContain("| C0 |");
  });
});

describe("continuous long parts (v1.7.1)", () => {
  it("front matter and chapters flow into few long parts, references included", async () => {
    const html = `<article>
    <div class="ltx_abstract"><h6>Abstract</h6><p>We study things here.</p></div>
    <section><h2>1 Intro</h2><p>Intro body.</p><h3>1.1 Background</h3><p>Sub body.</p></section>
    <section><h2>2 Methods</h2><p>Methods body.</p></section>
    <section><h2>Appendix A</h2><p>Appendix body.</p></section>
    <section class="ltx_bibliography"><h2>References</h2><ul><li class="ltx_bibitem">[1] Someone, 2020.</li></ul></section>
    </article>`;
    const { buildReadParts } = await import("../src/services/fulltext");
    const parts = buildReadParts(
      { title: "T", url: "https://arxiv.org/abs/1", authors: ["Jane Lee"], arxivId: "1" },
      convertFullText(html, "https://arxiv.org/html/"),
      "note");
    // A short paper is ONE long-flow message, not a message per chapter.
    expect(parts).toHaveLength(1);
    const md = parts[0].markdown;
    expect(md).toContain("# 📰 [T]");
    expect(md).toContain("## Abstract");
    expect(md).toContain("We study things here.");
    expect(md).toContain("## Contents");
    expect(md).toContain("## 1 Intro");
    expect(md).toContain("Intro body.");
    expect(md).toContain("### 1\\.1 Background");
    expect(md).toContain("## 2 Methods");
    expect(md).toContain("## Appendix A");
    expect(md).toContain("## References");
    expect(md).toContain("Someone, 2020.");
    expect(parts[0].title).toBe("Front matter");
    expect(md).not.toContain("<details>"); // no show-more layer of our own
  });

  it("Table IV shape: 9 columns, two-row header merges, real pipe table", () => {
    const html = `<article><section><h2>Results</h2>
    <figure class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag">TABLE IV: </span>Prediction Accuracy</figcaption>
    <table class="ltx_tabular"><thead>
    <tr><th rowspan="2">Sampling</th><th rowspan="2">Method</th><th rowspan="2">Metric</th><th colspan="6">Training samples</th></tr>
    <tr><th>120</th><th>150</th><th>180</th><th>240</th><th>360</th><th>720</th></tr></thead>
    <tbody>
    <tr><td rowspan="2">Regular</td><td>GI-KANO[24]</td><td>ErrorJ (%)</td><td>34.875</td><td>24.874</td><td>16.855</td><td>6.243</td><td>2.355</td><td>1.090</td></tr>
    <tr><td>GeoCLNO (Ours)</td><td>ErrorJ (%)</td><td>4.644</td><td>2.548</td><td>1.953</td><td>1.402</td><td>1.136</td><td>0.704</td></tr>
    </tbody></table></figure></section></article>`;
    const md = convertFullText(html, "https://arxiv.org/html/").blocks.join("\n\n");
    expect(md).toContain("*TABLE IV: Prediction Accuracy*");
    expect(md).toContain("| Sampling | Method | Metric | Training samples / 120 | Training samples / 150 | Training samples / 180 | Training samples / 240 | Training samples / 360 | Training samples / 720 |");
    expect(md).toContain("| Regular | GI-KANO\\[24\\] | ErrorJ (%) | 34\\.875 |");
    expect(md).toContain("|   | GeoCLNO (Ours) | ErrorJ (%) | 4\\.644 |");
    expect(md).not.toContain("**Training samples:**");
  });

  it("a long paper packs near the limit, continued parts headed, never over", async () => {
    const para = "word ".repeat(300);
    const html = `<article><section><h2>1 Big Chapter</h2>${
      Array.from({ length: 60 }, (_, i) => `<p>Para${i} ${para}</p>`).join("")
    }</section><section><h2>2 Small</h2><p>tiny</p></section></article>`;
    const { buildReadParts } = await import("../src/services/fulltext");
    const { utf8Bytes } = await import("../src/services/digest");
    const parts = buildReadParts(
      { title: "T", abstract: "Abs." },
      convertFullText(html, "https://arxiv.org/html/"), "note");
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.length).toBeLessThan(6); // packed, not per-chapter
    for (const p of parts) expect(utf8Bytes(p.markdown)).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    for (const p of parts.slice(0, -1)) expect(utf8Bytes(p.markdown)).toBeGreaterThan(20000);
    expect(parts[0].markdown).toContain("## 1 Big Chapter");
    expect(parts[1].markdown).toContain("T (continued)");
    expect(parts[parts.length - 1].markdown).toContain("## 2 Small");
    expect(parts.map(p => p.title)).toEqual(
      parts.map((_, i) => i === 0 ? "Front matter" : "T (continued)"));
  });

  it("no top-level sections: single chunked flow, nothing lost", async () => {
    const html = `<article><p>Only paragraphs.</p><p>More text.</p><p>Even more.</p></article>`;
    const { buildReadParts } = await import("../src/services/fulltext");
    const parts = buildReadParts(
      { title: "T", abstract: "Abs." },
      convertFullText(html, "https://arxiv.org/html/"), "note");
    expect(parts).toHaveLength(1);
    expect(parts[0].markdown).toContain("Only paragraphs.");
    expect(parts[0].markdown).toContain("Even more.");
  });

  it("math norm \\| inside a table cell does not break the column count", () => {
    const html = `<article><section><h2>S</h2><table>
    <tr><th>Metric</th><th>Value</th></tr>
    <tr><td>Error</td><td><math alttext="\\|e\\|_2"><mi>e</mi></math> and |x|</td></tr>
    </table></section></article>`;
    const md = convertFullText(html, "https://arxiv.org/html/").blocks.join("\n\n");
    expect(md).toContain("| Error | $\\|e\\|_2$ and \\|x\\| |");
    expect(md).not.toContain("\\\\|");
  });
});
