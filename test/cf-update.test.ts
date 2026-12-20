// Updates through the Cloudflare API: token link, Worker discovery, the upload
// request, cron safety, integrity checks, the paste flow and the notify-only default.
// Tokens are obviously fake and built at runtime.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  cloudflareTokenUrl,
  scriptNameFromOrigin,
  buildUploadMetadata,
  applyCloudflareUpdate,
  loadCfConnection,
  CF_KEY,
} from "../src/services/cf_update";
import { parseVersionInfo, redactSecrets, sha256Hex, UPDATE_PENDING_KEY } from "../src/services/update";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { saveSettings, loadSettings, ORIGIN_KEY } from "../src/services/settings";
import { VERSION } from "../src/version";
import { Logger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";

const CF_TOKEN = "cf" + "Z".repeat(38);
const ACCOUNT = "a".repeat(32);
const logger = new Logger("error");
const noScan = async () => {
  throw new Error("scan should not run");
};
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
function bump(v: string): string {
  const [a, b, c] = v.split(".").map(Number);
  return `${a}.${b}.${c + 1}`;
}
const NEXT = bump(VERSION);

interface World {
  telegram: Array<{ method: string; body: any }>;
  cf: Array<{ method: string; path: string; auth: string; form?: FormData; body?: any }>;
  seq: string[];
  tamper: boolean;
  scriptName: string;
  schedulesAfter: Array<{ cron: string }>;
  putStatus: number;
}

const WORKER = "export default { fetch() { return new Response('new'); } };\n" + "// pad\n".repeat(20);

function install(world: World) {
  const versionText = JSON.stringify({
    version: NEXT,
    notes: ["Faster scans"],
    bundle: "update/bundle.json",
    sha256: "0".repeat(64),
    worker: "update/worker.js",
    worker_sha256: sha256(WORKER),
    main_module: "worker.js",
    compatibility_date: "2024-11-01",
    compatibility_flags: ["nodejs_compat"],
  });
  const json = (d: any, status = 200) => new Response(typeof d === "string" ? d : JSON.stringify(d), { status });
  vi.stubGlobal("fetch", async (input: string, init?: any) => {
    const url = new URL(String(input));
    const method = init?.method || "GET";
    if (url.hostname === "api.telegram.org") {
      const m = url.pathname.split("/").pop()!;
      world.telegram.push({ method: m, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      world.seq.push("tg:" + m);
      return json({ ok: true, result: m === "sendMessage" ? { message_id: 1 } : true });
    }
    if (url.hostname === "raw.githubusercontent.com") {
      expect(url.pathname.startsWith("/mmd-kad/Paper-Boy/main/")).toBe(true);
      if (url.pathname.endsWith("/update/version.json")) return json(versionText);
      if (url.pathname.endsWith("/update/worker.js")) return json(world.tamper ? WORKER + "evil()" : WORKER);
      return json("nope", 404);
    }
    if (url.hostname === "api.cloudflare.com") {
      const auth = String(init?.headers?.Authorization || "");
      const path = url.pathname.replace("/client/v4", "");
      world.cf.push({ method, path, auth, form: init?.body instanceof FormData ? init.body : undefined, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      world.seq.push("cf:" + method + " " + path);
      if (auth !== `Bearer ${CF_TOKEN}`) return json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, 401);
      const base = `/accounts/${ACCOUNT}/workers/scripts/${world.scriptName}`;
      if (path === "/accounts") return json({ success: true, result: [{ id: ACCOUNT, name: "Me" }] });
      if (path === `${base}/settings`)
        return json({
          success: true,
          result: {
            bindings: [
              { type: "kv_namespace", name: "PAPER_KV", namespace_id: "k" },
              { type: "secret_text", name: "TELEGRAM_BOT_TOKEN" },
              { type: "plain_text", name: "LOG_LEVEL", text: "info" },
            ],
            compatibility_date: "2024-11-01",
            observability: { enabled: true },
          },
        });
      if (path === `/accounts/${ACCOUNT}/workers/scripts`) return json({ success: true, result: [{ id: world.scriptName }] });
      if (path.endsWith("/settings")) return json({ success: false, errors: [{ code: 10007, message: "not found" }] }, 404);
      if (path === `${base}/schedules` && method === "GET") {
        const before = world.cf.filter(c => c.method === "PUT" && c.path === base).length === 0;
        return json({ success: true, result: { schedules: before ? [{ cron: "0,30 * * * *" }] : world.schedulesAfter } });
      }
      if (path === `${base}/schedules` && method === "PUT") return json({ success: true, result: { schedules: [] } });
      if (path === base && method === "PUT") return json({ success: world.putStatus === 200, result: {} }, world.putStatus);
      return json({ success: false }, 404);
    }
    throw new Error("unexpected fetch " + url);
  });
}

let world: World;
let env: any;
beforeEach(async () => {
  world = { telegram: [], cf: [], seq: [], tamper: false, scriptName: "paperboy", schedulesAfter: [{ cron: "0,30 * * * *" }], putStatus: 200 };
  env = fakeEnv();
  await saveSettings(env, { ownerId: 42, onboarded: true, delivery: "chat" });
  await env.PAPER_KV.put(ORIGIN_KEY, "https://paperboy.someone.workers.dev");
  install(world);
});
afterEach(() => vi.unstubAllGlobals());

const msg = (text: string, from = 42, id = 5) => ({ update_id: 1, message: { message_id: id, text, from: { id: from, username: "u" }, chat: { id: from, type: "private" } } });
const cb = (data: string, from = 42) => ({
  update_id: 2,
  callback_query: { id: "q", data, from: { id: from, username: "u" }, message: { message_id: 9, chat: { id: from, type: "private" } } },
});
const texts = () => world.telegram.filter(c => c.method === "sendMessage" || c.method === "editMessageText").map(c => String(c.body.text));
const connect = () => env.PAPER_KV.put(CF_KEY, JSON.stringify({ token: CF_TOKEN, accountId: ACCOUNT, scriptName: "paperboy" }));

describe("pure helpers", () => {
  it("token link is Cloudflare's documented user-token template (Workers Scripts: Edit + Account Settings: Read)", () => {
    const u = new URL(cloudflareTokenUrl());
    expect(u.origin + u.pathname).toBe("https://dash.cloudflare.com/profile/api-tokens");
    expect(JSON.parse(u.searchParams.get("permissionGroupKeys")!)).toEqual([
      { key: "workers_scripts", type: "edit" },
      { key: "account_settings", type: "read" },
    ]);
    expect(u.searchParams.get("accountId")).toBe("*");
    expect(u.searchParams.get("zoneId")).toBe("all");
    expect(u.searchParams.get("name")).toBe("Paperboy");
  });
  it("the install link also asks for Workers KV Storage: Edit", () => {
    const u = new URL(cloudflareTokenUrl("install"));
    expect(JSON.parse(u.searchParams.get("permissionGroupKeys")!)).toEqual([
      { key: "workers_scripts", type: "edit" },
      { key: "workers_kv_storage", type: "edit" },
      { key: "account_settings", type: "read" },
    ]);
  });

  it("finds the Worker name from its workers.dev address only", () => {
    expect(scriptNameFromOrigin("https://paperboy.someone.workers.dev")).toBe("paperboy");
    expect(scriptNameFromOrigin("https://bot.example.com")).toBeNull();
    expect(scriptNameFromOrigin(null)).toBeNull();
  });

  it("upload metadata inherits every existing binding and keeps observability", () => {
    const info = parseVersionInfo({
      version: "9.9.9", bundle: "update/bundle.json", sha256: "0".repeat(64),
      worker: "update/worker.js", worker_sha256: "1".repeat(64), compatibility_date: "2024-11-01", compatibility_flags: ["nodejs_compat"],
    })!;
    const meta = buildUploadMetadata(info, { bindings: [{ type: "kv_namespace", name: "PAPER_KV" }, { type: "secret_text", name: "OWNER_ID" }], observability: { enabled: true } });
    expect(meta.bindings).toEqual([
      { type: "inherit", name: "PAPER_KV", version_id: "latest" },
      { type: "inherit", name: "OWNER_ID", version_id: "latest" },
    ]);
    expect(meta.main_module).toBe("worker.js");
    expect(meta.compatibility_flags).toEqual(["nodejs_compat"]);
    expect(meta.observability).toEqual({ enabled: true });
    const placed = buildUploadMetadata(info, { bindings: [], placement: { mode: "smart" }, logpush: false });
    expect(placed.placement).toEqual({ mode: "smart" });
    expect(placed.logpush).toBe(false);
  });

  it("a 1.1.0-style version.json without a worker still parses (GitHub method)", () => {
    const info = parseVersionInfo({ version: "1.1.0", bundle: "update/bundle.json", sha256: "0".repeat(64) })!;
    expect(info.worker).toBeUndefined();
  });

  it("long opaque keys are redacted from logs", () => {
    expect(redactSecrets(`token ${CF_TOKEN} here`)).not.toContain(CF_TOKEN);
  });

  it("hashing a 220 KiB worker is cheap", async () => {
    const big = new Uint8Array(225 * 1024).fill(97);
    const t0 = performance.now();
    await sha256Hex(big);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(50); // typically ~1 ms here
  });
});

describe("applyCloudflareUpdate", () => {
  it("uploads the verified worker with inherited bindings and keeps crons", async () => {
    await connect();
    const r = await applyCloudflareUpdate(env, (await loadCfConnection(env))!);
    expect(r).toEqual({ ok: true, version: NEXT, restoredCrons: false });
    const put = world.cf.find(c => c.method === "PUT" && c.path.endsWith("/scripts/paperboy"))!;
    const meta = JSON.parse(await (put.form!.get("metadata") as Blob).text());
    expect(meta.bindings.map((b: any) => b.name)).toEqual(["PAPER_KV", "TELEGRAM_BOT_TOKEN", "LOG_LEVEL"]);
    expect(meta.bindings.every((b: any) => b.type === "inherit" && b.version_id === "latest")).toBe(true);
    const mod = put.form!.get("worker.js") as File;
    expect(mod.type).toBe("application/javascript+module");
    expect(await mod.text()).toBe(WORKER);
    expect(world.cf.length).toBeLessThanOrEqual(6);
  });

  it("puts the cron triggers back if the upload cleared them", async () => {
    await connect();
    world.schedulesAfter = [];
    const r = await applyCloudflareUpdate(env, (await loadCfConnection(env))!);
    expect(r).toMatchObject({ ok: true, restoredCrons: true });
    const restore = world.cf.find(c => c.method === "PUT" && c.path.endsWith("/schedules"))!;
    expect(restore.body).toEqual([{ cron: "0,30 * * * *" }]);
  });

  it("a tampered worker is refused before any Cloudflare call", async () => {
    await connect();
    world.tamper = true;
    const r = await applyCloudflareUpdate(env, (await loadCfConnection(env))!);
    expect(r).toMatchObject({ ok: false, code: "hash_mismatch" });
    expect(world.cf.length).toBe(0);
  });

  it("a revoked key reports bad_token and uploads nothing", async () => {
    await env.PAPER_KV.put(CF_KEY, JSON.stringify({ token: "cf" + "Q".repeat(38), accountId: ACCOUNT, scriptName: "paperboy" }));
    const r = await applyCloudflareUpdate(env, (await loadCfConnection(env))!);
    expect(r).toMatchObject({ ok: false, code: "bad_token" });
    expect(world.cf.some(c => c.method === "PUT")).toBe(false);
  });

  it("refuses a Worker that is not this bot (no PAPER_KV)", async () => {
    await env.PAPER_KV.put(CF_KEY, JSON.stringify({ token: CF_TOKEN, accountId: ACCOUNT, scriptName: "other" }));
    const r = await applyCloudflareUpdate(env, (await loadCfConnection(env))!);
    expect(r.ok).toBe(false);
    expect(world.cf.some(c => c.method === "PUT")).toBe(false);
  });
});

describe("through the bot", () => {
  it("default is notify-only: the update notice offers manual steps, not Update now", async () => {
    await handleTelegramUpdate(env, msg("/update"), logger, noScan);
    const shown = world.telegram.find(c => c.method === "sendMessage")!;
    expect(shown.body.text).toContain(`Paperboy ${NEXT} is available`);
    const kb = JSON.stringify(shown.body.reply_markup);
    expect(kb).toContain("u|manual");
    expect(kb).toContain("u|m");
    expect(kb).not.toContain("u|go");
    await handleTelegramUpdate(env, cb("u|manual"), logger, noScan);
    expect(texts().at(-1)).toContain("Edit code");
    expect(texts().at(-1)).toContain("github.com/mmd-kad/Paper-Boy/blob/main/update/worker.js");
  });

  it("choose Cloudflare key → paste → message deleted first, key stored, never echoed, update uploaded", async () => {
    await handleTelegramUpdate(env, cb("u|m|cloudflare"), logger, noScan);
    expect((await loadSettings(env)).awaiting).toBe("cloudflare_token");
    expect(texts().at(-1)).toContain("Create a Cloudflare key");
    await handleTelegramUpdate(env, msg(CF_TOKEN, 42, 321), logger, noScan);
    const firstCf = world.seq.findIndex(s => s.startsWith("cf:"));
    expect(world.seq.indexOf("tg:deleteMessage")).toBeLessThan(firstCf);
    expect(world.telegram.find(c => c.method === "deleteMessage")!.body.message_id).toBe(321);
    const conn = (await loadCfConnection(env))!;
    expect(conn).toMatchObject({ accountId: ACCOUNT, scriptName: "paperboy", source: "kv" });
    const s = await loadSettings(env);
    expect(s.updateMethod).toBe("cloudflare");
    expect(s.awaiting).toBeUndefined();
    expect(JSON.stringify(world.telegram)).not.toContain(CF_TOKEN);
    expect(world.cf.some(c => c.method === "PUT" && c.path.endsWith("/scripts/paperboy"))).toBe(true);
    expect(texts().some(t => t.includes(`Version ${NEXT} is installed`))).toBe(true);
    expect(JSON.parse((await env.PAPER_KV.get(UPDATE_PENDING_KEY))!).method).toBe("cloudflare");
  });

  it("first run: pasting the key in the optional updates step connects it and finishes setup", async () => {
    await saveSettings(env, { ownerId: 42, onboarded: false, field: "rf", delivery: "chat", utcOffsetMinutes: 0, hour: 7, awaiting: "cloudflare_token" });
    await handleTelegramUpdate(env, msg(CF_TOKEN, 42, 77), logger, noScan);
    expect(world.telegram.find(c => c.method === "deleteMessage")!.body.message_id).toBe(77);
    expect((await loadCfConnection(env))!.scriptName).toBe("paperboy");
    const s = await loadSettings(env);
    expect(s).toMatchObject({ onboarded: true, updatesAsked: true, updateMethod: "cloudflare" });
    expect(texts().some(t => t.includes("All set"))).toBe(true);
    expect(JSON.stringify(world.telegram)).not.toContain(CF_TOKEN);
  });

  it("a wrong key is deleted and not stored", async () => {
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "cloudflare_token" });
    await handleTelegramUpdate(env, msg("cf" + "Q".repeat(38), 42, 99), logger, noScan);
    expect(world.telegram.find(c => c.method === "deleteMessage")!.body.message_id).toBe(99);
    expect(await env.PAPER_KV.get(CF_KEY)).toBeNull();
    expect(texts().at(-1)).toContain("didn't accept");
  });

  it("custom domain: the owner picks the Worker with a button", async () => {
    await env.PAPER_KV.put(ORIGIN_KEY, "https://bot.example.com");
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "cloudflare_token" });
    await handleTelegramUpdate(env, msg(CF_TOKEN), logger, noScan);
    const pick = world.telegram.filter(c => c.method === "sendMessage").pop()!;
    expect(pick.body.text).toContain("Which Worker");
    await handleTelegramUpdate(env, cb("u|cfw|0"), logger, noScan);
    expect((await loadCfConnection(env))!.scriptName).toBe("paperboy");
  });

  it("once a key is saved, Update now is a single tap with no questions", async () => {
    await connect();
    await saveSettings(env, { ownerId: 42, onboarded: true, updateMethod: "cloudflare" });
    await handleTelegramUpdate(env, msg("/update"), logger, noScan);
    expect(JSON.stringify(world.telegram.at(-1)!.body.reply_markup)).toContain("u|go");
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    expect(world.cf.some(c => c.method === "PUT" && c.path.endsWith("/scripts/paperboy"))).toBe(true);
    expect((await loadSettings(env)).awaiting).toBeUndefined();
    expect(texts().some(t => t.includes("paste"))).toBe(false);
  });

  it("strangers can't choose a method or press Update now", async () => {
    await connect();
    await handleTelegramUpdate(env, cb("u|m|cloudflare", 999), logger, noScan);
    await handleTelegramUpdate(env, cb("u|go", 999), logger, noScan);
    expect(world.telegram).toEqual([]);
    expect(world.cf).toEqual([]);
  });

  it("Disconnect removes the key and falls back to notify-only", async () => {
    await connect();
    await saveSettings(env, { ownerId: 42, onboarded: true, updateMethod: "cloudflare" });
    await handleTelegramUpdate(env, cb("u|cfdisconnect"), logger, noScan);
    expect(await env.PAPER_KV.get(CF_KEY)).toBeNull();
    expect((await loadSettings(env)).updateMethod).toBe("notify");
  });
});
