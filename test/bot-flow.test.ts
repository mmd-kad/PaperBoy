// End-to-end through the webhook handler and /setup page, with Telegram mocked.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { handleSetupPage, WEBHOOK_MARKER_KEY } from "../src/handlers/setup";
import { loadSettings, getOrCreateClaimCode, CLAIM_KEY } from "../src/services/settings";
import { loadTaxonomy, anchorTermCount } from "../src/services/taxonomy";
import { deriveWebhookSecret, Logger } from "../src/utils/helpers";
import { fakeEnv, FAKE_TOKEN } from "./fakes";

type Call = { method: string; body: any; url: string; http: string };
let calls: Call[];
let webhookUrl = "";
let fileText = "";

beforeEach(() => {
  calls = [];
  webhookUrl = "";
  fileText = "";
  vi.stubGlobal("fetch", async (url: string, init?: any) => {
    const u = String(url);
    const method = u.split("?")[0].split("/").pop()!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ method, body, url: u, http: init?.method || "GET" });
    if (u.startsWith("https://api.telegram.org/file/")) return new Response(fileText);
    if (method === "getFile") return new Response(JSON.stringify({ ok: true, result: { file_path: "documents/topics.txt" } }));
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
const documents = () => calls.filter(c => c.method === "sendDocument");
const doc = (from = 42) => ({
  update_id: 3,
  message: {
    message_id: 6,
    document: { file_id: "f1", file_name: "topics.txt", mime_type: "text/plain", file_size: 400 },
    from: { id: from, username: "u" },
    chat: { id: from, type: "private" },
  },
});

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

  it("/start claim_<code> → five steps: updates, topics, delivery, schedule, papers → summary", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`), logger, noScan);
    expect((await loadSettings(env)).ownerId).toBe(42);
    // Step 1: no Cloudflare token connected (manual install) → token link + Skip.
    expect(lastText()).toContain("Step 1 of 5 · Updates");
    expect(JSON.stringify(sent().at(-1)!.body.reply_markup)).toContain("dash.cloudflare.com/profile/api-tokens");
    expect(JSON.stringify(sent().at(-1)!.body.reply_markup)).toContain("s|upd|skip");
    expect((await loadSettings(env)).awaiting).toBe("cloudflare_token");

    await handleTelegramUpdate(env, cb("s|upd|skip"), logger, noScan);
    expect((await loadSettings(env)).updateMethod).toBe("notify");
    // Step 2: the template file, then preset buttons.
    expect(documents().length).toBe(1);
    expect(lastText()).toContain("Step 2 of 5 · Your topics");
    expect(lastText()).toContain("send the file back");
    const buttons = JSON.stringify(sent().at(-1)!.body.reply_markup);
    expect(buttons).toContain("s|p|rf");
    expect(buttons).toContain("s|p|ml");
    expect(buttons).toContain("s|p|biomedical");
    expect(buttons).toContain("s|tskip");
    expect(buttons).toContain("s|bk|updates");

    await handleTelegramUpdate(env, cb("s|p|ml"), logger, noScan);
    expect((await loadSettings(env)).field).toBe("ml");
    expect((await loadTaxonomy(env)).sections["include.ml_core"]).toBeTruthy();
    expect(documents().length).toBe(2); // the preset, as an editable .txt
    expect(lastText()).toContain("Step 3 of 5 · Where to send papers");

    await handleTelegramUpdate(env, cb("s|d|chat"), logger, noScan);
    expect(lastText()).toContain("Step 4 of 5 · How often");
    expect(lastText()).toContain("How often");

    await handleTelegramUpdate(env, cb("s|pr|weekly"), logger, noScan);
    expect(lastText()).toContain("Which day");
    await handleTelegramUpdate(env, cb("s|wd|3"), logger, noScan);
    expect(lastText()).toContain("time zone");
    expect((await loadSettings(env)).awaiting).toBe("offset");

    await handleTelegramUpdate(env, msg("+3:30"), logger, noScan); // typed offset
    expect((await loadSettings(env)).utcOffsetMinutes).toBe(210);
    expect(lastText()).toContain("UTC+3:30");

    await handleTelegramUpdate(env, cb("s|h|7"), logger, noScan);
    expect(lastText()).toContain("Step 5 of 5 · Papers per delivery");

    await handleTelegramUpdate(env, cb("s|mx|20"), logger, noScan);
    const s = await loadSettings(env);
    expect(s).toMatchObject({ delivery: "chat", period: "weekly", weekday: 3, hour: 7, maxPapers: 20, onboarded: true, updatesAsked: true, topicsAsked: true });
    expect(s.awaiting).toBeUndefined();
    expect(lastText()).toContain("All set");
    expect(lastText()).toContain("every Wednesday at 07:00 (UTC+3:30)");
    expect(lastText()).toContain("tell me only");
    expect(lastText()).toContain("up to 20");
    const summary = JSON.stringify(sent().at(-1)!.body.reply_markup);
    expect(summary).toContain("s|scan");
    expect(summary).toContain("s|m|menu");

    await handleTelegramUpdate(env, cb("s|m|menu"), logger, noScan);
    expect(lastText()).toContain("Settings");
    expect(JSON.stringify(sent().at(-1)!.body.reply_markup)).toContain("s|m|max");
  });

  it("step 1 with a connected token: keep one-tap updates", async () => {
    const env: any = { ...fakeEnv(), OWNER_ID: "42", CF_API_TOKEN: "cf" + "K".repeat(38), CF_ACCOUNT_ID: "a".repeat(32), CF_SCRIPT_NAME: "paperboy" };
    await handleTelegramUpdate(env, msg("/start"), logger, noScan);
    expect(lastText()).toContain("Keep one-tap updates on?");
    expect(JSON.stringify(sent().at(-1)!.body.reply_markup)).toContain("s|upd|keep");
    await handleTelegramUpdate(env, cb("s|upd|keep"), logger, noScan);
    expect((await loadSettings(env)).updateMethod).toBe("cloudflare");
    expect(lastText()).toContain("Step 2 of 5 · Your topics");
    expect(calls.some(c => c.url.includes("api.cloudflare.com"))).toBe(false);
  });

  it("step 1 with a connected token: no → the secret is deleted and only notifications remain", async () => {
    const env: any = { ...fakeEnv(), OWNER_ID: "42", CF_API_TOKEN: "cf" + "K".repeat(38), CF_ACCOUNT_ID: "a".repeat(32), CF_SCRIPT_NAME: "paperboy" };
    await handleTelegramUpdate(env, msg("/start"), logger, noScan);
    await handleTelegramUpdate(env, cb("s|upd|drop"), logger, noScan);
    const del = calls.find(c => c.url.includes("api.cloudflare.com"));
    expect(del?.http).toBe("DELETE");
    expect(del?.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/workers/scripts/paperboy/secrets/CF_API_TOKEN`);
    expect((await loadSettings(env)).updateMethod).toBe("notify");
    expect(sent().some(c => String(c.body.text).includes("forgot the Cloudflare token"))).toBe(true);
    expect(lastText()).toContain("Step 2 of 5 · Your topics");
  });

  it("step 2: sending the topics .txt back imports it and moves on", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: false, updatesAsked: true }));
    fileText = ["[include.keywords]", "antenna arrays", "metamaterials", "", "[exclude]", "patent", ""].join("\n");
    await handleTelegramUpdate(env, doc(), logger, noScan);
    const s = await loadSettings(env);
    expect(s).toMatchObject({ field: "custom", topicsAsked: true });
    expect(anchorTermCount(await loadTaxonomy(env))).toBeGreaterThan(0);
    expect(sent().some(c => String(c.body.text).includes("2 keywords"))).toBe(true);
    expect(lastText()).toContain("Step 3 of 5 · Where to send papers");
  });

  it("step 2: Skip leaves an empty list; Back goes to the previous step", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: false, updatesAsked: true }));
    await handleTelegramUpdate(env, cb("s|tskip"), logger, noScan);
    expect((await loadSettings(env)).field).toBe("blank");
    expect(anchorTermCount(await loadTaxonomy(env))).toBe(0);
    expect(lastText()).toContain("Step 3 of 5 · Where to send papers");
    await handleTelegramUpdate(env, cb("s|bk|topics"), logger, noScan);
    expect(lastText()).toContain("Step 2 of 5 · Your topics");
    expect((await loadSettings(env)).topicsAsked).toBeUndefined();
    await handleTelegramUpdate(env, cb("s|bk|updates"), logger, noScan);
    expect(lastText()).toContain("Step 1 of 5 · Updates");
    expect((await loadSettings(env)).updatesAsked).toBeUndefined();
  });

  it("a second /start claim from someone else does not take over", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 42), logger, noScan);
    const before = calls.length;
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 43), logger, noScan);
    expect((await loadSettings(env)).ownerId).toBe(42);
    // The stranger gets no answer at all.
    expect(calls.slice(before)).toEqual([]);
  });

  it("buttons from non-owners are refused", async () => {
    const env = fakeEnv();
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42 }));
    await handleTelegramUpdate(env, cb("s|p|blank", 99), logger, noScan);
    expect((await loadSettings(env)).field).toBeUndefined();
    expect(calls).toEqual([]);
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

describe("owner-only bot", () => {
  const owned = async (extra: Record<string, string> = {}) => {
    const env: any = { ...fakeEnv(), ...extra };
    await env.PAPER_KV.put("config:settings", JSON.stringify({ ownerId: 42, onboarded: true, delivery: "chat", field: "rf" }));
    return env;
  };

  it("strangers get zero Telegram calls for messages, commands, claim links and buttons", async () => {
    const env = await owned();
    for (const u of [msg("hello", 99), msg("/start", 99), msg("/help", 99), msg("/settings", 99), msg("/start claim_abc", 99), msg("/scan", 99), cb("s|scan", 99), cb("u|go", 99)]) {
      await handleTelegramUpdate(env, u, logger, noScan);
    }
    expect(calls).toEqual([]);
  });

  it("a group message from a stranger is ignored; so is one from the owner in a group", async () => {
    const env = await owned();
    await handleTelegramUpdate(env, msg("/help", 99, "group"), logger, noScan);
    await handleTelegramUpdate(env, msg("/help", 42, "supergroup"), logger, noScan);
    expect(calls).toEqual([]);
  });

  it("the owner still gets answers", async () => {
    const env = await owned();
    await handleTelegramUpdate(env, msg("/help", 42), logger, noScan);
    expect(lastText()).toContain("Paperboy");
  });

  it("OWNER_ID set: owner works without a claim, strangers are ignored, claim codes are disabled", async () => {
    const env: any = { ...fakeEnv(), OWNER_ID: "777" };
    await handleTelegramUpdate(env, msg("/start", 99), logger, noScan);
    expect(calls).toEqual([]);
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 99), logger, noScan);
    expect(calls).toEqual([]);
    expect((await loadSettings(env)).ownerId).toBeUndefined();
    await handleTelegramUpdate(env, msg("/start", 777), logger, noScan);
    expect(sent().some(c => String(c.body.text).includes("locked to your Telegram ID"))).toBe(true);
    expect(lastText()).toContain("Step 1 of 5 · Updates");
    expect((await loadSettings(env)).onboarded).toBe(false);
  });

  it("OWNER_ID wins over an older claimed owner in storage", async () => {
    const env = await owned({ OWNER_ID: "777" });
    await handleTelegramUpdate(env, msg("/help", 42), logger, noScan);
    expect(calls).toEqual([]);
    await handleTelegramUpdate(env, msg("/help", 777), logger, noScan);
    expect(lastText()).toContain("Paperboy");
  });

  it("empty, placeholder or non-numeric OWNER_ID counts as unset", async () => {
    for (const v of ["", "none", "optional", " ", "12ab", "-5", "0"]) {
      calls = [];
      const env: any = { ...fakeEnv(), OWNER_ID: v };
      const res = await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger);
      const html = await res.text();
      expect(html).toContain("start=claim_");
    }
  });

  it("/setup with OWNER_ID shows the locked page and no claim code", async () => {
    const env: any = { ...fakeEnv(), OWNER_ID: "777" };
    const res = await handleSetupPage(new Request("https://bot.example.workers.dev/setup"), env, logger);
    const html = await res.text();
    expect(html).toContain("Locked to your Telegram ID");
    expect(html).not.toContain("claim_");
    expect(await env.PAPER_KV.get(CLAIM_KEY)).toBeNull();
  });

  it("after a claim, the welcome shows the owner's ID and the OWNER_ID hint", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    await handleTelegramUpdate(env, msg(`/start claim_${code}`, 4242), logger, noScan);
    const welcome = sent().find(c => String(c.body.text).includes("Welcome to Paperboy"))!;
    expect(welcome.body.text).toContain("<code>4242</code>");
    expect(welcome.body.text).toContain("OWNER_ID");
  });

  it("/settings shows the owner ID", async () => {
    const env = await owned();
    await handleTelegramUpdate(env, msg("/settings", 42), logger, noScan);
    expect(lastText()).toContain("<code>42</code>");
  });
});
