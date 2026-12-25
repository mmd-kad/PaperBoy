// Reader-visible text bugs: raw markup in Crossref titles/venues, undecoded
// arXiv XML entities, and "undefined Lee" author names.
import { describe, it, expect } from "vitest";
import { parseCrossrefWork } from "../src/services/crossref";
import { parseArxivEntry } from "../src/services/arxiv";
import { cleanMarkupText, cleanAbstract, cleanInvisibleChars, decodeHtmlEntities } from "../src/utils/helpers";

function crossrefWork(overrides: any = {}): any {
  return {
    DOI: "10.1109/TAP.2026.1234567",
    title: ["A Wideband Antenna"],
    abstract: null,
    published: { "date-parts": [[2026, 12, 20]] },
    "published-print": null,
    "published-online": null,
    author: [{ given: "Jane", family: "Lee" }],
    URL: "https://doi.org/10.1109/TAP.2026.1234567",
    "container-title": ["IEEE Transactions on Antennas and Propagation"],
    type: "journal-article",
    ...overrides,
  };
}

describe("Crossref text cleaning", () => {
  it("strips markup and decodes entities in titles", () => {
    const paper = parseCrossrefWork(crossrefWork({
      title: ["A &amp; B: &lt;i&gt;In Situ&lt;/i&gt; <mml:math><mml:mi>x</mml:mi></mml:math> &quot;Radar&quot; &#39;26"],
    }))!;
    expect(paper.title).toBe("A & B: In Situ x \"Radar\" '26");
    expect(paper.title).not.toContain("&amp;");
    expect(paper.title).not.toContain("<");
  });

  it("keeps a real less-than that is not a tag", () => {
    const paper = parseCrossrefWork(crossrefWork({ title: ["Loss &lt; 0.5 dB and gain &gt; 10 dBi"] }))!;
    expect(paper.title).toBe("Loss < 0.5 dB and gain > 10 dBi");
  });

  it("cleans venue names too", () => {
    const paper = parseCrossrefWork(crossrefWork({
      "container-title": ["IEEE &amp; Friends <i>Journal</i>"],
    }))!;
    expect(paper.journal).toBe("IEEE & Friends Journal");
    const conf = parseCrossrefWork(crossrefWork({
      event: { name: "Proc. &lt;i&gt;RadarConf&lt;/i&gt; &amp; Expo" },
    }))!;
    expect(conf.journal).toBe("Proc. RadarConf & Expo");
  });

  it("drops a work whose title is only markup", () => {
    expect(parseCrossrefWork(crossrefWork({ title: ["<i></i>"] }))).toBeNull();
    expect(parseCrossrefWork(crossrefWork({ title: [] }))).toBeNull();
  });

  it("never produces 'undefined Lee'", () => {
    const paper = parseCrossrefWork(crossrefWork({
      author: [
        { family: "Lee" },
        { given: "Jane" },
        { name: "The Radar Consortium" },
        {},
        { given: "", family: "" },
      ],
    }))!;
    expect(paper.authors).toEqual(["Lee", "Jane", "The Radar Consortium"]);
  });
});

describe("arXiv entity decoding", () => {
  const entry = `
    <id>http://arxiv.org/abs/2612.01234v1</id>
    <published>2026-12-20T00:00:00Z</published>
    <title>Tom &amp; Jerry &lt;3 Antennas &quot;Revisited&quot;</title>
    <summary>We study A &amp; B with loss &lt; 1 dB &#8212; results &#x2019;26.</summary>
    <author><name>Jane O&apos;Lee</name></author>
    <author><name>  Bob   Smith </name></author>
    <arxiv:comment>Accepted to Radar &amp; Antennas Conf.</arxiv:comment>
    <arxiv:primary_category term="eess.SP"/>
    <link href="https://arxiv.org/abs/2612.01234v1" rel="alternate" type="text/html"/>
  `;

  it("decodes title, abstract, authors and venue", () => {
    const paper = parseArxivEntry(entry)!;
    expect(paper.title).toBe("Tom & Jerry <3 Antennas \"Revisited\"");
    expect(paper.abstract).toContain("A & B");
    expect(paper.abstract).toContain("loss < 1 dB — results ’26");
    expect(paper.authors[0]).toBe("Jane O'Lee");
    expect(paper.authors[1]).toBe("Bob Smith");
    expect(paper.journal).toContain("Radar & Antennas Conf");
  });

  it("keeps CDATA literal", () => {
    const paper = parseArxivEntry(entry.replace(
      "<title>Tom &amp; Jerry &lt;3 Antennas &quot;Revisited&quot;</title>",
      "<title><![CDATA[A & B <C>]]></title>"
    ))!;
    expect(paper.title).toBe("A & B <C>");
  });
});

describe("decodeHtmlEntities / cleanMarkupText", () => {
  it("handles numeric, hex and named entities", () => {
    expect(decodeHtmlEntities("&amp;&lt;&gt;&quot;&#39;&#x27;&nbsp;x")).toBe("&<>\"'' x");
  });
  it("does not double-decode a literal &lt;", () => {
    expect(decodeHtmlEntities("&amp;lt;")).toBe("&lt;");
  });
  it("collapses whitespace and tolerates null", () => {
    expect(cleanMarkupText("  a\n <b>b</b>  c ")).toBe("a b c");
    expect(cleanMarkupText(null)).toBe("");
    expect(cleanMarkupText(undefined)).toBe("");
  });
});

describe("soft hyphens and invisible chars (LaTeXML)", () => {
  const SHY = "\u00ad";
  it("compound parts keep a real hyphen, split words rejoin", () => {
    expect(cleanInvisibleChars(`three${SHY}dimensional`)).toBe("three-dimensional");
    expect(cleanInvisibleChars(`complex${SHY}linear`)).toBe("complex-linear");
    expect(cleanInvisibleChars(`More${SHY}over`)).toBe("Moreover");
    expect(cleanInvisibleChars(`geometry${SHY}conditioned`)).toBe("geometry-conditioned");
    expect(cleanInvisibleChars(`excitation${SHY}driven`)).toBe("excitationdriven");
  });
  it("digit boundaries hyphenate; stray soft hyphens vanish", () => {
    expect(cleanInvisibleChars(`3${SHY}D targets`)).toBe("3-D targets");
    expect(cleanInvisibleChars(`${SHY}word${SHY}`)).toBe("word");
  });
  it("zero-width chars drop, unicode hyphens normalize", () => {
    expect(cleanInvisibleChars("a\u200bb\u2060c\ufeffd")).toBe("abcd");
    expect(cleanInvisibleChars("well\u2011known \u2010test")).toBe("well-known -test");
  });
  it("applies through entity decoding and abstract cleaning", () => {
    expect(decodeHtmlEntities(`three&shy;dimensional, More${SHY}over`))
      .toBe("three-dimensional, Moreover");
    expect(decodeHtmlEntities(`three&#173;dimensional`)).toBe("three-dimensional");
    expect(cleanAbstract(`three${SHY}dimensional More${SHY}over`))
      .toBe("three-dimensional Moreover");
    expect(cleanMarkupText(`Complex${SHY}Linear`)).toBe("Complex-Linear");
  });
});
