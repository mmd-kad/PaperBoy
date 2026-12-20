// The installer Worker: the form, validation, the whole install sequence against
// mocked Cloudflare/Telegram/GitHub, account picking, name collisions, repair,
// retries and the no-token-in-any-response rule. Tokens are fake, built at runtime.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { installer, pageHtml, toJson, resetAttempts, SOURCE_URL } from "../installer/src/app";
import { runInstaller, parseInstallerForm, InstallerInput } from "../installer/src/flow";
import { deriveWebhookSecret } from "../src/utils/helpers";
import { ALLOWED_UPDATES, BOT_COMMANDS } from "../src/bot_wiring";
import { redeemClaim } from "../src/services/settings";
import { fakeEnv } from "./fakes";

const BOT_TOKEN = "123456789:" + "A".repeat(35);
const CF_TOKEN = "cf" + "T".repeat(38);
const ACCT_A = "a".repeat(32);
const ACCT_B = "b".repeat(32);
const NS = "c".repeat(32);
const WORKER = "export default { fetch() { return new Response('bot'); } };\n" + "// pad\n".repeat(30);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface World {
  seq: string[];
  cf: Array<{ method: string; path: string; body: any; form?: FormData }>;
  tg: Array<{ method: string; body: any }>;
  accounts: Array<{ id: string; name: string }>;
  subdomain: string | null;
  existing: "none" | "paperboy" | "other";
  existingOwnerLock?: boolean;
  namespaces: Array<{ id: string; title: string }>;
  tamper: boolean;
  webhookFails: number;
  putStatus: number;
}

const input = (extra: Partial<InstallerInput> = {}): InstallerInput => ({
  botToken: BOT_TOKEN,
  cfToken: CF_TOKEN,
  ownerId: "424242",
  name: "paperboy",
  repair: false,
  ...extra,
});

let world: World;
beforeEach(() => {
  resetAttempts();
  world = {
    seq: [],
    cf: [],
    tg: [],
    accounts: [{ id: ACCT_A, name: "Me" }],
    subdomain: "someone",
    existing: "none",
    namespaces: [],
    tamper: false,
    webhookFails: 0,
    putStatus: 200,
  };
  const json = (d: any, status = 200) => new Response(typeof d === "string" ? d : JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", async (raw: string, init?: any) => {
    const url = new URL(String(raw));
    const method = init?.method || "GET";
    if (url.hostname === "api.telegram.org") {
      const m = url.pathname.split("/").pop()!;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      world.tg.push({ method: m, body });
      world.seq.push("tg:" + m);
      if (m === "getMe") return json({ ok: true, result: { id: 1, username: "my_paper_bot" } });
      if (m === "setWebhook" && world.webhookFails > 0) {
        world.webhookFails--;
        return json({ ok: false, description: "Bad Request: bad webhook: Failed to resolve host" }, 400);
      }
      return json({ ok: true, result: true });
    }
    if (url.hostname === "raw.githubusercontent.com") {
      world.seq.push("gh:" + url.pathname);
      if (url.pathname.endsWith("/update/version.json"))
        return json({
          version: "9.9.9",
          notes: [],
          bundle: "update/bundle.json",
          sha256: "0".repeat(64),
          worker: "update/worker.js",
          worker_sha256: sha256(WORKER),
          main_module: "worker.js",
          compatibility_date: "2024-11-01",
          compatibility_flags: [],
        });
      if (url.pathname.endsWith("/update/worker.js")) return new Response(world.tamper ? WORKER + "evil()" : WORKER);
      return json("nope", 404);
    }
    if (url.hostname === "api.cloudflare.com") {
      const path = url.pathname.replace("/client/v4", "");
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      world.cf.push({ method, path, body, form: init?.body instanceof FormData ? init.body : undefined });
      world.seq.push(`cf:${method} ${path}`);
      if (String(init?.headers?.Authorization || "") !== `Bearer ${CF_TOKEN}`) return json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, 401);
      if (path === "/user/tokens/verify") return json({ success: true, result: { status: "active" } });
      if (path === "/accounts") return json({ success: true, result: world.accounts });
      const acct = path.split("/")[2];
      if (path === `/accounts/${acct}/workers/subdomain`)
        return world.subdomain ? json({ success: true, result: { subdomain: world.subdomain } }) : json({ success: false, errors: [{ code: 10007, message: "not found" }] }, 404);
      if (/\/workers\/scripts\/[^/]+\/settings$/.test(path)) {
        if (world.existing === "none") return json({ success: false, errors: [{ code: 10007, message: "not found" }] }, 404);
        const bindings =
          world.existing === "paperboy"
            ? [
                { type: "kv_namespace", name: "PAPER_KV", namespace_id: NS },
                { type: "secret_text", name: "TELEGRAM_BOT_TOKEN" },
                { type: "secret_text", name: "TELEGRAM_WEBHOOK_SECRET" },
                { type: "plain_text", name: "MY_VAR", text: "keep" },
                ...(world.existingOwnerLock ? [{ type: "secret_text", name: "OWNER_ID" }] : []),
              ]
            : [{ type: "plain_text", name: "SOMETHING", text: "x" }];
        return json({ success: true, result: { bindings } });
      }
      if (path === `/accounts/${acct}/storage/kv/namespaces` && method === "GET") return json({ success: true, result: world.namespaces });
      if (path === `/accounts/${acct}/storage/kv/namespaces` && method === "POST") {
        world.namespaces.push({ id: NS, title: body.title });
        return json({ success: true, result: { id: NS, title: body.title } });
      }
      if (/\/storage\/kv\/namespaces\/[^/]+\/bulk$/.test(path)) return json({ success: true, result: { unsuccessful_keys: [] } });
      if (/\/workers\/scripts\/[^/]+$/.test(path) && method === "PUT") {
        if (world.putStatus !== 200) return json({ success: false, errors: [{ code: 10000, message: "no" }] }, world.putStatus);
        world.existing = "paperboy";
        return json({ success: true, result: {} });
      }
      if (path.endsWith("/subdomain") && method === "POST") return json({ success: true, result: { enabled: true } });
      if (path.endsWith("/schedules") && method === "PUT") return json({ success: true, result: { schedules: body } });
      return json({ success: false, errors: [{ code: 7000, message: "no route" }] }, 404);
    }
    throw new Error("unexpected fetch " + url);
  });
});
afterEach(() => vi.unstubAllGlobals());

const cfCall = (method: string, suffix: string) => world.cf.find(c => c.method === method && c.path.endsWith(suffix));
async function uploadMeta(): Promise<any> {
  const put = world.cf.find(c => c.method === "PUT" && /\/workers\/scripts\/paperboy$/.test(c.path))!;
  return JSON.parse(await (put.form!.get("metadata") as Blob).text());
}

describe("installer page", () => {
  it("renders the form with hints, the token link and the privacy note", async () => {
    const res = await installer.fetch(new Request("https://paperboy-install.example.workers.dev/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const s of ["Install Paperboy", "bot_token", "owner_id", "cf_token", "@BotFather", "@userinfobot", "Continue to summary", "Create Token", "stores nothing", "My Profile → API Tokens", SOURCE_URL, "workers_kv_storage"])
      expect(html).toContain(s);
    expect(html).toContain('name="name"');
    expect(html).not.toContain("console.log");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("404 elsewhere; HEAD ok", async () => {
    expect((await installer.fetch(new Request("https://x.example/nope"))).status).toBe(404);
    expect((await installer.fetch(new Request("https://x.example/", { method: "HEAD" }))).status).toBe(200);
  });
});

describe("form validation", () => {
  const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  const good = { bot_token: BOT_TOKEN, owner_id: "424242", cf_token: CF_TOKEN };
  it("accepts the good form, defaults the name", () => {
    const r = parseInstallerForm(form(good));
    expect(r.ok && r.input).toMatchObject({ name: "paperboy", ownerId: "424242", repair: false });
  });
  it.each([
    [{ bot_token: "nope" }, "bad_input_bot"],
    [{ owner_id: "@me" }, "bad_input_owner"],
    [{ cf_token: "short" }, "bad_input_cf"],
    [{ name: "My Bot!" }, "bad_input_name"],
    [{ name: "-paperboy" }, "bad_input_name"],
    [{ account_id: "zz" }, "bad_account"],
  ])("rejects %o", (patch, code) => {
    expect(parseInstallerForm(form({ ...good, ...patch }))).toEqual({ ok: false, code });
  });
  it("Telegram user ID is optional", () => {
    const r = parseInstallerForm(form({ ...good, owner_id: "" }));
    expect(r.ok && r.input.ownerId).toBe("");
  });
  it("lowercases the name", () => {
    const r = parseInstallerForm(form({ ...good, name: "PaperBoy-2" }));
    expect(r.ok && r.input.name).toBe("paperboy-2");
  });
});

describe("install sequence", () => {
  it("full install: order, KV create, upload metadata, subdomain, cron, webhook, commands", async () => {
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "done", botUsername: "my_paper_bot", workerUrl: "https://paperboy.someone.workers.dev", version: "9.9.9", repaired: false, warnings: [] });

    expect(world.seq).toEqual([
      "tg:getMe",
      "cf:GET /user/tokens/verify",
      "cf:GET /accounts",
      `cf:GET /accounts/${ACCT_A}/workers/subdomain`,
      `cf:GET /accounts/${ACCT_A}/workers/scripts/paperboy/settings`,
      `cf:GET /accounts/${ACCT_A}/storage/kv/namespaces`,
      `cf:POST /accounts/${ACCT_A}/storage/kv/namespaces`,
      "gh:/mmd-kad/Paper-Boy/main/update/version.json",
      "gh:/mmd-kad/Paper-Boy/main/update/worker.js",
      `cf:PUT /accounts/${ACCT_A}/workers/scripts/paperboy`,
      `cf:POST /accounts/${ACCT_A}/workers/scripts/paperboy/subdomain`,
      `cf:PUT /accounts/${ACCT_A}/workers/scripts/paperboy/schedules`,
      "tg:setWebhook",
      "tg:setMyCommands",
      `cf:PUT /accounts/${ACCT_A}/storage/kv/namespaces/${NS}/bulk`,
    ]);
    expect(world.seq.length).toBeLessThanOrEqual(50);
    expect(cfCall("POST", "/storage/kv/namespaces")!.body).toEqual({ title: "paperboy-paperboy" });

    const meta = await uploadMeta();
    expect(meta.main_module).toBe("worker.js");
    expect(meta.compatibility_date).toBe("2024-11-01");
    const byName = Object.fromEntries(meta.bindings.map((b: any) => [b.name, b]));
    expect(byName.PAPER_KV).toEqual({ type: "kv_namespace", name: "PAPER_KV", namespace_id: NS });
    expect(byName.TELEGRAM_BOT_TOKEN).toEqual({ type: "secret_text", name: "TELEGRAM_BOT_TOKEN", text: BOT_TOKEN });
    expect(byName.CF_API_TOKEN).toEqual({ type: "secret_text", name: "CF_API_TOKEN", text: CF_TOKEN });
    expect(byName.OWNER_ID).toEqual({ type: "secret_text", name: "OWNER_ID", text: "424242" });
    expect(byName.CF_ACCOUNT_ID).toEqual({ type: "plain_text", name: "CF_ACCOUNT_ID", text: ACCT_A });
    expect(byName.CF_SCRIPT_NAME).toEqual({ type: "plain_text", name: "CF_SCRIPT_NAME", text: "paperboy" });

    expect(cfCall("POST", "/subdomain")!.body).toEqual({ enabled: true });
    expect(cfCall("PUT", "/schedules")!.body).toEqual([{ cron: "0,30 * * * *" }]);

    const hook = world.tg.find(c => c.method === "setWebhook")!;
    expect(hook.body.url).toBe("https://paperboy.someone.workers.dev/webhook");
    expect(hook.body.secret_token).toBe(await deriveWebhookSecret(BOT_TOKEN));
    expect(hook.body.allowed_updates).toEqual(ALLOWED_UPDATES);
    expect(world.tg.find(c => c.method === "setMyCommands")!.body.commands).toEqual(BOT_COMMANDS);

    const bulk = cfCall("PUT", "/bulk")!.body as Array<{ key: string; value: string }>;
    expect(Object.fromEntries(bulk.map(k => [k.key, k.value]))).toMatchObject({
      "setup:origin": "https://paperboy.someone.workers.dev",
      "setup:schedule": "0,30 * * * *",
    });
    expect(bulk.find(k => k.key === "setup:webhook")!.value).toMatch(/^[0-9a-f]{32}$/);
  });

  it("reuses an existing namespace with the right title", async () => {
    world.namespaces = [{ id: NS, title: "paperboy-paperboy" }];
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect(r.kind).toBe("done");
    expect(world.cf.some(c => c.method === "POST" && c.path.endsWith("/storage/kv/namespaces"))).toBe(false);
  });

  it("several accounts → picker; the chosen one is used", async () => {
    world.accounts = [
      { id: ACCT_A, name: "Personal" },
      { id: ACCT_B, name: "Work" },
    ];
    const pick = await runInstaller(input(), { retryDelayMs: 0 });
    expect(pick).toEqual({ kind: "pick_account", accounts: world.accounts });
    expect(world.cf.some(c => c.method === "PUT")).toBe(false);
    const r = await runInstaller(input({ accountId: ACCT_B }), { retryDelayMs: 0 });
    expect(r.kind).toBe("done");
    expect(world.cf.some(c => c.path.startsWith(`/accounts/${ACCT_B}/workers/scripts/paperboy`))).toBe(true);
    const bad = await runInstaller(input({ accountId: "d".repeat(32) }), { retryDelayMs: 0 });
    expect(bad).toMatchObject({ kind: "error", code: "bad_account" });
  });

  it("no workers.dev subdomain yet → clear error, nothing installed", async () => {
    world.subdomain = null;
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "error", code: "no_subdomain" });
    expect(world.cf.some(c => c.method === "PUT" || c.method === "POST")).toBe(false);
  });

  it("a non-Paperboy Worker with that name is refused", async () => {
    world.existing = "other";
    const r = await runInstaller(input({ repair: true }), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "error", code: "name_taken" });
    expect(world.cf.some(c => c.method === "PUT")).toBe(false);
  });

  it("an existing Paperboy asks first, then repair keeps storage and extra vars", async () => {
    world.existing = "paperboy";
    const ask = await runInstaller(input(), { retryDelayMs: 0 });
    expect(ask).toEqual({ kind: "exists", name: "paperboy", workerUrl: "https://paperboy.someone.workers.dev" });
    expect(world.cf.some(c => c.method === "PUT")).toBe(false);

    const r = await runInstaller(input({ repair: true }), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "done", repaired: true });
    // Bound PAPER_KV reused: no namespace list/create.
    expect(world.cf.some(c => c.path.endsWith("/storage/kv/namespaces"))).toBe(false);
    const meta = await uploadMeta();
    const names = meta.bindings.map((b: any) => b.name);
    expect(names).toContain("MY_VAR"); // inherited
    expect(meta.bindings.find((b: any) => b.name === "MY_VAR").type).toBe("inherit");
    expect(names).not.toContain("TELEGRAM_WEBHOOK_SECRET"); // the derived secret must win
  });

  it("no Telegram ID: no OWNER_ID secret, a one-time claim code is written to KV and shown on the success page", async () => {
    const r = await runInstaller(input({ ownerId: "" }), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "done", claimViaSetup: false });
    const code = (r as any).claimCode as string;
    expect(code).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const meta = await uploadMeta();
    expect(meta.bindings.some((b: any) => b.name === "OWNER_ID")).toBe(false);
    const bulk = cfCall("PUT", "/bulk")!.body as Array<{ key: string; value: string; expiration_ttl?: number }>;
    const claim = bulk.find(k => k.key === "setup:claim")!;
    expect(claim.expiration_ttl).toBe(3600);
    const rec = JSON.parse(claim.value);
    expect(rec.code).toBe(code);
    expect(rec.expiresAt).toBeGreaterThan(Date.now() + 50 * 60 * 1000);
    // The bot redeems exactly this record.
    const env = fakeEnv();
    await env.PAPER_KV.put("setup:claim", claim.value);
    const redeemed = await redeemClaim(env, 777, code);
    expect(redeemed.ok).toBe(true);
    // Success page JSON: claim link, still no tokens.
    const j = toJson(r);
    expect(j.claimUrl).toBe(`https://t.me/my_paper_bot?start=claim_${code}`);
    expect(JSON.stringify(j)).not.toContain(BOT_TOKEN);
    expect(JSON.stringify(j)).not.toContain(CF_TOKEN);
  });

  it("with a Telegram ID: no claim code at all", async () => {
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect((r as any).claimCode).toBeUndefined();
    const bulk = cfCall("PUT", "/bulk")!.body as Array<{ key: string }>;
    expect(bulk.some(k => k.key === "setup:claim")).toBe(false);
    expect(toJson(r).claimUrl).toBeUndefined();
  });

  it("repair without an ID keeps an existing OWNER_ID lock and mints no claim code", async () => {
    world.existing = "paperboy";
    world.existingOwnerLock = true;
    const r = await runInstaller(input({ ownerId: "", repair: true }), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "done", repaired: true, claimViaSetup: true });
    const meta = await uploadMeta();
    expect(meta.bindings.find((b: any) => b.name === "OWNER_ID")).toEqual({ type: "inherit", name: "OWNER_ID", version_id: "latest" });
    const bulk = cfCall("PUT", "/bulk")!.body as Array<{ key: string }>;
    expect(bulk.some(k => k.key === "setup:claim")).toBe(false);
  });

  it("the page marks the Telegram ID optional and says why it's better", () => {
    const html = pageHtml();
    expect(html).toMatch(/id="owner_id"[^>]*>/);
    expect(html.match(/<input id="owner_id"[^>]*>/)![0]).not.toContain("required");
    expect(html).toContain("locks the bot to you from the first second");
    expect(html).toContain("whoever opens it first becomes the owner");
  });

  it("webhook retries while the new address propagates", async () => {
    world.webhookFails = 2;
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect(r.kind).toBe("done");
    expect(world.tg.filter(c => c.method === "setWebhook").length).toBe(3);
  });

  it("retry after a partial failure reuses everything (idempotent)", async () => {
    world.webhookFails = 99;
    const first = await runInstaller(input(), { retryDelayMs: 0 });
    expect(first).toMatchObject({ kind: "error", afterUpload: true });
    world.webhookFails = 0;
    const second = await runInstaller(input({ repair: true }), { retryDelayMs: 0 });
    expect(second).toMatchObject({ kind: "done", repaired: true });
    expect(world.namespaces.length).toBe(1);
  });

  it("tampered download installs nothing", async () => {
    world.tamper = true;
    const r = await runInstaller(input(), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "error", code: "hash_mismatch" });
    expect(world.cf.some(c => c.method === "PUT" && /scripts/.test(c.path))).toBe(false);
  });

  it("bad tokens fail early", async () => {
    const r = await runInstaller(input({ cfToken: "cf" + "X".repeat(38) }), { retryDelayMs: 0 });
    expect(r).toMatchObject({ kind: "error", code: "bad_cf_token" });
  });
});

describe("POST /install", () => {
  const post = (fields: Record<string, string>, headers: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return installer.fetch(new Request("https://paperboy-install.example.workers.dev/install", { method: "POST", body, headers }));
  };
  const good = { bot_token: BOT_TOKEN, owner_id: "424242", cf_token: CF_TOKEN };

  it("installs and answers with the bot link, never a token", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(BOT_TOKEN);
    expect(text).not.toContain(CF_TOKEN);
    expect(JSON.parse(text)).toMatchObject({ kind: "done", bot: "my_paper_bot", botUrl: "https://t.me/my_paper_bot" });
  });

  it("validation errors are JSON and echo nothing", async () => {
    const res = await post({ ...good, owner_id: "@me" });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain(BOT_TOKEN);
    expect(JSON.parse(text)).toMatchObject({ kind: "error", step: "Checking the form" });
    expect(world.seq).toEqual([]);
  });

  it("cross-origin and cross-site posts are refused", async () => {
    expect((await post(good, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await post(good, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect(world.seq).toEqual([]);
  });

  it("rate limit per IP", async () => {
    for (let i = 0; i < 10; i++) await post({ ...good, owner_id: "x" });
    expect((await post(good)).status).toBe(429);
  });

  it("toJson never carries tokens, even in errors", async () => {
    const r = await runInstaller(input({ name: "paperboy" }), { retryDelayMs: 0 });
    const s = JSON.stringify(toJson(r));
    expect(s).not.toContain(BOT_TOKEN);
    expect(s).not.toContain(CF_TOKEN);
  });
});
