// Backup & restore: what goes into the file (never tokens), the restore round trip
// through the bot, and validation of files sent back.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildBackup, parseBackup, restoreBackup, backupFileName, BACKUP_PENDING_KEY, pickBackupSettings } from "../src/services/backup";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { saveSettings, loadSettings, SETTINGS_KEY } from "../src/services/settings";
import { CF_KEY } from "../src/services/cf_update";
import { GITHUB_KEY } from "../src/services/update";
import { settingsMenu } from "../src/handlers/settings_ui";
import { BOT_COMMANDS } from "../src/bot_wiring";
import { VERSION } from "../src/version";
import { Logger } from "../src/utils/helpers";
import { fakeEnv, FAKE_TOKEN } from "./fakes";

const logger = new Logger("error");
const noScan = async () => ({});
const CF_SECRET = "cf" + "S".repeat(38);
const GH_SECRET = "github_pat_" + "G".repeat(60);
const TOPICS = "[include.keywords]\ngraph neural network\nworld model\n\n[exclude.title]\ncorrigendum\n";

interface Call {
  method: string;
  body?: any;
  form?: FormData;
}
let calls: Call[];
let fileText = "";
let env: any;

function stubTelegram(opts: { documentOk?: boolean } = {}) {
  vi.stubGlobal("fetch", async (input: string, init?: any) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith("/file/")) return new Response(fileText);
    const m = url.pathname.split("/").pop()!;
    const call: Call = { method: m };
    if (typeof init?.body === "string") call.body = JSON.parse(init.body);
    if (init?.body instanceof FormData) call.form = init.body;
    calls.push(call);
    if (m === "sendDocument" && opts.documentOk === false) return new Response(JSON.stringify({ ok: false, description: "nope" }), { status: 400 });
    if (m === "getFile") return new Response(JSON.stringify({ ok: true, result: { file_path: "documents/x.json" } }));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  });
}

async function seed() {
  await saveSettings(env, {
    ownerId: 42,
    onboarded: true,
    delivery: "channel",
    channelId: -1001,
    channelTitle: "Papers",
    utcOffsetMinutes: 210,
    hour: 7,
    period: "twice",
    maxPapers: 20,
    updateMethod: "cloudflare",
    awaiting: "offset",
  });
  await env.PAPER_KV.put("config:topics", TOPICS);
  await env.PAPER_KV.put("last_review", JSON.stringify({ entries: [{ title: "A borderline paper" }] }));
  await env.PAPER_KV.put("fb_agg", JSON.stringify({ total: { up: 3, down: 1 } }));
  await env.PAPER_KV.put(CF_KEY, JSON.stringify({ token: CF_SECRET, accountId: "a".repeat(32), scriptName: "paperboy" }));
  await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token: GH_SECRET, repo: "me/paperboy" }));
  await env.PAPER_KV.put("sent:abc", "1");
}

const msg = (extra: any, from = 42) => ({ update_id: 1, message: { message_id: 5, from: { id: from, username: "u" }, chat: { id: from, type: "private" }, ...extra } });
const cb = (data: string, from = 42) => ({
  update_id: 2,
  callback_query: { id: "q", data, from: { id: from, username: "u" }, message: { message_id: 9, chat: { id: from, type: "private" } } },
});
const texts = () => calls.filter(c => c.method === "sendMessage" || c.method === "editMessageText").map(c => String(c.body.text));

beforeEach(async () => {
  calls = [];
  env = fakeEnv({ CF_API_TOKEN: CF_SECRET });
  await seed();
});
afterEach(() => vi.unstubAllGlobals());

describe("what a backup contains", () => {
  it("settings, topics, review queue and tally — never tokens, owner, prompts or the sent-ledger", async () => {
    const b = await buildBackup(env, new Date("2026-12-20T10:00:00Z"));
    expect(b).toMatchObject({ format: "paperboy-backup", formatVersion: 1, botVersion: VERSION, topics: TOPICS });
    expect(b.settings).toMatchObject({ delivery: "channel", channelId: -1001, utcOffsetMinutes: 210, hour: 7, period: "twice", maxPapers: 20, updateMethod: "cloudflare" });
    expect(b.settings).not.toHaveProperty("ownerId");
    expect(b.settings).not.toHaveProperty("awaiting");
    expect(b.review).toBeTruthy();
    expect(b.feedback).toBeTruthy();
    const text = JSON.stringify(b);
    for (const secret of [CF_SECRET, GH_SECRET, FAKE_TOKEN]) expect(text).not.toContain(secret);
    expect(text).not.toContain("sent:abc");
    expect(backupFileName(b)).toBe(`paperboy-backup-${VERSION}-2026-12-20.json`);
  });

  it("drops the optional parts when it would get too big", async () => {
    await env.PAPER_KV.put("last_review", JSON.stringify({ entries: ["x".repeat(950_000)] }));
    const b = await buildBackup(env);
    expect(b.review).toBeUndefined();
    expect(b.topics).toBe(TOPICS);
  });
});

describe("validating a file sent back", () => {
  it("refuses non-JSON, other JSON, newer formats and damaged topics", () => {
    expect(parseBackup("hello").ok).toBe(false);
    expect(parseBackup(JSON.stringify({ a: 1 })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ format: "paperboy-backup", formatVersion: 99, settings: {} }))).toMatchObject({ ok: false, reason: expect.stringContaining("newer") });
    expect(parseBackup(JSON.stringify({ format: "paperboy-backup", formatVersion: 1, settings: {}, topics: "no sections here" })).ok).toBe(false);
  });

  it("drops anything that isn't a known setting: a file can't set tokens or the owner", () => {
    const p = parseBackup(
      JSON.stringify({
        format: "paperboy-backup",
        formatVersion: 1,
        settings: { ownerId: 1, awaiting: "github_token", hour: 9, hourX: 1, period: "hourly", TELEGRAM_BOT_TOKEN: "x" },
        CF_API_TOKEN: "y",
      })
    );
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.backup.settings).toEqual({ hour: 9 });
      expect(JSON.stringify(p.backup)).not.toContain("CF_API_TOKEN");
    }
    expect(pickBackupSettings({ hour: 25, weekday: 3 })).toEqual({ weekday: 3 });
  });

  it("restore keeps owner, connections and prompts; a 'one tap' method needs its connection", async () => {
    const b = await buildBackup(env);
    await saveSettings(env, { ownerId: 99, onboarded: true });
    await restoreBackup(env, b, { cloudflare: false, github: false });
    const s = await loadSettings(env);
    expect(s.ownerId).toBe(99);
    expect(s.updateMethod).toBeUndefined(); // cloudflare not connected now
    expect(s).toMatchObject({ delivery: "channel", hour: 7, period: "twice" });
    expect(await env.PAPER_KV.get(CF_KEY)).toContain(CF_SECRET); // untouched
  });
});

describe("through the bot", () => {
  it("/backup sends a JSON document with no tokens", async () => {
    stubTelegram();
    await handleTelegramUpdate(env, msg({ text: "/backup" }), logger, noScan);
    const doc = calls.find(c => c.method === "sendDocument")!;
    expect(doc).toBeTruthy();
    const file = doc.form!.get("document") as File;
    expect(file.name).toMatch(/^paperboy-backup-.*\.json$/);
    const content = await file.text();
    expect(JSON.parse(content).format).toBe("paperboy-backup");
    for (const secret of [CF_SECRET, GH_SECRET, FAKE_TOKEN]) expect(content).not.toContain(secret);
  });

  it("sending a backup back shows a summary, and only Restore changes anything", async () => {
    const b = await buildBackup(env);
    fileText = JSON.stringify(b);
    // Change things after the backup.
    await saveSettings(env, { ownerId: 42, onboarded: true, delivery: "chat", hour: 3 });
    await env.PAPER_KV.put("config:topics", "[include.keywords]\nsomething else\n");
    stubTelegram();
    await handleTelegramUpdate(env, msg({ document: { file_id: "f1", file_name: "paperboy-backup-1.4.0-2026-12-20.json", file_size: 2000 } }), logger, noScan);
    expect(texts().at(-1)).toContain("Restore this backup?");
    expect(texts().at(-1)).toContain("Topic list: 2");
    expect((await loadSettings(env)).hour).toBe(3); // not yet
    await handleTelegramUpdate(env, cb("b|ok"), logger, noScan);
    const s = await loadSettings(env);
    expect(s).toMatchObject({ ownerId: 42, delivery: "channel", hour: 7, updateMethod: "cloudflare" });
    expect(await env.PAPER_KV.get("config:topics")).toBe(TOPICS);
    expect(await env.PAPER_KV.get(BACKUP_PENDING_KEY)).toBeNull();
    expect(texts().at(-1)).toContain("Backup restored");
  });

  it("Cancel restores nothing; a bad file is refused", async () => {
    fileText = JSON.stringify(await buildBackup(env));
    await saveSettings(env, { ownerId: 42, onboarded: true, hour: 3 });
    stubTelegram();
    await handleTelegramUpdate(env, msg({ document: { file_id: "f1", file_name: "b.json" } }), logger, noScan);
    await handleTelegramUpdate(env, cb("b|no"), logger, noScan);
    expect((await loadSettings(env)).hour).toBe(3);
    fileText = "{not json";
    await handleTelegramUpdate(env, msg({ document: { file_id: "f2", file_name: "b.json" } }), logger, noScan);
    expect(texts().at(-1)).toContain("isn't valid JSON");
  });

  it("strangers can't restore", async () => {
    fileText = JSON.stringify(await buildBackup(env));
    stubTelegram();
    await handleTelegramUpdate(env, msg({ document: { file_id: "f1", file_name: "b.json" } }, 666), logger, noScan);
    expect(calls.length).toBe(0);
    expect(await env.PAPER_KV.get(BACKUP_PENDING_KEY)).toBeNull();
  });

  it("Settings has Backup & restore, and /backup is in the command menu", () => {
    const m = settingsMenu({ ownerId: 42 }, null);
    expect(JSON.stringify(m.keyboard)).toContain("b|menu");
    expect(BOT_COMMANDS.some(c => c.command === "backup")).toBe(true);
  });
});
