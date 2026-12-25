// Per-paper actions (v1.6.1): the ➕ menu under a delivered paper —
// ⭐ bookmark (/saved) and 📰 read now (one paper as a rich message) —
// plus the final report being the histogram + caption again, no digest.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildRichPaper, escapeMarkdown, markdownUrl, RICH_MESSAGE_LIMIT, RichPaper, utf8Bytes, validateRichMarkdown, simplifyRichMarkdown, richToClassicChunks } from "../src/services/digest";
import { startScanJob, runScanSteps, loadJob, CRON_BUDGET, jobFeedbackTag } from "../src/services/scan_job";
import { paperKeyboard, formatSavedList, handleTelegramUpdate, telegramMessageLink } from "../src/handlers/telegram";
import {
  saveFeedbackMap, getFeedbackRecord, feedbackRecordForPaper,
  getBookmarks, toggleBookmark, clearBookmarks, dayTag, shortCode,
} from "../src/services/history";
import { createLogger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

const logger = createLogger({ LOG_LEVEL: "error" });
const noSleep = async () => {};
const noScan = async () => { throw new Error("scan should not run"); };

function richPaper(overrides: Partial<RichPaper> = {}): RichPaper {
  return {
    title: "Wideband Metasurface Antenna",
    url: "https://example.org/paper/1",
    abstract: "A metasurface antenna array for terahertz radar applications.",
    authors: ["Jane Lee", "Bob Smith"],
    venue: "IEEE Transactions on Antennas and Propagation",
    source: "Crossref",
    publishedAt: "2026-12-20",
    doi: "10.1109/TAP.2026.1",
    ...overrides,
  };
}

describe("buildRichPaper (📰 read now)", () => {
  it("builds one message: linked title, authors, venue, date, full abstract, links", () => {
    const parts = buildRichPaper(richPaper({ abstract: "x".repeat(5000) }));
    expect(parts).toHaveLength(1);
    const md = parts[0];
    expect(md).toContain("# 📰 [Wideband Metasurface Antenna](https://example.org/paper/1)");
    expect(md).toContain("Jane Lee, Bob Smith");
    expect(md).toContain("🏛 IEEE Transactions on Antennas and Propagation · 2026-12-20");
    expect(md).toContain("## Abstract");
    expect(md).toContain("x".repeat(5000)); // full, not the digest-era 1200 cap
    expect(md).toContain("[DOI: 10.1109/TAP.2026.1](https://doi.org/10.1109/TAP.2026.1)");
  });

  it("escapes markdown so a paper cannot break the format", () => {
    const md = buildRichPaper(richPaper({
      title: "A [B] *C* _D_ `E` | F </details> # G",
      abstract: "# not a heading\n- not a list",
      url: "https://example.org/a b(1)",
    }))[0];
    expect(md).toContain("\\[B\\] \\*C\\* \\_D\\_ \\`E\\` \\| F \\</details\\>");
    expect(md).toContain("(https://example.org/a%20b%281%29)");
  });

  it("chunks a pathological abstract under the limit without truncating", () => {
    const abstract = Array.from({ length: 9000 }, (_, i) => `word${i}`).join(" ");
    const parts = buildRichPaper(richPaper({ abstract }));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    expect(parts.join(" ")).toContain("word8999");
    expect(parts[1]).toContain("(continued)");
  });

  it("packs by UTF-8 bytes, close to the limit, so more papers fit one message", () => {
    const parts = buildRichPaper(richPaper({ abstract: "📡".repeat(9000) }));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(utf8Bytes(part)).toBeLessThanOrEqual(RICH_MESSAGE_LIMIT);
    expect(RICH_MESSAGE_LIMIT).toBe(31000);
  });

  it("old records without an abstract degrade to title + link", () => {
    const md = buildRichPaper({ title: "Old Paper", url: "https://example.org/old" })[0];
    expect(md).toContain("[Old Paper](https://example.org/old)");
    expect(md).toContain("No abstract available");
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

describe("rich-send robustness (v1.6.8)", () => {
  it("validate: SVG images become links, raster stays embedded, bad URLs demote", () => {
    const md = validateRichMarkdown(
      "![Fig 1](https://arxiv.org/html/x/fig1.svg)\n\n![Fig 2](https://arxiv.org/html/x/fig2.png)\n\n![Fig 3](javascript:evil)");
    expect(md).toContain("[🖼 Fig 1](https://arxiv.org/html/x/fig1.svg)");
    expect(md).not.toContain("![Fig 1]");
    expect(md).toContain("![Fig 2](https://arxiv.org/html/x/fig2.png)");
    expect(md).not.toContain("javascript:");
    // wsrv.nl-converted SVG (PNG output) stays embedded, query string intact.
    const wsrv = "https://wsrv.nl/?url=" +
      encodeURIComponent("https://arxiv.org/html/x/fig1.svg") + "&output=png&w=1600&bg=white";
    expect(validateRichMarkdown(`![Fig 1](${wsrv})`)).toBe(`![Fig 1](${wsrv})`);
  });

  it("validate: table rows padded/truncated to header width, details balanced", () => {
    const md = validateRichMarkdown(
      "| A | B | C |\n|---|---|---|\n| 1 | 2 |\n| 1 | 2 | 3 | 4 |\n\n<details><summary>x</summary>body");
    expect(md).toContain("| A | B | C |");
    expect(md).toContain("| 1 | 2 |   |");
    expect(md).toContain("| 1 | 2 | 3 |");
    expect(md.trimEnd().endsWith("</details>")).toBe(true);
  });

  it("simplify: wsrv proxy image drops out, original open-figure link stays", () => {
    const wsrv = "https://wsrv.nl/?url=" +
      encodeURIComponent("https://arxiv.org/html/x/fig1.svg") + "&output=png&w=1600&bg=white";
    const md = simplifyRichMarkdown(
      `![Fig. 1](${wsrv})\n\n*Fig. 1: Methods — [open figure](https://arxiv.org/html/x/fig1.svg)*`);
    expect(md).not.toContain("wsrv.nl");
    expect(md).not.toContain("![");
    expect(md).toContain("[open figure](https://arxiv.org/html/x/fig1.svg)");
  });

  it("simplify: tables to cell lines, images to links, display math inline", () => {
    const md = simplifyRichMarkdown(
      "## Ch\n\n| A | B |\n|---|---|\n| 1 | $\\|x\\|$ |\n\n![F](https://x.org/f.png)\n\n$$y = 2$$");
    expect(md).not.toContain("| A |");
    expect(md).toContain("A · B");
    expect(md).toContain("1 · $|x|$");
    expect(md).toContain("[🖼 F](https://x.org/f.png)");
    expect(md).toContain("$y = 2$");
    expect(md).not.toContain("$$");
  });

  it("classic chunks: headings bold, links real, HTML escaped, size capped", () => {
    const chunks = richToClassicChunks(
      `## 1 Intro\n\nSee [paper](https://x.org/a) & <tags>. ${"word ".repeat(2000)}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(3500);
    expect(chunks[0]).toContain("<b>1 Intro</b>");
    expect(chunks.join("\n")).toContain('<a href="https://x.org/a">paper</a>');
    expect(chunks.join("\n")).toContain("&#38;");
    expect(chunks.join("\n")).toContain("&#60;tags&#62;");
  });
});

describe("paperKeyboard layouts", () => {
  const texts = (kb: any) => kb.inline_keyboard.map((row: any[]) => row.map(b => b.text));
  const datas = (kb: any) => kb.inline_keyboard.flat().map((b: any) => b.callback_data);

  it("collapsed: 👍 👎 ➕", () => {
    const kb = paperKeyboard("20261225", "abc123");
    expect(texts(kb)).toEqual([["👍", "👎", "➕"]]);
    expect(datas(kb)).toEqual(["f|1|20261225|abc123", "f|0|20261225|abc123", "f|+|20261225|abc123"]);
  });

  it("expanded: 👍 👎 ➖ / ☆ Bookmark, 📰 Read now; ⭐ when saved", () => {
    const kb = paperKeyboard("20261225", "abc123", { expanded: true });
    expect(texts(kb)).toEqual([["👍", "👎", "➖"], ["☆ Bookmark", "📰 Read now"]]);
    expect(datas(kb)).toContain("f|1e|20261225|abc123"); // vote keeps the menu open
    expect(datas(kb)).toContain("f|s|20261225|abc123");
    expect(datas(kb)).toContain("f|r|20261225|abc123");
    const saved = paperKeyboard("20261225", "abc123", { expanded: true, saved: true });
    expect(texts(saved)[1][0]).toBe("⭐ Saved");
  });

  it("after voting the vote is logged but ➕ (and its menu) still works", () => {
    const kb = paperKeyboard("20261225", "abc123", { voted: "up" });
    expect(texts(kb)).toEqual([["👍 logged", "➕"]]);
    expect(datas(kb)).toContain("f|+u|20261225|abc123");
    const open = paperKeyboard("20261225", "abc123", { expanded: true, voted: "down", saved: true });
    expect(texts(open)).toEqual([["👎 logged", "➖"], ["⭐ Saved", "📰 Read now"]]);
    expect(datas(open)).toContain("f|sd|20261225|abc123");
  });

  it("callback_data stays under Telegram's 64-byte cap", () => {
    for (const kb of [paperKeyboard("20261225", "abc123", { expanded: true, voted: "up", saved: true })]) {
      for (const d of datas(kb)) expect(new TextEncoder().encode(d).length).toBeLessThanOrEqual(64);
    }
  });
});

describe("bookmarks storage", () => {
  const record = (id: string) => feedbackRecordForPaper({
    id, title: `Paper ${id}`, url: `https://example.org/${id}`,
    journal: "IEEE TAP", authors: ["Jane Lee"], publishedAt: "2026-12-20",
    abstract: "abs", source: "Crossref", score: 6, decision: "accept", matchedGroups: [],
  });

  it("toggle adds, dedupes by paper id, and removes", async () => {
    const env = fakeEnv();
    expect(await toggleBookmark(env, record("a"))).toMatchObject({ saved: true, count: 1 });
    expect(await toggleBookmark(env, record("b"))).toMatchObject({ saved: true, count: 2 });
    expect((await getBookmarks(env)).map(b => b.id)).toEqual(["b", "a"]); // newest first
    expect(await toggleBookmark(env, record("a"))).toMatchObject({ saved: false, count: 1 });
    expect((await getBookmarks(env)).map(b => b.id)).toEqual(["b"]);
  });

  it("refuses past the cap instead of dropping the oldest", async () => {
    const env = fakeEnv();
    const many = Array.from({ length: 200 }, (_, i) => ({
      id: `p${i}`, title: `Paper ${i}`, savedAt: "2026-12-25T00:00:00.000Z",
    }));
    await env.PAPER_KV.put("bookmarks:list", JSON.stringify(many));
    expect(await toggleBookmark(env, record("new"))).toMatchObject({ saved: false, full: true, count: 200 });
    expect(await clearBookmarks(env)).toBe(200);
    expect(await getBookmarks(env)).toEqual([]);
  });

  it("/saved formatting: links, venue, dates, cap note, empty state", () => {
    expect(formatSavedList([])).toContain("Nothing saved yet");
    const list = formatSavedList(Array.from({ length: 35 }, (_, i) => ({
      id: `p${i}`, title: `Paper <${i}>`, url: `https://example.org/${i}`,
      venue: "IEEE TAP", publishedAt: "2026-12-20", savedAt: "2026-12-25T00:00:00.000Z",
    })));
    expect(list).toContain("Saved papers (35)");
    expect(list).toContain('<a href="https://example.org/0">Paper &#60;0&#62;</a>');
    expect(list).toContain("IEEE TAP · 2026-12-20 · saved 2026-12-25");
    expect(list).toContain("…and 5 more");
  });
});

// ── End to end: callbacks through the webhook handler ───────────────────────

let tg: { method: string; body: any }[];
let richOk = true;
let richFailures = 0; // reject this many sendRichMessage calls, then accept
let richEditFailures = 0; // reject this many rich editMessageText calls
beforeEach(() => {
  tg = [];
  richOk = true;
  richFailures = 0;
  richEditFailures = 0;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) throw new Error(`unexpected network call: ${u}`);
    const method = u.split("/").pop()!;
    const doc: any = init?.body instanceof FormData ? init.body.get("document") : null;
    const body = init?.body instanceof FormData
      ? { caption: String(init.body.get("caption") || ""), disable_notification: init.body.get("disable_notification"),
          document_name: doc?.name, document_type: doc?.type }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method, body });
    let ok = method !== "sendRichMessage" || richOk;
    if (method === "sendRichMessage" && richFailures > 0) { richFailures--; ok = false; }
    if (method === "editMessageText" && body.rich_message && richEditFailures > 0) { richEditFailures--; ok = false; }
    return new Response(JSON.stringify(ok
      ? { ok: true, result: method === "getMe"
          ? { id: 1, username: "paperboy_bot" }
          : { message_id: tg.length } }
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

const cb = (data: string, opts: { from?: number; chatId?: number; chatType?: string } = {}) => ({
  update_id: 2,
  callback_query: {
    id: "q", data,
    from: { id: opts.from ?? 42, username: "u" },
    message: { message_id: 9, chat: { id: opts.chatId ?? 42, type: opts.chatType ?? "private" } },
  },
});

async function seedRecord(env: any, overrides: any = {}) {
  const paper = {
    id: "doi:10.1/x", title: "Wideband Metasurface Antenna", url: "https://example.org/x",
    abstract: "The full abstract text.", authors: ["Jane Lee"], journal: "IEEE TAP",
    source: "Crossref", publishedAt: "2026-12-20", doi: "10.1/x",
    score: 6, decision: "accept", matchedGroups: ["antennas"], ...overrides,
  };
  const tag = dayTag();
  await saveFeedbackMap(env, tag, [feedbackRecordForPaper(paper)]);
  return { tag, code: shortCode(paper.id), paper };
}

describe("telegramMessageLink", () => {
  it("channel/supergroup links only; private chats have no message links", () => {
    expect(telegramMessageLink(-1001234567, 89)).toBe("https://t.me/c/1234567/89");
    // t.me/<bot>/<id> reads as a mini-app link ("Bot application not found").
    expect(telegramMessageLink(42, 89)).toBeUndefined();
    expect(telegramMessageLink(-1001234567, undefined)).toBeUndefined();
    expect(telegramMessageLink(undefined, 89)).toBeUndefined();
  });
});

describe("➕ menu callbacks", () => {
  it("➕ expands, ☆ saves, ⭐ unsaves, ➖ collapses", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);

    await handleTelegramUpdate(env, cb(`f|+|${tag}|${code}`), logger, noScan);
    let edit = tg.find(c => c.method === "editMessageReplyMarkup")!;
    expect(edit.body.reply_markup.inline_keyboard[1].map((b: any) => b.text))
      .toEqual(["☆ Bookmark", "📰 Read now"]);

    tg = [];
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan);
    expect((await getBookmarks(env, 42)).map(b => b.id)).toEqual(["doi:10.1/x"]);
    edit = tg.find(c => c.method === "editMessageReplyMarkup")!;
    expect(edit.body.reply_markup.inline_keyboard[1][0].text).toBe("⭐ Saved");
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("Saved");

    tg = [];
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan);
    expect(await getBookmarks(env, 42)).toEqual([]);
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("Removed");

    tg = [];
    await handleTelegramUpdate(env, cb(`f|-|${tag}|${code}`), logger, noScan);
    edit = tg.find(c => c.method === "editMessageReplyMarkup")!;
    expect(edit.body.reply_markup.inline_keyboard).toHaveLength(1);
  });

  it("📰 sends the rich paper straight away, no choice message", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`), logger, noScan);
    const rich = tg.filter(c => c.method === "sendRichMessage");
    expect(rich).toHaveLength(1);
    expect(rich[0].body.chat_id).toBe(42);
    expect(rich[0].body.rich_message.markdown).toContain("The full abstract text.");
    expect(rich[0].body.rich_message.markdown).toContain("IEEE TAP");
    expect(tg.some(c => c.method === "sendDocument")).toBe(false);
    expect(tg.some(c => String(c.body.text || "").includes("How do you want"))).toBe(false);
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("Fetching");
  });

  it("📰 from a channel post: rich paper goes to the owner's private chat, with a toast", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`, { chatId: -100123, chatType: "channel" }), logger, noScan);
    const rich = tg.find(c => c.method === "sendRichMessage")!;
    expect(rich.body.chat_id).toBe(42);
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("bot chat");
  });


  it("📰 falls back to the classic message when Telegram rejects rich", async () => {
    richOk = false;
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`), logger, noScan);
    const fallback = tg.find(c => c.method === "sendMessage");
    expect(fallback).toBeDefined();
    expect(String(fallback!.body.text)).toContain("Wideband Metasurface Antenna");
    expect(String(fallback!.body.text)).toContain("The full abstract text.");
  });

  async function seedCachedParts(env: any) {
    await env.PAPER_KV.put("fulltext:doi:10.1/x", JSON.stringify({
      v: 7, source: "arxiv-html",
      parts: [
        { title: "Front matter", markdown: "# 📰 [Wideband Metasurface Antenna](https://example.org/x)\n\n## Abstract\n\nThe full abstract text." },
        { title: "1 Intro", markdown: "## 1 Intro\n\n![Fig 1](https://arxiv.org/html/x/fig1.svg)\n\n| A | B |\n|---|---|\n| 1 | 2 |" },
        { title: "References", markdown: "## References\n\n- Someone, 2020." },
      ],
    }));
  }

  it("📰 pager: one message, page buttons, next/contents/chapter/back edit it", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await seedCachedParts(env);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`), logger, noScan);
    const rich = tg.filter(c => c.method === "sendRichMessage");
    expect(rich).toHaveLength(1); // ONE message, not one per chapter
    expect(rich[0].body.rich_message.markdown).toContain("The full abstract text.");
    expect(rich[0].body.rich_message.markdown).toContain("Part 1 of 3 — Front matter");
    expect(rich[0].body.rich_message.markdown).not.toContain("<details>");
    const kb = rich[0].body.reply_markup.inline_keyboard;
    expect(kb[0].map((b: any) => b.text)).toEqual(["1/3", "Next ▶"]); // no Prev on first page
    expect(kb[0][1].callback_data).toBe(`pg|${tag}|${code}|1`);
    expect(kb[1][0].text).toBe("📑 Contents");
    expect(tg.some(c => String(c.body.text || "").includes("split into"))).toBe(false); // no index message

    // Next -> page 2 edited into the SAME message; SVG demoted, table kept.
    tg = [];
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|1`), logger, noScan);
    let edit = tg.find(c => c.method === "editMessageText")!;
    expect(edit.body.message_id).toBe(9);
    expect(edit.body.rich_message.markdown).toContain("## 1 Intro");
    expect(edit.body.rich_message.markdown).toContain("[🖼 Fig 1](https://arxiv.org/html/x/fig1.svg)");
    expect(edit.body.rich_message.markdown).toContain("| A | B |");
    expect(edit.body.rich_message.markdown).toContain("Part 2 of 3 — 1 Intro");
    expect(edit.body.reply_markup.inline_keyboard[0].map((b: any) => b.text))
      .toEqual(["◀ Prev", "2/3", "Next ▶"]);

    // Contents -> chapter list with one button per part + back.
    tg = [];
    await handleTelegramUpdate(env, cb(`pgc|${tag}|${code}|1`), logger, noScan);
    edit = tg.find(c => c.method === "editMessageText")!;
    expect(edit.body.rich_message.markdown).toContain("3 parts");
    expect(edit.body.rich_message.markdown).toContain("2. 1 Intro");
    const rows = edit.body.reply_markup.inline_keyboard;
    expect(rows).toHaveLength(4);
    expect(rows[2][0].callback_data).toBe(`pg|${tag}|${code}|2`);
    expect(rows[3][0].text).toBe("⬅ Back to reading");
    expect(rows[3][0].callback_data).toBe(`pgb|${tag}|${code}|1`);

    // Chapter button -> References; no Next on last page. Back -> page 2.
    tg = [];
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|2`), logger, noScan);
    edit = tg.find(c => c.method === "editMessageText")!;
    expect(edit.body.rich_message.markdown).toContain("## References");
    expect(edit.body.reply_markup.inline_keyboard[0].map((b: any) => b.text)).toEqual(["◀ Prev", "3/3"]);
    tg = [];
    await handleTelegramUpdate(env, cb(`pgb|${tag}|${code}|1`), logger, noScan);
    expect(tg.find(c => c.method === "editMessageText")!.body.rich_message.markdown).toContain("## 1 Intro");

    // Out-of-range pages clamp.
    tg = [];
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|99`), logger, noScan);
    expect(tg.find(c => c.method === "editMessageText")!.body.rich_message.markdown).toContain("Part 3 of 3");
    tg = [];
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|-5`), logger, noScan);
    expect(tg.find(c => c.method === "editMessageText")!.body.rich_message.markdown).toContain("Part 1 of 3");
  });

  it("📰 pager ladder: rejected rich page retries simplified, then classic edit", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await seedCachedParts(env);
    richFailures = 1; // first sendRichMessage rejected
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`), logger, noScan);
    const rich = tg.filter(c => c.method === "sendRichMessage");
    expect(rich).toHaveLength(2);
    expect(rich[1].body.rich_message.markdown).toContain("The full abstract text.");
    expect(rich[1].body.reply_markup).toBeDefined(); // buttons kept

    // Edit ladder: rich edit rejected once -> simplified rich edit succeeds.
    tg = [];
    richEditFailures = 1;
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|1`), logger, noScan);
    let edits = tg.filter(c => c.method === "editMessageText");
    expect(edits).toHaveLength(2);
    expect(edits[1].body.rich_message.markdown).toContain("## 1 Intro");
    expect(edits[1].body.rich_message.markdown).not.toContain("| A |"); // simplified: table flattened

    // Rich edit rejected twice -> classic HTML edit, buttons kept.
    tg = [];
    richEditFailures = 2;
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|2`), logger, noScan);
    edits = tg.filter(c => c.method === "editMessageText");
    expect(edits).toHaveLength(3);
    expect(edits[2].body.rich_message).toBeUndefined();
    expect(String(edits[2].body.text)).toContain("References");
    expect(edits[2].body.reply_markup.inline_keyboard[0].map((b: any) => b.text))
      .toEqual(["◀ Prev", "3/3"]);
  });

  it("📰 pager: cache miss refetches; stranger pager taps get silence", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|0`, { from: 999, chatId: 999 }), logger, noScan);
    expect(tg).toHaveLength(0);
    // No cached parts: owner pager tap rebuilds. Strip DOI/arXiv so the
    // rebuild is the abstract path with no external network in the mock.
    const tag2 = dayTag();
    const bare = { code: shortCode("bare-1"), id: "bare-1", title: "Bare Paper", score: 5,
      decision: "accept", matchedGroups: [], url: "https://example.org/bare",
      abstract: "Bare abstract." };
    await saveFeedbackMap(env, tag2, [bare as any]);
    await handleTelegramUpdate(env, cb(`pg|${tag2}|${bare.code}|0`), logger, noScan);
    const edit = tg.find(c => c.method === "editMessageText")!;
    expect(edit.body.rich_message.markdown).toContain("Bare abstract.");
  });

  it("old records without abstract still read-now and bookmark gracefully", async () => {
    const env = await owner();
    const tag = dayTag();
    const code = shortCode("old-1");
    await saveFeedbackMap(env, tag, [{
      code, id: "old-1", title: "Old Paper", score: 5, decision: "accept",
      matchedGroups: [], url: "https://example.org/old",
    }]);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`), logger, noScan);
    expect(tg.find(c => c.method === "sendRichMessage")!.body.rich_message.markdown)
      .toContain("No abstract available");
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan);
    expect((await getBookmarks(env, 42))[0]).toMatchObject({ id: "old-1", title: "Old Paper" });
  });

  it("voting keeps ➕; voting with the menu open keeps it open", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|1|${tag}|${code}`), logger, noScan);
    let edit = tg.find(c => c.method === "editMessageReplyMarkup")!;
    expect(edit.body.reply_markup.inline_keyboard[0].map((b: any) => b.text)).toEqual(["👍 logged", "➕"]);

    tg = [];
    await handleTelegramUpdate(env, cb(`f|0e|${tag}|${code}`), logger, noScan);
    edit = tg.find(c => c.method === "editMessageReplyMarkup")!;
    expect(edit.body.reply_markup.inline_keyboard).toHaveLength(2);
    expect(edit.body.reply_markup.inline_keyboard[0][0].text).toBe("👎 logged");
  });

  it("strangers get no answer and no state change", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`, { from: 999, chatId: 999 }), logger, noScan);
    await handleTelegramUpdate(env, cb(`f|r|${tag}|${code}`, { from: 999, chatId: 999 }), logger, noScan);
    expect(tg).toHaveLength(0);
    expect(await getBookmarks(env, 42)).toEqual([]);
  });

  it("channel subscribers: every button is owner-only, strangers get silence", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    // Owner saves one first, so a stranger clear-all would be visible.
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan);
    expect(await getBookmarks(env, 42)).toHaveLength(1);
    tg = [];
    const kvBefore = new Map(env.PAPER_KV.store);
    const channel = { from: 999, chatId: -100123, chatType: "channel" };
    const taps = [
      // Paper post buttons: 👍 👎 ➕ ➖ ⭐ 📰
      `f|1|${tag}|${code}`, `f|0|${tag}|${code}`, `f|+|${tag}|${code}`,
      `f|-|${tag}|${code}`, `f|s|${tag}|${code}`, `f|r|${tag}|${code}`,
      // Every other button family the bot sends
      "sv|clear", "sv|clear2", "sv|cancel",
      "s|m|menu", "s|d|channel", "s|scan", "s|pr|daily",
      "u|go", "u|gonb", "u|undo", "u|check", "u|disconnect",
      "b|ok", "b|send", "b|menu",
      "rc|1", "rv|1|0", "rv|0|0", "ru|abc", "noop",
    ];
    for (const data of taps) {
      await handleTelegramUpdate(env, cb(data, channel), logger, noScan);
    }
    // Zero Telegram calls: no toast, no message, no markup edit, no document.
    expect(tg).toHaveLength(0);
    // Zero state change anywhere in KV.
    expect(env.PAPER_KV.store).toEqual(kvBefore);
    expect(await getBookmarks(env, 42)).toHaveLength(1);
  });

  it("/saved lists bookmarks and clear-all asks first", async () => {
    const env = await owner();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan);
    tg = [];
    await handleTelegramUpdate(env, {
      update_id: 3,
      message: { message_id: 5, text: "/saved", from: { id: 42, username: "u" }, chat: { id: 42, type: "private" } },
    }, logger, noScan);
    const list = tg.find(c => c.method === "sendMessage")!;
    expect(String(list.body.text)).toContain("Saved papers (1)");
    expect(list.body.reply_markup.inline_keyboard[0][0].callback_data).toBe("sv|clear");

    tg = [];
    await handleTelegramUpdate(env, cb("sv|clear"), logger, noScan);
    expect(String(tg.find(c => c.method === "editMessageText")!.body.text)).toContain("cannot be undone");
    expect(await getBookmarks(env, 42)).toHaveLength(1); // not yet cleared

    await handleTelegramUpdate(env, cb("sv|clear2"), logger, noScan);
    expect(await getBookmarks(env, 42)).toEqual([]);
  });
});

// ── End to end through a scan job: report is histogram + caption ────────────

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

describe("final report after a scan job", () => {
  it("sounding histogram photo with funnel caption, no rich digest; ➕ buttons resolve", async () => {
    const env = await owner();
    const r = await startScanJob(env, "manual", { reportChatId: 42 });
    expect(r.status).toBe("started");
    const job = (r as any).job;
    expect(jobFeedbackTag(job)).toBe(job.feedbackTag);

    await drain(env, sources(3));
    const photo = tg.find(c => c.method === "sendPhoto")!;
    expect(photo.body.disable_notification).toBeFalsy();
    expect(String(photo.body.caption)).toContain("Scan finished");
    expect(String(photo.body.caption)).toMatch(/Checked \d+[\s\S]*\d+ matched[\s\S]*delivered/);
    expect(tg.some(c => c.method === "sendRichMessage")).toBe(false);

    const papers = tg.filter(c => c.method === "sendMessage" && String(c.body.text).includes("Wideband"));
    expect(papers.length).toBeGreaterThan(0);
    const row = papers[0].body.reply_markup.inline_keyboard[0];
    expect(row.map((b: any) => b.text)).toEqual(["👍", "👎", "➕"]);
    const [, , tag, code] = row[2].callback_data.split("|");
    expect(tag).toBe(job.feedbackTag);
    const record = await getFeedbackRecord(env, tag, code);
    expect(record).not.toBeNull();
    // The record carries enough for 📰/⭐ from the button alone.
    expect(record!.abstract).toContain("metasurface antenna array");
    expect(record!.authors).toEqual(["A. Author"]);
  });
});

