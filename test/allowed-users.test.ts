// Allowed users (v1.6.5): owner-granted limited role. Paper buttons and a
// few read commands work; settings/topics/scan/update/backup/review and
// adding people stay owner-only; strangers still get total silence.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import {
  saveFeedbackMap, feedbackRecordForPaper, getBookmarks, dayTag, shortCode,
  getFeedbackSummary,
} from "../src/services/history";
import {
  loadSettings, roleOf, sanitizeAllowedUserIds, MAX_ALLOWED_USERS,
} from "../src/services/settings";
import { buildBackup, parseBackup, restoreBackup, pickBackupSettings } from "../src/services/backup";
import { createLogger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

const logger = createLogger({ LOG_LEVEL: "error" });
const noScan = async () => { throw new Error("scan should not run"); };
const OWNER = 42;
const ALLOWED = 777;
const STRANGER = 999;

let tg: { method: string; body: any }[];
let failPrivateFor: number | null;
beforeEach(() => {
  tg = [];
  failPrivateFor = null;
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    if (!u.includes("api.telegram.org")) throw new Error(`unexpected network call: ${u}`);
    const method = u.split("/").pop()!;
    const doc: any = init?.body instanceof FormData ? init.body.get("document") : null;
    const body = init?.body instanceof FormData
      ? { chat_id: Number(init.body.get("chat_id")), caption: String(init.body.get("caption") || ""),
          document_name: doc?.name }
      : init?.body ? JSON.parse(init.body) : {};
    tg.push({ method, body });
    const blocked = failPrivateFor !== null && body.chat_id === failPrivateFor &&
      (method === "sendMessage" || method === "sendRichMessage" || method === "sendDocument" || method === "sendChatAction");
    return new Response(JSON.stringify(blocked
      ? { ok: false, error_code: 403, description: "Forbidden: bot can't initiate conversation with a user" }
      : { ok: true, result: { message_id: tg.length, username: "paperboy_bot" } }),
      { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function makeEnv(settings: any = {}) {
  const env = fakeEnv();
  // fakeKV ignores the "json" type argument real KV supports (getLastRun).
  const origGet = env.PAPER_KV.get.bind(env.PAPER_KV);
  env.PAPER_KV.get = async (key: string, type?: string) => {
    const raw = await origGet(key);
    return type === "json" && raw ? JSON.parse(raw) : raw;
  };
  await env.PAPER_KV.put("config:settings", JSON.stringify({
    ownerId: OWNER, onboarded: true, delivery: "channel", channelId: -100123,
    channelTitle: "Papers", allowedUserIds: [ALLOWED], ...settings,
  }));
  return env;
}

const cb = (data: string, opts: { from?: number; chatId?: number; chatType?: string } = {}) => ({
  update_id: 2,
  callback_query: {
    id: "q", data,
    from: { id: opts.from ?? OWNER, username: "u" },
    message: { message_id: 9, chat: { id: opts.chatId ?? OWNER, type: opts.chatType ?? "private" } },
  },
});
const msg = (text: string, from = OWNER, extra: any = {}) => ({
  update_id: 3,
  message: { message_id: 5, text, from: { id: from, username: "u" },
    chat: { id: from, type: "private" }, ...extra },
});
const channelCb = (data: string, from = ALLOWED) =>
  cb(data, { from, chatId: -100123, chatType: "channel" });

async function seedRecord(env: any) {
  const paper = {
    id: "doi:10.1/x", title: "Wideband Metasurface Antenna", url: "https://example.org/x",
    abstract: "The full abstract text.", authors: ["Jane Lee"], journal: "IEEE TAP",
    source: "Crossref", publishedAt: "2026-12-20", doi: "10.1/x",
    score: 6, decision: "accept", matchedGroups: ["antennas"],
  };
  const tag = dayTag();
  await saveFeedbackMap(env, tag, [feedbackRecordForPaper(paper)]);
  return { tag, code: shortCode(paper.id), paper };
}

describe("roles", () => {
  it("owner / allowed / stranger, owners never double-counted", async () => {
    const env = await makeEnv({ allowedUserIds: [ALLOWED, OWNER, ALLOWED, -1, "x"] });
    const settings = await loadSettings(env);
    expect(settings.allowedUserIds).toEqual([ALLOWED, OWNER]); // sanitised on load
    expect(roleOf(env, settings, OWNER)).toBe("owner");
    expect(roleOf(env, settings, ALLOWED)).toBe("allowed");
    expect(roleOf(env, settings, STRANGER)).toBeNull();
    expect(sanitizeAllowedUserIds(Array.from({ length: 30 }, (_, i) => i + 1)))
      .toHaveLength(MAX_ALLOWED_USERS);
    expect(MAX_ALLOWED_USERS).toBe(10);
  });
});

describe("allowed user: paper buttons", () => {
  it("vote, ➕, bookmark, read now — in their own list/chat", async () => {
    const env = await makeEnv();
    const { tag, code } = await seedRecord(env);

    await handleTelegramUpdate(env, channelCb(`f|1|${tag}|${code}`), logger, noScan);
    const summary = await getFeedbackSummary(env);
    expect(summary.total.up).toBe(1);
    expect(summary.recent[0].userId).toBe(ALLOWED);

    tg = [];
    await handleTelegramUpdate(env, channelCb(`f|+|${tag}|${code}`), logger, noScan);
    expect(tg.find(c => c.method === "editMessageReplyMarkup")).toBeDefined();

    await handleTelegramUpdate(env, channelCb(`f|s|${tag}|${code}`), logger, noScan);
    expect((await getBookmarks(env, ALLOWED)).map(b => b.id)).toEqual(["doi:10.1/x"]);
    expect(await getBookmarks(env, OWNER)).toEqual([]); // isolation

    tg = [];
    await handleTelegramUpdate(env, channelCb(`f|r|${tag}|${code}`), logger, noScan);
    // Rich paper straight to their chat, not the owner's, no choice message.
    expect(tg.find(c => c.method === "sendRichMessage")!.body.chat_id).toBe(ALLOWED);
    expect(tg.some(c => c.method === "sendDocument")).toBe(false);
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("bot chat");
  });

  it("two allowed readers tap the same channel post: separate private copies", async () => {
    const env = await makeEnv({ allowedUserIds: [ALLOWED, 888] });
    const { tag, code } = await seedRecord(env);
    await env.PAPER_KV.put("fulltext:doi:10.1/x", JSON.stringify({
      v: 8, source: "arxiv-html",
      parts: [
        { title: "Front matter", markdown: "# T\n\nAbstract." },
        { title: "T (continued)", markdown: "## 1 Intro\n\nBody." },
      ],
    }));
    await handleTelegramUpdate(env, channelCb(`f|r|${tag}|${code}`, ALLOWED), logger, noScan);
    await handleTelegramUpdate(env, channelCb(`f|r|${tag}|${code}`, 888), logger, noScan);
    const rich = tg.filter(c => c.method === "sendRichMessage");
    // Each reader gets the full set in their OWN chat — no shared pager
    // state to conflict over, nothing sent to the channel.
    expect(rich.map(c => c.body.chat_id)).toEqual([ALLOWED, ALLOWED, 888, 888]);
    expect(rich[0].body.disable_notification).toBeUndefined();
    expect(rich[1].body.disable_notification).toBe(true);
    expect(rich[2].body.disable_notification).toBeUndefined();
    expect(rich.every(c => c.body.reply_markup === undefined)).toBe(true);
    // Legacy pager button: allowed gets the older-version toast, stranger silence.
    tg = [];
    await handleTelegramUpdate(env, cb(`pg|${tag}|${code}|1`, { from: ALLOWED, chatId: ALLOWED }), logger, noScan);
    expect(tg).toHaveLength(1);
    expect(tg[0].body.text).toContain("older version");
    tg = [];
    await handleTelegramUpdate(env, cb(`pgc|${tag}|${code}|0`, { from: STRANGER, chatId: STRANGER }), logger, noScan);
    expect(tg).toHaveLength(0);
  });

  it("📰 from channel before pressing Start: toast says press Start first", async () => {
    const env = await makeEnv();
    const { tag, code } = await seedRecord(env);
    failPrivateFor = ALLOWED;
    await handleTelegramUpdate(env, channelCb(`f|r|${tag}|${code}`), logger, noScan);
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text)
      .toContain("press Start first");
  });

  it("owner-only callbacks: silence and zero state change", async () => {
    const env = await makeEnv();
    const { tag, code } = await seedRecord(env);
    const kvBefore = new Map(env.PAPER_KV.store);
    const taps = [
      "s|m|menu", "s|m|users", "s|au|add", `s|au|rm|${ALLOWED}`, "s|d|chat",
      "s|scan", "s|pr|daily", "u|go", "u|check", "u|undo", "b|menu", "b|ok",
      "rc|0", "rv|1|0", "rv|0|0", "ru|abc",
    ];
    for (const data of taps) {
      await handleTelegramUpdate(env, channelCb(data), logger, noScan);
      await handleTelegramUpdate(env, cb(data, { from: ALLOWED, chatId: ALLOWED }), logger, noScan);
    }
    expect(tg).toHaveLength(0);
    expect(env.PAPER_KV.store).toEqual(kvBefore);
    expect((await loadSettings(env)).allowedUserIds).toEqual([ALLOWED]);
    void tag; void code;
  });

  it("/saved clear-all only clears their own list", async () => {
    const env = await makeEnv();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, cb(`f|s|${tag}|${code}`), logger, noScan); // owner saves
    await handleTelegramUpdate(env, channelCb(`f|s|${tag}|${code}`), logger, noScan); // allowed saves
    await handleTelegramUpdate(env, cb("sv|clear2", { from: ALLOWED, chatId: ALLOWED }), logger, noScan);
    expect(await getBookmarks(env, ALLOWED)).toEqual([]);
    expect(await getBookmarks(env, OWNER)).toHaveLength(1);
  });
});

describe("allowed user: commands", () => {
  it("/saved /stats /version /help /recent work; /recent goes to their chat", async () => {
    const env = await makeEnv();
    const { paper } = await seedRecord(env);
    await env.PAPER_KV.put("last_run", JSON.stringify({
      runTime: "2026-12-25T06:00:00Z", papers: [paper],
    }));

    for (const cmd of ["/saved", "/stats", "/version", "/help", "/start"]) {
      tg = [];
      await handleTelegramUpdate(env, msg(cmd, ALLOWED), logger, noScan);
      expect(tg.some(c => c.method === "sendMessage" && c.body.chat_id === ALLOWED), cmd).toBe(true);
    }
    tg = [];
    await handleTelegramUpdate(env, msg("/recent 1", ALLOWED), logger, noScan);
    const posts = tg.filter(c => c.method === "sendMessage");
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every(c => c.body.chat_id === ALLOWED)).toBe(true); // never the channel
  });

  it("owner-only commands and files change nothing", async () => {
    const env = await makeEnv({ awaiting: "allowed_user" });
    const kvBefore = new Map(env.PAPER_KV.store);
    for (const cmd of ["/settings", "/scan", "/topics", "/add keywords x", "/remove keywords x",
      "/export", "/reset confirm", "/review", "/backup", "/update", "/report", "/feedback",
      "/status", "/config", "/import"]) {
      await handleTelegramUpdate(env, msg(cmd, ALLOWED), logger, noScan);
    }
    // Typed answers must not consume the owner's prompts (add-user / offset / token).
    await handleTelegramUpdate(env, msg("123456", ALLOWED), logger, noScan);
    await handleTelegramUpdate(env, msg("+3:30", ALLOWED), logger, noScan);
    await handleTelegramUpdate(env, msg("ghp_" + "a".repeat(36), ALLOWED), logger, noScan);
    await handleTelegramUpdate(env, msg("", ALLOWED, {
      document: { file_id: "f", file_name: "topics.txt", mime_type: "text/plain", file_size: 10 },
    }), logger, noScan);
    await handleTelegramUpdate(env, msg("", ALLOWED, {
      document: { file_id: "f", file_name: "paperboy-backup.json", mime_type: "application/json", file_size: 10 },
    }), logger, noScan);
    expect(env.PAPER_KV.store).toEqual(kvBefore);
    expect((await loadSettings(env)).awaiting).toBe("allowed_user"); // prompt untouched
  });

  it("stranger still gets total silence", async () => {
    const env = await makeEnv();
    const { tag, code } = await seedRecord(env);
    await handleTelegramUpdate(env, msg("/saved", STRANGER), logger, noScan);
    await handleTelegramUpdate(env, msg("/help", STRANGER), logger, noScan);
    await handleTelegramUpdate(env, channelCb(`f|s|${tag}|${code}`, STRANGER), logger, noScan);
    expect(tg).toHaveLength(0);
  });
});

describe("owner manages allowed users", () => {
  it("add flow: prompt, validation, dedupe, owner rejection, remove", async () => {
    const env = await makeEnv({ allowedUserIds: [] });

    await handleTelegramUpdate(env, cb("s|m|users"), logger, noScan);
    let edit = tg.find(c => c.method === "editMessageText")!;
    expect(String(edit.body.text)).toContain("Allowed users");
    expect(String(edit.body.text)).toContain("0 of 10");

    tg = [];
    await handleTelegramUpdate(env, cb("s|au|add"), logger, noScan);
    expect((await loadSettings(env)).awaiting).toBe("allowed_user");
    expect(String(tg.find(c => c.method === "sendMessage")!.body.text)).toContain("@userinfobot");

    await handleTelegramUpdate(env, msg("not-a-number"), logger, noScan);
    expect((await loadSettings(env)).allowedUserIds).toEqual([]);
    await handleTelegramUpdate(env, msg(String(OWNER)), logger, noScan);
    expect((await loadSettings(env)).allowedUserIds).toEqual([]);

    tg = [];
    await handleTelegramUpdate(env, msg(String(ALLOWED)), logger, noScan);
    expect((await loadSettings(env)).allowedUserIds).toEqual([ALLOWED]);
    expect((await loadSettings(env)).awaiting).toBeUndefined();
    expect(String(tg.find(c => c.method === "sendMessage")!.body.text)).toContain("Added");

    // Duplicate add is refused politely.
    await handleTelegramUpdate(env, cb("s|au|add"), logger, noScan);
    await handleTelegramUpdate(env, msg(String(ALLOWED)), logger, noScan);
    expect((await loadSettings(env)).allowedUserIds).toEqual([ALLOWED]);

    tg = [];
    await handleTelegramUpdate(env, cb(`s|au|rm|${ALLOWED}`), logger, noScan);
    expect((await loadSettings(env)).allowedUserIds).toEqual([]);
    expect(String(tg.find(c => c.method === "editMessageText")!.body.text)).toContain("Removed");
  });

  it("cap of 10 enforced in add flow and on load", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => 1000 + i);
    const env = await makeEnv({ allowedUserIds: ten });
    await handleTelegramUpdate(env, cb("s|au|add"), logger, noScan);
    expect((await loadSettings(env)).awaiting).toBeUndefined();
    expect(tg.find(c => c.method === "answerCallbackQuery")!.body.text).toContain("maximum of 10");

    const env2 = await makeEnv({ allowedUserIds: [...ten, 2000, 2001], awaiting: "allowed_user" });
    expect((await loadSettings(env2)).allowedUserIds).toHaveLength(10);
    await handleTelegramUpdate(env2, msg("3000"), logger, noScan);
    expect((await loadSettings(env2)).allowedUserIds).toHaveLength(10);
    expect((await loadSettings(env2)).allowedUserIds).not.toContain(3000);
  });

  it("settings menu shows the allowed-users row and count", async () => {
    const env = await makeEnv();
    await handleTelegramUpdate(env, msg("/settings"), logger, noScan);
    const menu = tg.find(c => c.method === "sendMessage")!;
    expect(String(menu.body.text)).toContain("Allowed users:</b> 1 of 10");
    const datas = menu.body.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(datas).toContain("s|m|users");
  });
});

describe("bookmarks migration + backup", () => {
  it("owner's legacy bookmarks:list becomes bookmarks:<owner> on first use", async () => {
    const env = await makeEnv();
    await env.PAPER_KV.put("bookmarks:list", JSON.stringify([
      { id: "old-1", title: "Old Saved", savedAt: "2026-12-20T00:00:00Z" },
    ]));
    await handleTelegramUpdate(env, msg("/saved"), logger, noScan);
    expect(String(tg.find(c => c.method === "sendMessage")!.body.text)).toContain("Old Saved");
    expect((await getBookmarks(env, OWNER)).map(b => b.id)).toEqual(["old-1"]);
    expect(env.PAPER_KV.store.has("bookmarks:list")).toBe(false);
    expect(await getBookmarks(env, ALLOWED)).toEqual([]); // not shared
  });

  it("backup carries allowed users; restore validates, caps, drops owner", async () => {
    const env = await makeEnv();
    const backup = await buildBackup(env);
    expect(backup.settings.allowedUserIds).toEqual([ALLOWED]);

    expect(pickBackupSettings({ allowedUserIds: [1, "x", 1, -2, 2.5, 3] }).allowedUserIds)
      .toEqual([1, 3]);
    expect(pickBackupSettings({
      allowedUserIds: Array.from({ length: 25 }, (_, i) => i + 1),
    }).allowedUserIds).toHaveLength(10);

    const crafted = parseBackup(JSON.stringify({
      format: "paperboy-backup", formatVersion: 1, botVersion: "1.6.5",
      createdAt: "2026-12-25T00:00:00Z",
      settings: { allowedUserIds: [OWNER, 555, 555, "bad"], ownerId: 1 },
    }));
    expect(crafted.ok).toBe(true);
    if (crafted.ok) {
      await restoreBackup(env, crafted.backup, { cloudflare: false, github: false });
      const settings = await loadSettings(env);
      expect(settings.allowedUserIds).toEqual([555]); // owner dropped
      expect(settings.ownerId).toBe(OWNER); // owner untouched
    }
  });
});
