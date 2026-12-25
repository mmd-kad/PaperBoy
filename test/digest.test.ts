// The rich-message digest: escaping, grouping, chunking under Telegram's
// limit, and the plain-text fallback when Telegram rejects the rich format.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildRichDigest, escapeMarkdown, markdownUrl, RICH_DIGEST_LIMIT, DigestPaper } from "../src/services/digest";
import { startScanJob, runScanSteps, loadJob, CRON_BUDGET, jobFeedbackTag } from "../src/services/scan_job";
import { createLogger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

function paper(i: number, overrides: Partial<DigestPaper> = {}): DigestPaper {
  return {
    title: `Wideband Metasurface Antenna ${i}`,
    url: `https://example.org/paper/${i}`,
    abstract: "A metasurface antenna array for terahertz radar applications.",
    authors: ["Jane Lee", "Bob Smith"],
    journal: "IEEE Transactions on Antennas and Propagation",
    source: "Crossref",
    publishedAt: "2026-12-20",
    ...overrides,
  };
}

const input = (papers: DigestPaper[]) => ({
  date: "2026-12-25", checked: 411, matched: 40, notSentBefore: papers.length, papers,
});

describe("buildRichDigest", () => {
  it("builds one message with heading, funnel, venue table and collapsible abstracts", () => {
    const parts = buildRichDigest(input([
      paper(1),
      paper(2, { journal: undefined, source: "arXiv", category: "eess.SP" }),
    ]));
    expect(parts).toHaveLength(1);
    const md = parts[0];
    expect(md).toContain("# 📬 Paperboy digest — 2026-12-25");
    expect(md).toContain("checked 411 → matched 40");
    expect(md).toContain("| Venue | Papers |");
    expect(md).toContain("## IEEE Transactions on Antennas and Propagation (1)");
    expect(md).toContain("### [Wideband Metasurface Antenna 1](https://example.org/paper/1)");
    expect(md).toContain("<details><summary>Abstract</summary>");
    expect(md).toContain("Jane Lee, Bob Smith");
  });

  it("escapes markdown in titles and abstracts so papers cannot break the format", () => {
    const parts = buildRichDigest(input([paper(1, {
      title: "A [B] *C* _D_ `E` | F </details> # G",
      abstract: "# not a heading\n- not a list\n1. not numbered\n</details> <script>",
      url: "https://example.org/a b(1)",
    })]));
    const md = parts[0];
    expect(md).toContain("\\[B\\] \\*C\\* \\_D\\_ \\`E\\` \\| F \\</details\\>");
    // Abstract whitespace is collapsed, so its markers sit mid-line and are inert.
    expect(md).toContain("# not a heading - not a list 1. not numbered");
    // Only the real closing tag survives unescaped.
    expect(md.match(/<\/details>/g)).toHaveLength(1);
    expect(md).toContain("(https://example.org/a%20b%281%29)");
  });

  it("chunks at paper boundaries under the limit", () => {
    const papers = Array.from({ length: 38 }, (_, i) => paper(i, { abstract: "x".repeat(1500) }));
    const parts = buildRichDigest(input(papers));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(RICH_DIGEST_LIMIT);
    expect(parts[1]).toContain("(continued)");
    // Every paper appears exactly once across the parts.
    const all = parts.join("\n");
    for (let i = 0; i < 38; i++) expect(all).toContain(`Antenna ${i}]`);
  });

  it("notes a missing abstract instead of an empty details block", () => {
    const md = buildRichDigest(input([paper(1, { abstract: "" })]))[0];
    expect(md).toContain("No abstract available");
    expect(md).not.toContain("<details>");
  });
});

describe("escapeMarkdown / markdownUrl", () => {
  it("escapes backslashes first", () => {
    expect(escapeMarkdown("a\\b [c]")).toBe("a\\\\b \\[c\\]");
  });
  it("encodes spaces and parentheses in link destinations", () => {
    expect(markdownUrl("https://x.org/a b(c)")).toBe("https://x.org/a%20b%28c%29");
  });
});

// ── End to end through a scan job ────────────────────────────────────────────

const logger = createLogger({ LOG_LEVEL: "error" });
const noSleep = async () => {};
let tg: { method: string; body: any }[];
let richOk = true;
beforeEach(() => {
  tg = [];
  richOk = true;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) throw new Error(`unexpected network call: ${u}`);
    const method = u.split("/").pop()!;
    const body = init?.body instanceof FormData
      ? { caption: String(init.body.get("caption") || ""), disable_notification: init.body.get("disable_notification") }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method, body });
    const ok = method !== "sendRichMessage" || richOk;
    return new Response(JSON.stringify(ok
      ? { ok: true, result: { message_id: tg.length } }
      : { ok: false, description: "Bad Request: rich message not supported" }),
      { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function owner() {
  const env = fakeEnv();
  await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "chat" }));
  return env;
}

function sources(cr: number) {
  let n = 0;
  const make = (source: string, count: number) => async () => ({
    source,
    papers: Array.from({ length: count }, () => ({
      id: `${source.toLowerCase()}-${n}`,
      title: `Wideband Metasurface Antenna Design for THz Radar ${n++}`,
      abstract: "A metasurface antenna array for terahertz radar applications.",
      authors: ["A. Author"],
      publishedAt: new Date(Date.now() - 3600e3).toISOString(),
      source,
      url: `https://example.org/${n}`,
    })),
    errors: [],
    exhausted: source === "arXiv" ? count < 100 : undefined,
  });
  return { Crossref: make("Crossref", cr), arXiv: make("arXiv", 0), "Semantic Scholar": make("Semantic Scholar", 0) } as any;
}

async function drain(env: any, fetchers: any) {
  for (let i = 0; i < 40; i++) {
    const job = await loadJob(env);
    if (!job || job.phase === "done") return;
    await runScanSteps(env, logger, CRON_BUDGET, { fetchers, sleep: noSleep });
  }
  throw new Error("job did not finish");
}

describe("digest in a scan job", () => {
  it("sends silent photo + sounding rich digest; buttons carry the job's fixed tag and resolve from the saved map", async () => {
    const env = await owner();
    const r = await startScanJob(env, "manual", { reportChatId: 42 });
    expect(r.status).toBe("started");
    const job = (r as any).job;
    expect(job.feedbackTag).toMatch(/^\d{8}$/);
    expect(jobFeedbackTag(job)).toBe(job.feedbackTag);
    expect(jobFeedbackTag({ ...job, feedbackTag: undefined })).toMatch(/^\d{8}$/);

    await drain(env, sources(3));
    const photo = tg.find(c => c.method === "sendPhoto")!;
    expect(String(photo.body.disable_notification)).toBe("true");
    const digest = tg.filter(c => c.method === "sendRichMessage");
    expect(digest).toHaveLength(1);
    expect(digest[0].body.disable_notification).toBeFalsy();
    expect(digest[0].body.rich_message.markdown).toContain("Paperboy digest");
    // No duplicate plain-text report.
    expect(tg.some(c => c.method === "sendMessage" && /Scan finished/.test(String(c.body.text)))).toBe(false);
    // Button tags match the saved map key.
    const papers = tg.filter(c => c.method === "sendMessage" && String(c.body.text).includes("Wideband"));
    expect(papers.length).toBeGreaterThan(0);
    const tag = papers[0].body.reply_markup.inline_keyboard[0][0].callback_data.split("|")[2];
    expect(tag).toBe(job.feedbackTag);
    const { getFeedbackRecord } = await import("../src/services/history");
    const code = papers[0].body.reply_markup.inline_keyboard[0][0].callback_data.split("|")[3];
    expect(await getFeedbackRecord(env, tag, code)).not.toBeNull();
  });

  it("falls back to the plain text report when Telegram rejects the rich message", async () => {
    richOk = false;
    const env = await owner();
    await startScanJob(env, "manual", { reportChatId: 42 });
    await drain(env, sources(2));
    expect(tg.some(c => c.method === "sendRichMessage")).toBe(true);
    const fallback = tg.find(c => c.method === "sendMessage" && /Scan finished/.test(String(c.body.text)));
    expect(fallback).toBeDefined();
    expect(fallback!.body.disable_notification).toBeFalsy();
  });
});
