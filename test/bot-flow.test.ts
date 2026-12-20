// End-to-end through the webhook handler and /setup page, with Telegram mocked.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { handleSetupPage, WEBHOOK_MARKER_KEY } from "../src/handlers/setup";
import { loadSettings, getOrCreateClaimCode, CLAIM_KEY } from "../src/services/settings";
import { loadTaxonomy, anchorTermCount } from "../src/services/taxonomy";
import { deriveWebhookSecret, Logger } from "../src/utils/helpers";
import { fakeEnv, FAKE_TOKEN } from "./fakes";

type Call = { method: string; body: any };
let calls: Call[];
let webhookUrl = "";

beforeEach(() => {
  calls = [];
  webhookUrl = "";
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const method = String(url).split("/").pop()!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ method, body });
    let result: any = true;
    if (method === "getMe") result = { id: 1, is_bot: true, username: "test_paper_bot" };
    if (method === "getWebhookInfo") result = { url: webhookUrl };
    if (method === "setWebhook") webhookUrl = body.url;
    if (method === "sendMessage") result = { message_id: 1 };
    return new Response(JSON.stringify({ ok: true, result }), { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const logger = new Logger("error");
const noScan = async () => { throw new Error("scan should not run"); };
const msg = (text: string, from = 42, chatType = "private") => ({
  update_id: 1,
  message: { message_id: 5, text, from: { id: from, username: "u" }, chat: { id: from, type: chatType } },
});
const cb = (data: string, from = 42) => ({
  update_id: 2,
  callback_query: { id: "q", data, from: { id: from, username: "u" }, message: { message_id: 9, chat: { id: from, type: "private" } } },
});
const sent = () => calls.filter(c => c.method === "sendMessage" || c.method === "editMessageText");
const lastText = () => sent().at(-1)?.body.text as string;

describe("/setup page", () => {
  it("connects the webhook with the derived secret and shows a claim link", async () => {
    const env = fakeEnv();
    const res = await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger);
    const html = await res.text();
    expect(res.status).toBe(200);
    const set = calls.find(c => c.method === "setWebhook")!;
    expect(set.body.url).toBe("https://bot.example.workers.dev/webhook");
    expect(set.body.secret_token).toBe(await deriveWebhookSecret(FAKE_TOKEN));
    expect(set.body.allowed_updates).toEqual(["message", "callback_query", "my_chat_member"]);
    expect(calls.some(c => c.method === "setMyCommands")).toBe(true);
    const code = JSON.parse((await env.PAPER_KV.get(CLAIM_KEY))!).code;
    expect(html).toContain(`https://t.me/test_paper_bot?start=claim_${code}`);
    expect(html).not.toContain(FAKE_TOKEN);
  });

  it("is idempotent: a reload does not call setWebhook again or change the code", async () => {
    const env = fakeEnv();
    await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger);
    const code = JSON.parse((await env.PAPER_KV.get(CLAIM_KEY))!).code;
    calls = [];
    const html = await (await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger)).text();
    expect(calls.some(c => c.method === "setWebhook")).toBe(false);
    expect(html).toContain(code);
    expect(await env.PAPER_KV.get(WEBHOOK_MARKER_KEY)).toBeTruthy();
  });

  it("shows no claim code once the bot has an owner", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42 }));
    const html = await (await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger)).text();
    expect(html).toContain("already has an owner");
    expect(html).not.toContain("claim_");
  });

  it("explains a missing token and a non-https origin", async () => {
    const r1 = await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), fakeEnv({ TELEGRAM_BOT_TOKEN: "" }), logger);
    expect(await r1.text()).toContain("Bot token missing");
    const r2 = await handleSetupPage(new Request("http://localhost:8787/setup"), fakeEnv(), logger);
    expect(r2.status).toBe(400);
    expect(calls.length).toBe(0);
  });
});

describe("claim and onboarding through the webhook handler", () => {
  it("ignores strangers before a claim", async () => {
    const env = fakeEnv();
    await handleTelegramUpdate(env, msg("/scan", 99), logger, noScan);
    expect(sent().length).toBe(0);
  });

  it("/start claim_<code> → owner, then field → delivery → offset → hour → done", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`), logger, noScan);
    expect((await loadSettings(env)).ownerId).toBe(42);
    expect(lastText()).toContain("Step 1/3");

    await handleTelegramUpdate(env, cb("s|p|ml"), logger, noScan);
    expect((await loadSettings(env)).field).toBe("ml");
    expect((await loadTaxonomy(env)).sections["include.ml_core"]).toBeTruthy();
    expect(lastText()).toContain("Step 2/3");

    await handleTelegramUpdate(env, cb("s|d|chat"), logger, noScan);
    expect(lastText()).toContain("Step 3/3");
    expect((await loadSettings(env)).awaiting).toBe("offset");

    await handleTelegramUpdate(env, msg("+3:30"), logger, noScan); // typed offset
    expect((await loadSettings(env)).utcOffsetMinutes).toBe(210);
    expect(lastText()).toContain("UTC+3:30");

    await handleTelegramUpdate(env, cb("s|h|7"), logger, noScan);
    const s = await loadSettings(env);
    expect(s).toMatchObject({ delivery: "chat", hour: 7, onboarded: true });
    expect(lastText()).toContain("All set");
    expect(JSON.stringify(sent().at(-1)!.body.reply_markup)).toContain("s|scan");
  });

  it("a second /start claim from someone else does not take over", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 42), logger, noScan);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 43), logger, noScan);
    expect((await loadSettings(env)).ownerId).toBe(42);
    expect(lastText()).toContain("already has an owner");
  });

  it("buttons from non-owners are refused", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42 }));
    await handleTelegramUpdate(env, cb("s|p|blank", 99), logger, noScan);
    expect((await loadSettings(env)).field).toBeUndefined();
    expect(calls.find(c => c.method === "answerCallbackQuery")?.body.text).toBe("Not authorised.");
  });

  it("after onboarding, changing the preset asks first", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, field: "rf" }));
    await handleTelegramUpdate(env, cb("s|p|blank"), logger, noScan);
    expect((await loadSettings(env)).field).toBe("rf");
    expect(lastText()).toContain("replaces your current topic list");
    await handleTelegramUpdate(env, cb("s|pc|blank"), logger, noScan);
    expect((await loadSettings(env)).field).toBe("blank");
    expect(anchorTermCount(await loadTaxonomy(env))).toBe(0);
  });

  it("Blank: /scan says no topics instead of scanning", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true }));
    await handleTelegramUpdate(env, cb("s|pc|blank"), logger, noScan);
    await handleTelegramUpdate(env, msg("/scan"), logger, noScan);
    expect(lastText()).toContain("No topics yet");
  });

  it("the channel is detected when the owner makes the bot an admin", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "channel" }));
    await handleTelegramUpdate(env, {
      update_id: 3,
      my_chat_member: {
        chat: { id: -1001234567890, type: "channel", title: "Test Channel" },
        from: { id: 42 },
        new_chat_member: { status: "administrator", can_post_messages: true },
      },
    }, logger, noScan);
    expect((await loadSettings(env)).channelId).toBe(-1001234567890);
    expect(lastText()).toContain("Connected to");
    expect(sent().at(-1)!.body.chat_id).toBe(42);
  });

  it("a channel added by someone else is ignored", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42 }));
    await handleTelegramUpdate(env, {
      update_id: 4,
      my_chat_member: {
        chat: { id: -1001234567890, type: "channel", title: "Other" },
        from: { id: 99 },
        new_chat_member: { status: "administrator" },
      },
    }, logger, noScan);
    expect((await loadSettings(env)).channelId).toBeUndefined();
    expect(sent().length).toBe(0);
  });

  it("/export sends the topic file", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true }));
    await handleTelegramUpdate(env, msg("/export"), logger, noScan);
    expect(calls.some(c => c.method === "sendDocument")).toBe(true);
  });
});
