// BibTeX export (v1.7.2): /bib and the 📚 button under /saved send the
// tapper's own bookmarks as paperboy-saved.bib.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { bookmarksToBibtex } from "../src/services/bibtex";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { createLogger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

const logger = createLogger({ LOG_LEVEL: "error" });
const noScan = async () => { throw new Error("scan should not run"); };
const OWNER = 42;
const ALLOWED = 777;
const STRANGER = 999;

describe("bookmarksToBibtex", () => {
  it("article with DOI, misc with arXiv eprint, escaped specials, deduped keys", () => {
    const bib = bookmarksToBibtex([
      { id: "doi:10.1/x", title: "Wideband {Metasurface} Antenna & Array", authors: ["Jane Lee", "Bob Ray"],
        venue: "IEEE Trans. Antennas", publishedAt: "2026-12-20", doi: "10.1/x",
        url: "https://example.org/x", savedAt: "2026-12-20T00:00:00Z" },
      { id: "arxiv:2612.38170", title: "Wideband Neural Operator", authors: ["Ann Lee"],
        publishedAt: "2026-12-23", arxivId: "2612.38170v1", savedAt: "2026-12-23T00:00:00Z" },
    ] as any);
    expect(bib).toContain("@article{lee2026wideband,");
    expect(bib).toContain("title = {Wideband \\{Metasurface\\} Antenna \\& Array}");
    expect(bib).toContain("author = {Jane Lee and Bob Ray}");
    expect(bib).toContain("journal = {IEEE Trans. Antennas}");
    expect(bib).toContain("doi = {10.1/x}");
    expect(bib).toContain("@misc{lee2026wideband2,");
    expect(bib).toContain("eprint = {2612.38170}");
    expect(bib).toContain("archivePrefix = {arXiv}");
    expect(bib).toContain("url = {https://arxiv.org/abs/2612.38170}");
  });
  it("empty list is an empty file", () => {
    expect(bookmarksToBibtex([])).toBe("");
  });
});

let tg: { method: string; body: any }[];
beforeEach(() => {
  tg = [];
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) throw new Error(`unexpected network call: ${u}`);
    const method = u.split("/").pop()!;
    let body: any;
    if (init?.body instanceof FormData) {
      const doc: any = init.body.get("document");
      body = { chat_id: Number(init.body.get("chat_id")),
        caption: String(init.body.get("caption") || ""),
        document_name: doc?.name, document_text: doc ? await doc.text() : "" };
    } else {
      body = init?.body ? JSON.parse(init.body) : {};
    }
    tg.push({ method, body });
    return new Response(JSON.stringify({ ok: true, result: { message_id: tg.length } }),
      { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function makeEnv() {
  const env = fakeEnv();
  const origGet = env.PAPER_KV.get.bind(env.PAPER_KV);
  env.PAPER_KV.get = async (key: string, type?: string) => {
    const raw = await origGet(key);
    return type === "json" && raw ? JSON.parse(raw) : raw;
  };
  await env.PAPER_KV.put("config:settings", JSON.stringify({
    ownerId: OWNER, onboarded: true, allowedUserIds: [ALLOWED],
  }));
  await env.PAPER_KV.put(`bookmarks:${OWNER}`, JSON.stringify([
    { id: "doi:10.1/owner", title: "Owner Paper", authors: ["Jane Lee"], venue: "IEEE TAP",
      publishedAt: "2026-01-01", doi: "10.1/owner", savedAt: "2026-01-02T00:00:00Z" },
  ]));
  await env.PAPER_KV.put(`bookmarks:${ALLOWED}`, JSON.stringify([
    { id: "arxiv:2612.38170", title: "Allowed Paper", authors: ["Ann Ray"],
      publishedAt: "2026-12-23", arxivId: "2612.38170", savedAt: "2026-12-23T00:00:00Z" },
  ]));
  return env;
}
const msg = (text: string, from = OWNER) => ({
  update_id: 3,
  message: { message_id: 5, text, from: { id: from, username: "u" },
    chat: { id: from, type: "private" } },
});

describe("/bib handler", () => {
  it("owner gets paperboy-saved.bib with only their bookmarks", async () => {
    const env = await makeEnv();
    await handleTelegramUpdate(env, msg("/bib"), logger, noScan);
    const doc = tg.find(c => c.method === "sendDocument");
    expect(doc?.body.document_name).toBe("paperboy-saved.bib");
    expect(doc?.body.chat_id).toBe(OWNER);
    expect(doc?.body.document_text).toContain("Owner Paper");
    expect(doc?.body.document_text).not.toContain("Allowed Paper");
  });
  it("allowed user exports their own list; stranger gets silence", async () => {
    const env = await makeEnv();
    await handleTelegramUpdate(env, msg("/bib", ALLOWED), logger, noScan);
    const doc = tg.find(c => c.method === "sendDocument");
    expect(doc?.body.chat_id).toBe(ALLOWED);
    expect(doc?.body.document_text).toContain("Allowed Paper");
    expect(doc?.body.document_text).not.toContain("Owner Paper");

    tg = [];
    await handleTelegramUpdate(env, msg("/bib", STRANGER), logger, noScan);
    expect(tg).toHaveLength(0);
  });
  it("📚 button under /saved (sv|bib) sends the file", async () => {
    const env = await makeEnv();
    await handleTelegramUpdate(env, msg("/saved"), logger, noScan);
    const list = tg.find(c => c.method === "sendMessage");
    const buttons = list?.body.reply_markup.inline_keyboard.flat();
    expect(buttons.map((b: any) => b.callback_data)).toContain("sv|bib");

    tg = [];
    await handleTelegramUpdate(env, {
      update_id: 4,
      callback_query: { id: "q", data: "sv|bib", from: { id: OWNER, username: "u" },
        message: { message_id: 9, chat: { id: OWNER, type: "private" } } },
    }, logger, noScan);
    expect(tg.find(c => c.method === "sendDocument")?.body.document_name).toBe("paperboy-saved.bib");
  });
  it("no bookmarks: friendly message, no file", async () => {
    const env = await makeEnv();
    await env.PAPER_KV.put(`bookmarks:${OWNER}`, "[]");
    await handleTelegramUpdate(env, msg("/bib"), logger, noScan);
    expect(tg.find(c => c.method === "sendDocument")).toBeUndefined();
    expect(tg.find(c => c.method === "sendMessage")?.body.text).toContain("Nothing saved yet");
  });
});
