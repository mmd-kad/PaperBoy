// "No Git account" install: the pre-setup form, validation, the full Cloudflare API
// sequence (mocked), idempotent retries, lock-out after setup, and token hygiene.
// Tokens are obviously fake and assembled at runtime.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import worker from "../src/index";
import { buildInstallMetadata, parseInstallForm, INSTALL_CRON, ensureSchedule, SCHEDULE_MARKER_KEY } from "../src/services/cf_install";
import { needsInstall, resetAttempts } from "../src/handlers/install";
import { fakeKV, fakeEnv } from "./fakes";

const BOT_TOKEN = ["123456", "TEST" + "x".repeat(32)].join(":");
const CF_TOKEN = "cf" + "T".repeat(38);
const ACCOUNT = "b".repeat(32);
const NS_ID = "c".repeat(32);
const ORIGIN = "https://paperboy.someone.workers.dev";
const WORKER = "export default { fetch() { return new Response('installed'); } };\n";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface World {
  calls: Array<{ host: string; method: string; path: string; body?: any; form?: FormData }>;
  namespaces: Array<{ id: string; title: string }>;
  existingBindings: any[];
  failPutOnce: boolean;
  scheduleStatus: number;
  kvForbidden: boolean;
  scriptMissing: boolean;
}

function mock(world: World) {
  const versionText = JSON.stringify({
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
  const json = (d: any, status = 200) => new Response(typeof d === "string" ? d : JSON.stringify(d), { status });
  vi.stubGlobal("fetch", async (input: string, init?: any) => {
    const url = new URL(String(input));
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : undefined;
    world.calls.push({ host: url.hostname, method, path: url.pathname.replace("/client/v4", ""), body, form: init?.body instanceof FormData ? init.body : undefined });
    if (url.hostname === "api.telegram.org") {
      const ok = url.pathname.includes(BOT_TOKEN);
      if (!ok) return json({ ok: false, description: "Unauthorized" }, 401);
      return json({ ok: true, result: { username: "my_paper_bot" } });
    }
    if (url.hostname === "raw.githubusercontent.com") {
      if (url.pathname.endsWith("/update/version.json")) return json(versionText);
      if (url.pathname.endsWith("/update/worker.js")) return json(WORKER);
      return json("nope", 404);
    }
    if (url.hostname === "api.cloudflare.com") {
      const auth = String(init?.headers?.Authorization || "");
      if (auth !== `Bearer ${CF_TOKEN}`) return json({ success: false }, 401);
      const path = url.pathname.replace("/client/v4", "");
      const base = `/accounts/${ACCOUNT}/workers/scripts/paperboy`;
      if (path === "/user/tokens/verify") return json({ success: true, result: { status: "active" } });
      if (path === "/accounts") return json({ success: true, result: [{ id: ACCOUNT, name: "Me" }] });
      if (path === `${base}/settings`) {
        if (world.scriptMissing) return json({ success: false }, 404);
        return json({ success: true, result: { bindings: world.existingBindings } });
      }
      if (path === `/accounts/${ACCOUNT}/storage/kv/namespaces` && method === "GET") {
        if (world.kvForbidden) return json({ success: false }, 403);
        return json({ success: true, result: world.namespaces });
      }
      if (path === `/accounts/${ACCOUNT}/storage/kv/namespaces` && method === "POST") {
        const ns = { id: NS_ID, title: body.title };
        world.namespaces.push(ns);
        return json({ success: true, result: ns });
      }
      if (path === base && method === "PUT") {
        if (world.failPutOnce) {
          world.failPutOnce = false;
          return json({ success: false, errors: [{ message: "temporary" }] }, 500);
        }
        return json({ success: true, result: {} });
      }
      if (path === `${base}/schedules` && method === "PUT") return json({ success: world.scheduleStatus === 200, result: {} }, world.scheduleStatus);
      if (path === `${base}/schedules` && method === "GET") return json({ success: true, result: { schedules: [] } });
      return json({ success: false }, 404);
    }
    throw new Error("unexpected fetch " + url);
  });
}

let world: World;
let logs: string[];
beforeEach(() => {
  world = { calls: [], namespaces: [], existingBindings: [], failPutOnce: false, scheduleStatus: 200, kvForbidden: false, scriptMissing: false };
  logs = [];
  resetAttempts();
  mock(world);
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...a: any[]) => {
      logs.push(a.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A fresh Hello-World Worker running the pasted code: no KV, no secrets. */
const bareEnv = (): any => ({ LOG_LEVEL: "debug" });
const ctx: any = { waitUntil() {}, passThroughOnException() {} };
function post(fields: Record<string, string>, origin = ORIGIN, headers: Record<string, string> = {}) {
  const body = new URLSearchParams(fields);
  return new Request(`${origin}/setup`, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin, "CF-Connecting-IP": "1.2.3.4", ...headers },
  });
}
const cfCalls = () => world.calls.filter(c => c.host === "api.cloudflare.com");

describe("pre-setup page", () => {
  it("needsInstall only while the bot token is missing", () => {
    expect(needsInstall({})).toBe(true);
    expect(needsInstall({ TELEGRAM_BOT_TOKEN: BOT_TOKEN } as any)).toBe(false);
  });

  it("renders the form with no KV and no secrets, on / and /setup", async () => {
    for (const path of ["/", "/setup"]) {
      const res = await worker.fetch(new Request(ORIGIN + path), bareEnv(), ctx);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('name="bot_token"');
      expect(html).toContain('name="cf_token"');
      expect(html).toContain('name="owner_id"');
      expect(html).toContain("@userinfobot");
      expect(html).toContain("dash.cloudflare.com/profile/api-tokens");
      expect(html).toContain("workers_kv_storage");
      expect(html).toContain("Continue to summary");
    }
    expect(world.calls).toEqual([]);
  });

  it("other routes answer 503 and the cron does nothing before setup", async () => {
    expect((await worker.fetch(new Request(ORIGIN + "/webhook", { method: "POST", body: "{}" }), bareEnv(), ctx)).status).toBe(503);
    const health = await worker.fetch(new Request(ORIGIN + "/health"), bareEnv(), ctx);
    expect((await health.json() as any).status).toBe("needs_setup");
    await worker.scheduled({ cron: "0,30 * * * *", scheduledTime: Date.now() } as any, bareEnv(), ctx);
    expect(world.calls).toEqual([]);
  });

  it("once configured, the form is gone and POST is refused", async () => {
    const env = fakeEnv();
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), env, ctx);
    expect(res.status).toBe(403);
    expect(world.calls.filter(c => c.host === "api.cloudflare.com")).toEqual([]);
  });
});

describe("form validation", () => {
  it("parses and trims, owner ID optional", () => {
    const f = new URLSearchParams({ bot_token: ` ${BOT_TOKEN} `, cf_token: CF_TOKEN, owner_id: "" });
    expect(parseInstallForm(f)).toEqual({ ok: true, input: { botToken: BOT_TOKEN, cfToken: CF_TOKEN, ownerId: undefined } });
    expect(parseInstallForm(new URLSearchParams({ bot_token: "nope", cf_token: CF_TOKEN }))).toEqual({ ok: false, code: "bad_input_bot" });
    expect(parseInstallForm(new URLSearchParams({ bot_token: BOT_TOKEN, cf_token: "short" }))).toEqual({ ok: false, code: "bad_input_cf" });
    expect(parseInstallForm(new URLSearchParams({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN, owner_id: "12ab" }))).toEqual({ ok: false, code: "bad_input_owner" });
  });

  it("bad input returns the form with a message and makes no API calls", async () => {
    const res = await worker.fetch(post({ bot_token: "nope", cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("bot token doesn");
    expect(world.calls).toEqual([]);
  });

  it("a rejected bot token stops before Cloudflare", async () => {
    const wrong = ["999999", "TEST" + "y".repeat(32)].join(":");
    const res = await worker.fetch(post({ bot_token: wrong, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(await res.text()).toContain("Telegram rejected the bot token");
    expect(cfCalls()).toEqual([]);
  });

  it("a rejected Cloudflare token is reported", async () => {
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: "cf" + "W".repeat(38) }), bareEnv(), ctx);
    expect(await res.text()).toContain("Cloudflare rejected that token");
  });

  it("missing KV permission names the permission", async () => {
    world.kvForbidden = true;
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    const html = await res.text();
    expect(html).toContain("Creating storage failed");
    expect(html).toContain("Workers KV Storage: Edit");
  });

  it("a custom domain is refused with a hint", async () => {
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }, "https://bot.example.com"), bareEnv(), ctx);
    expect(await res.text()).toContain("workers.dev");
  });

  it("cross-origin posts are refused", async () => {
    const req = post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }, ORIGIN, { Origin: "https://evil.example" });
    expect((await worker.fetch(req, bareEnv(), ctx)).status).toBe(403);
    expect(world.calls).toEqual([]);
  });

  it("repeated attempts from one address are slowed down", async () => {
    let last = 0;
    for (let i = 0; i < 9; i++) last = (await worker.fetch(post({ bot_token: "nope", cf_token: CF_TOKEN }), bareEnv(), ctx)).status;
    expect(last).toBe(429);
  });
});

describe("the install sequence", () => {
  it("runs in order, creates storage, uploads with KV + secrets, sets the cron", async () => {
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN, owner_id: "4242" }), bareEnv(), ctx);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("is installed");
    expect(html).toContain("@my_paper_bot");
    expect(html).toContain('url=/setup');

    const seq = world.calls.map(c => `${c.host === "api.cloudflare.com" ? "cf" : c.host === "api.telegram.org" ? "tg" : "gh"} ${c.method} ${c.path.replace(/bot[^/]+\//, "bot*/")}`);
    expect(seq).toEqual([
      "tg POST /bot*/getMe",
      "cf GET /user/tokens/verify",
      "cf GET /accounts",
      `cf GET /accounts/${ACCOUNT}/workers/scripts/paperboy/settings`,
      `cf GET /accounts/${ACCOUNT}/storage/kv/namespaces`,
      `cf POST /accounts/${ACCOUNT}/storage/kv/namespaces`,
      "gh GET /mmd-kad/Paper-Boy/main/update/version.json",
      "gh GET /mmd-kad/Paper-Boy/main/update/worker.js",
      `cf PUT /accounts/${ACCOUNT}/workers/scripts/paperboy`,
      `cf PUT /accounts/${ACCOUNT}/workers/scripts/paperboy/schedules`,
    ]);
    // Free plan: at most 50 subrequests per request; the worst case (5 accounts, two
    // matching Workers) adds 4 settings + 2 subdomain lookups to these 10.
    expect(world.calls.length + 6).toBeLessThanOrEqual(50);

    expect(world.namespaces).toEqual([{ id: NS_ID, title: "paperboy-paperboy" }]);
    const upload = cfCalls().find(c => c.method === "PUT" && c.path.endsWith("/scripts/paperboy"))!;
    const meta = JSON.parse(await (upload.form!.get("metadata") as Blob).text());
    expect(meta.main_module).toBe("worker.js");
    expect(meta.compatibility_date).toBe("2024-11-01");
    expect(meta.compatibility_flags).toEqual([]);
    expect(meta.observability).toEqual({ enabled: true, head_sampling_rate: 1 });
    const byName = Object.fromEntries(meta.bindings.map((b: any) => [b.name, b]));
    expect(byName.PAPER_KV).toEqual({ type: "kv_namespace", name: "PAPER_KV", namespace_id: NS_ID });
    expect(byName.TELEGRAM_BOT_TOKEN).toMatchObject({ type: "secret_text", text: BOT_TOKEN });
    expect(byName.CF_API_TOKEN).toMatchObject({ type: "secret_text", text: CF_TOKEN });
    expect(byName.OWNER_ID).toMatchObject({ type: "secret_text", text: "4242" });
    expect(byName.CF_ACCOUNT_ID).toMatchObject({ type: "plain_text", text: ACCOUNT });
    expect(byName.CF_SCRIPT_NAME).toMatchObject({ type: "plain_text", text: "paperboy" });
    expect(await (upload.form!.get("worker.js") as Blob).text()).toBe(WORKER);
    const sched = cfCalls().find(c => c.path.endsWith("/schedules"))!;
    expect(sched.body).toEqual([{ cron: INSTALL_CRON }]);

    // Tokens never come back in the page or the logs, and are only sent to their own APIs.
    expect(html).not.toContain(BOT_TOKEN);
    expect(html).not.toContain(CF_TOKEN);
    expect(logs.join("\n")).not.toContain(BOT_TOKEN);
    expect(logs.join("\n")).not.toContain(CF_TOKEN);
    for (const c of world.calls.filter(c => c.host !== "api.cloudflare.com")) expect(JSON.stringify(c)).not.toContain(CF_TOKEN);
    for (const c of world.calls.filter(c => c.host !== "api.telegram.org")) expect(c.path).not.toContain(BOT_TOKEN);
  });

  it("a retry after a failed upload reuses the storage and finishes", async () => {
    world.failPutOnce = true;
    const first = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(await first.text()).toContain("Installing Paperboy failed");
    expect(world.namespaces.length).toBe(1);
    world.calls = [];
    const second = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(await second.text()).toContain("is installed");
    expect(world.namespaces.length).toBe(1);
    expect(cfCalls().some(c => c.method === "POST")).toBe(false);
  });

  it("reuses a PAPER_KV the Worker already has and inherits unrelated bindings", async () => {
    world.existingBindings = [
      { type: "kv_namespace", name: "PAPER_KV", namespace_id: "d".repeat(32) },
      { type: "secret_text", name: "SEMANTIC_SCHOLAR_API_KEY" },
    ];
    await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(cfCalls().some(c => c.path.includes("/storage/kv/"))).toBe(false);
    const upload = cfCalls().find(c => c.method === "PUT" && c.path.endsWith("/scripts/paperboy"))!;
    const meta = JSON.parse(await (upload.form!.get("metadata") as Blob).text());
    expect(meta.bindings.find((b: any) => b.name === "PAPER_KV").namespace_id).toBe("d".repeat(32));
    expect(meta.bindings.find((b: any) => b.name === "SEMANTIC_SCHOLAR_API_KEY")).toEqual({ type: "inherit", name: "SEMANTIC_SCHOLAR_API_KEY", version_id: "latest" });
    expect(meta.bindings.some((b: any) => b.name === "OWNER_ID")).toBe(false);
  });

  it("a token for another account can't find this Worker", async () => {
    world.scriptMissing = true;
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(await res.text()).toContain("can't find this Worker");
    expect(cfCalls().some(c => c.method === "PUT" || c.method === "POST")).toBe(false);
  });

  it("a failed cron step still installs; the next /setup sets it (once)", async () => {
    world.scheduleStatus = 500;
    const res = await worker.fetch(post({ bot_token: BOT_TOKEN, cf_token: CF_TOKEN }), bareEnv(), ctx);
    expect(await res.text()).toContain("will be set on the next page");
    world.scheduleStatus = 200;
    const kv = fakeKV();
    const conn = { token: CF_TOKEN, accountId: ACCOUNT, scriptName: "paperboy" };
    expect(await ensureSchedule(kv, conn)).toBe("set");
    expect(kv.store.get(SCHEDULE_MARKER_KEY)).toBe(INSTALL_CRON);
    world.calls = [];
    expect(await ensureSchedule(kv, conn)).toBe("ok");
    expect(world.calls).toEqual([]);
  });

  it("buildInstallMetadata never inherits the bindings it sets itself", () => {
    const meta = buildInstallMetadata({
      input: { botToken: BOT_TOKEN, cfToken: CF_TOKEN },
      accountId: ACCOUNT,
      scriptName: "paperboy",
      namespaceId: NS_ID,
      mainModule: "worker.js",
      compatibilityDate: "2024-11-01",
      compatibilityFlags: [],
      version: "9.9.9",
      existingBindings: [{ name: "TELEGRAM_BOT_TOKEN", type: "secret_text" }, { name: "PAPER_KV", type: "kv_namespace" }],
    }) as any;
    expect(meta.bindings.filter((b: any) => b.type === "inherit")).toEqual([]);
    expect(meta.bindings.filter((b: any) => b.name === "TELEGRAM_BOT_TOKEN").length).toBe(1);
  });
});
