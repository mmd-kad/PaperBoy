// One-click updates: versions, notification bookkeeping, the update plan, the token
// paste flow and a full update against a fake GitHub. All tokens are obviously fake
// and built at runtime so secret scanners stay quiet.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  compareVersions,
  isNewer,
  parseVersionInfo,
  shouldNotify,
  markNotified,
  decidePending,
  planUpdate,
  gitBlobSha,
  looksLikeGitHubToken,
  redactSecrets,
  loadConnection,
  GITHUB_KEY,
  UPDATE_PENDING_KEY,
  PENDING_HINT_AFTER_MS,
  PENDING_GIVE_UP_MS,
  tokenCreationUrl,
} from "../src/services/update";
import { checkPendingUpdate } from "../src/handlers/update_ui";
import { handleTelegramUpdate } from "../src/handlers/telegram";
import { saveSettings, loadSettings } from "../src/services/settings";
import { VERSION } from "../src/version";
import { Logger } from "../src/utils/helpers";
import { fakeEnv } from "./fakes";
import pkg from "../package.json";

const FAKE_GH = "github" + "_pat_" + "x".repeat(40);
const OTHER_GH = "github" + "_pat_" + "y".repeat(40);
const logger = new Logger("error");
const noScan = async () => {
  throw new Error("scan should not run");
};
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const sha1blob = (s: string) => {
  const b = Buffer.from(s, "utf8");
  return createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${b.length}\0`), b])).digest("hex");
};
const bump = (v: string) => v.replace(/^(\d+)\.(\d+)\.(\d+).*$/, (_, a, b) => `${a}.${Number(b) + 1}.0`);

describe("versions", () => {
  it("compares semver, including pre-releases", () => {
    expect(compareVersions("1.2.0", "1.1.9")).toBe(1);
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(compareVersions("v1.1.0", "1.1.0")).toBe(0);
    expect(compareVersions("1.1.0", "1.1.0-beta")).toBe(1);
    expect(compareVersions("1.0.9", "1.1.0")).toBe(-1);
    expect(compareVersions("garbage", "1.0.0")).toBe(0);
    expect(isNewer(bump(VERSION))).toBe(true);
    expect(isNewer(VERSION)).toBe(false);
  });

  it("the running version is package.json's", () => {
    expect(VERSION).toBe(pkg.version);
  });

  it("rejects malformed version.json", () => {
    const good = { version: "1.2.0", notes: ["x"], bundle: "update/bundle.json", sha256: "a".repeat(64) };
    expect(parseVersionInfo(good)?.version).toBe("1.2.0");
    expect(parseVersionInfo({ ...good, sha256: "nothex" })).toBeNull();
    expect(parseVersionInfo({ ...good, bundle: "../../evil.json" })).toBeNull();
    expect(parseVersionInfo({ ...good, version: "latest" })).toBeNull();
  });

  it("the token link pre-fills name, description, expiry and Contents: write", () => {
    const u = new URL(tokenCreationUrl());
    expect(u.hostname).toBe("github.com");
    expect(u.searchParams.get("name")).toBe("Paperboy updates");
    expect(u.searchParams.get("contents")).toBe("write");
    expect(u.searchParams.get("expires_in")).toBe("366");
    expect(u.searchParams.get("description")).toContain("Only select repositories");
  });
});

describe("notify once per version", () => {
  it("notifies about a newer version once, then not again", async () => {
    const env = fakeEnv();
    const info = parseVersionInfo({ version: bump(VERSION), notes: [], bundle: "update/bundle.json", sha256: "a".repeat(64) });
    expect(await shouldNotify(env, info)).toBe(true);
    await markNotified(env, info!.version);
    expect(await shouldNotify(env, info)).toBe(false);
    const same = parseVersionInfo({ version: VERSION, notes: [], bundle: "update/bundle.json", sha256: "a".repeat(64) });
    expect(await shouldNotify(fakeEnv(), same)).toBe(false);
    expect(await shouldNotify(fakeEnv(), null)).toBe(false);
  });
});

describe("pending update after Update now", () => {
  const p = { target: "1.2.0", from: "1.1.0", requestedAt: 1_000_000, chatId: 42 };
  it("confirms once the new version runs, hints once if it never arrives, then gives up", () => {
    expect(decidePending(null, "1.1.0", 0).kind).toBe("none");
    expect(decidePending(p, "1.2.0", p.requestedAt + 60_000).kind).toBe("confirm");
    expect(decidePending(p, "1.1.0", p.requestedAt + 60_000).kind).toBe("none");
    expect(decidePending(p, "1.1.0", p.requestedAt + PENDING_HINT_AFTER_MS + 1).kind).toBe("hint");
    expect(decidePending({ ...p, hinted: true }, "1.1.0", p.requestedAt + PENDING_HINT_AFTER_MS + 1).kind).toBe("none");
    expect(decidePending(p, "1.1.0", p.requestedAt + PENDING_GIVE_UP_MS + 1).kind).toBe("expire");
  });

  it("sends 'now running' exactly once", async () => {
    const env = fakeEnv();
    const sent: any[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: any) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    });
    await env.PAPER_KV.put(UPDATE_PENDING_KEY, JSON.stringify({ target: VERSION, from: "0.9.0", requestedAt: Date.now(), chatId: 42 }));
    await checkPendingUpdate(env, logger);
    await checkPendingUpdate(env, logger);
    vi.unstubAllGlobals();
    const msgs = sent.filter(b => b.text);
    expect(msgs.length).toBe(1);
    expect(msgs[0].text).toContain(`now running <b>${VERSION}</b>`);
    // The command menu is refreshed once with the confirmation.
    expect(sent.filter(b => Array.isArray(b.commands)).length).toBe(1);
    expect(await env.PAPER_KV.get(UPDATE_PENDING_KEY)).toBeNull();
  });
});

describe("planUpdate", () => {
  const tree = [
    { path: "src/a.ts", mode: "100644", type: "blob", sha: sha1blob("old a") },
    { path: "src/same.ts", mode: "100644", type: "blob", sha: sha1blob("same") },
    { path: "src/gone.ts", mode: "100644", type: "blob", sha: sha1blob("gone") },
    { path: "my-notes.md", mode: "100644", type: "blob", sha: sha1blob("mine") },
    { path: "wrangler.toml", mode: "100644", type: "blob", sha: sha1blob("kv id") },
    { path: "scripts/run.sh", mode: "100755", type: "blob", sha: sha1blob("old run") },
    { path: "update/bundle.json", mode: "100644", type: "blob", sha: "b".repeat(40) },
    { path: "src", mode: "040000", type: "tree", sha: "c".repeat(40) },
  ];
  const files: Record<string, string> = {
    "src/a.ts": "new a",
    "src/same.ts": "same",
    "src/new.ts": "brand new",
    "scripts/run.sh": "new run",
    "wrangler.toml": "SHOULD NEVER BE WRITTEN",
  };
  const blobShas = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha1blob(v)]));

  it("writes only changed files, deletes only files a previous release managed, never wrangler.toml", () => {
    const plan = planUpdate({
      files,
      blobShas,
      tree,
      previousManifest: ["src/a.ts", "src/same.ts", "src/gone.ts", "wrangler.toml", "never-existed.ts"],
      versionText: "{}\n",
    });
    expect(plan.changed.sort()).toEqual(["scripts/run.sh", "src/a.ts"]);
    expect(plan.added).toEqual(["src/new.ts"]);
    expect(plan.deleted).toEqual(["src/gone.ts"]);
    const paths = plan.entries.map(e => e.path);
    expect(paths).not.toContain("wrangler.toml");
    expect(paths).not.toContain("my-notes.md");
    expect(paths).not.toContain("src/same.ts");
    expect(plan.entries.find(e => e.path === "scripts/run.sh")!.mode).toBe("100755");
    expect(plan.entries.find(e => e.path === "src/gone.ts")!.sha).toBeNull();
    expect(plan.entries.find(e => e.path === "update/bundle.json")!.sha).toBeNull();
    const manifest = JSON.parse(plan.entries.find(e => e.path === "update/manifest.json")!.content!);
    expect(manifest).toEqual(["scripts/run.sh", "src/a.ts", "src/new.ts", "src/same.ts"]);
  });

  it("with no previous manifest nothing is deleted", () => {
    const plan = planUpdate({ files, blobShas, tree, previousManifest: [], versionText: "{}\n" });
    expect(plan.deleted).toEqual([]);
  });

  it("an identical tree needs no commit", () => {
    const same = { "src/same.ts": "same" };
    const plan = planUpdate({ files: same, blobShas: { "src/same.ts": sha1blob("same") }, tree, previousManifest: [], versionText: "{}\n" });
    expect(plan.entries).toEqual([]);
  });

  it("computes git blob ids like git does", async () => {
    expect(await gitBlobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    expect(await gitBlobSha("héllo")).toBe(sha1blob("héllo"));
  });
});

describe("token helpers", () => {
  it("recognises and redacts tokens", () => {
    expect(looksLikeGitHubToken(FAKE_GH)).toBe(true);
    expect(looksLikeGitHubToken("hello there")).toBe(false);
    expect(redactSecrets(`token is ${FAKE_GH} ok`)).not.toContain("x".repeat(20));
  });
});

// ---------------------------------------------------------------------------
// End to end against a fake GitHub + fake Telegram
// ---------------------------------------------------------------------------

interface FakeWorld {
  telegram: Array<{ method: string; body: any }>;
  github: Array<{ method: string; path: string; body: any; auth: string }>;
  repos: Array<{ full_name: string; pkg: string }>;
  writable: boolean;
  tamper: boolean;
  newTreeBody?: any;
  refPatched?: any;
  seq: string[];
}

const UPSTREAM_SHA = "d".repeat(40);
const USER_HEAD = "e".repeat(40);
const USER_TREE = "f".repeat(40);
const NEXT = bump(VERSION);

function makeRelease() {
  const files = { "src/index.ts": "// new code\n", "README.md": "# new readme\n", "src/extra.ts": "export {};\n" };
  const bundleText = JSON.stringify({ version: NEXT, files }) + "\n";
  const version = { version: NEXT, released: "2027-01-01", notes: ["Faster scans"], bundle: "update/bundle.json", sha256: sha256(bundleText) };
  return { files, bundleText, versionText: JSON.stringify(version) };
}

function installFakes(world: FakeWorld) {
  const rel = makeRelease();
  const userManifest = JSON.stringify(["src/index.ts", "README.md", "src/old.ts"]);
  const userTree = [
    { path: "src/index.ts", mode: "100644", type: "blob", sha: sha1blob("// old code\n") },
    { path: "README.md", mode: "100644", type: "blob", sha: sha1blob("# new readme\n") },
    { path: "src/old.ts", mode: "100644", type: "blob", sha: sha1blob("old") },
    { path: "wrangler.toml", mode: "100644", type: "blob", sha: sha1blob("my kv id") },
    { path: "my-own-file.txt", mode: "100644", type: "blob", sha: sha1blob("mine") },
    { path: "update/manifest.json", mode: "100644", type: "blob", sha: "1".repeat(40) },
  ];
  const json = (data: any, status = 200, headers: Record<string, string> = {}) =>
    new Response(typeof data === "string" ? data : JSON.stringify(data), { status, headers });

  vi.stubGlobal("fetch", async (input: string, init?: any) => {
    const url = new URL(String(input));
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (url.hostname === "api.telegram.org") {
      const m = url.pathname.split("/").pop()!;
      world.telegram.push({ method: m, body });
      world.seq.push("tg:" + m);
      return json({ ok: true, result: m === "sendMessage" ? { message_id: 77 } : true });
    }
    if (url.hostname === "raw.githubusercontent.com") {
      if (url.pathname.endsWith("/update/version.json")) return json(rel.versionText);
      if (url.pathname.endsWith("/update/bundle.json")) return json(world.tamper ? rel.bundleText.replace("new code", "evil code") : rel.bundleText);
      return json("not found", 404);
    }
    if (url.hostname === "api.github.com") {
      const auth = String(init?.headers?.Authorization || "");
      world.github.push({ method, path: url.pathname + url.search, body, auth });
      world.seq.push("gh:" + url.pathname);
      if (auth !== `Bearer ${FAKE_GH}`) return json({ message: "Bad credentials" }, 401);
      const p = url.pathname;
      if (p === "/user/repos") return json(world.repos.map(r => ({ full_name: r.full_name })));
      const pkgMatch = p.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/package\.json$/);
      if (pkgMatch) {
        const r = world.repos.find(x => x.full_name === pkgMatch[1]);
        return r ? json(r.pkg) : json({ message: "Not Found" }, 404);
      }
      if (p === "/repos/mmd-kad/Paper-Boy/commits/main") return json({ sha: UPSTREAM_SHA });
      const repoMatch = p.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/);
      const rest = repoMatch?.[2] || "";
      if (method === "POST" && rest === "/git/blobs") return world.writable ? json({ sha: "9".repeat(40) }, 201) : json({ message: "Resource not accessible" }, 403);
      if (method === "GET" && rest === "") return json({ default_branch: "main" });
      if (rest === "/git/ref/heads/main") return json({ object: { sha: USER_HEAD } });
      if (rest === `/git/commits/${USER_HEAD}`) return json({ tree: { sha: USER_TREE } });
      if (rest.startsWith(`/git/trees/${USER_TREE}`)) return json({ tree: userTree, truncated: false });
      if (rest === `/git/blobs/${"1".repeat(40)}`) return json({ content: Buffer.from(userManifest).toString("base64") });
      if (method === "POST" && rest === "/git/trees") {
        world.newTreeBody = body;
        return json({ sha: "2".repeat(40) }, 201);
      }
      if (method === "POST" && rest === "/git/commits") return json({ sha: "3".repeat(40) }, 201);
      if (method === "PATCH" && rest === "/git/refs/heads/main") {
        world.refPatched = body;
        return json({ object: { sha: body.sha } });
      }
      return json({ message: "Not Found" }, 404);
    }
    throw new Error("unexpected fetch " + url);
  });
}

describe("Update now, end to end", () => {
  let world: FakeWorld;
  let env: any;
  beforeEach(async () => {
    world = { telegram: [], github: [], repos: [{ full_name: "someone/Paper-sift", pkg: JSON.stringify({ name: "papersift" }) }], writable: true, tamper: false, seq: [] };
    env = fakeEnv();
    await saveSettings(env, { ownerId: 42, onboarded: true, delivery: "chat", updateMethod: "github" });
    installFakes(world);
  });
  afterEach(() => vi.unstubAllGlobals());

  const msg = (text: string, from = 42, id = 5) => ({ update_id: 1, message: { message_id: id, text, from: { id: from, username: "u" }, chat: { id: from, type: "private" } } });
  const cb = (data: string, from = 42) => ({
    update_id: 2,
    callback_query: { id: "q", data, from: { id: from, username: "u" }, message: { message_id: 9, chat: { id: from, type: "private" } } },
  });
  const texts = () => world.telegram.filter(c => c.method === "sendMessage" || c.method === "editMessageText").map(c => String(c.body.text));

  it("/update shows the new version with Update now / Later", async () => {
    await handleTelegramUpdate(env, msg("/update"), logger, noScan);
    const shown = world.telegram.find(c => c.method === "sendMessage")!;
    expect(shown.body.text).toContain(`Paperboy ${NEXT} is available`);
    expect(shown.body.text).toContain("Faster scans");
    expect(JSON.stringify(shown.body.reply_markup)).toContain("u|go");
  });

  it("a stranger cannot press Update now", async () => {
    await handleTelegramUpdate(env, cb("u|go", 999), logger, noScan);
    expect(world.github.length).toBe(0);
    expect(world.telegram).toEqual([]);
  });

  it("Update now → connect → paste token → update committed, token deleted and never echoed", async () => {
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    expect(texts().some(t => t.includes("Connect GitHub once"))).toBe(true);
    expect((await loadSettings(env)).awaiting).toBe("github_token");

    await handleTelegramUpdate(env, msg(FAKE_GH, 42, 123), logger, noScan);

    // The pasted message is deleted first.
    const del = world.telegram.find(c => c.method === "deleteMessage")!;
    expect(del.body).toEqual({ chat_id: 42, message_id: 123 });
    expect(world.seq.indexOf("tg:deleteMessage")).toBeLessThan(world.seq.findIndex(s => s.startsWith("gh:")));
    // Stored, never shown.
    expect((await loadConnection(env))!.repo).toBe("someone/Paper-sift");
    for (const c of world.telegram) expect(JSON.stringify(c.body)).not.toContain("x".repeat(40));
    expect((await loadSettings(env)).awaiting).toBeUndefined();
    // Connecting asks; it doesn't update on its own.
    expect(world.github.some(c => c.method === "POST" && c.path.endsWith("/git/commits"))).toBe(false);
    expect(texts().at(-1)).toContain("is available");
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    // A backup file goes out before anything is written to GitHub.
    expect(world.seq.indexOf("tg:sendDocument")).toBeGreaterThan(-1);
    expect(world.seq.indexOf("tg:sendDocument")).toBeLessThan(world.seq.findIndex(s => s === "gh:POST /git/commits" || s.includes("/git/commits")));

    // The commit: only changed files, managed deletion, wrangler.toml and the owner's file untouched.
    const entries = world.newTreeBody.tree as any[];
    const byPath = Object.fromEntries(entries.map(e => [e.path, e]));
    expect(world.newTreeBody.base_tree).toBe(USER_TREE);
    expect(byPath["src/index.ts"].content).toBe("// new code\n");
    expect(byPath["src/extra.ts"].content).toBe("export {};\n");
    expect(byPath["README.md"]).toBeUndefined(); // unchanged
    expect(byPath["src/old.ts"].sha).toBeNull(); // managed before, gone now
    expect(byPath["wrangler.toml"]).toBeUndefined();
    expect(byPath["my-own-file.txt"]).toBeUndefined();
    expect(JSON.parse(byPath["update/manifest.json"].content)).toEqual(["README.md", "src/extra.ts", "src/index.ts"]);
    expect(world.refPatched).toEqual({ sha: "3".repeat(40), force: false });
    const commitCall = world.github.find(c => c.method === "POST" && c.path.endsWith("/git/commits"))!;
    expect(commitCall.body.parents).toEqual([USER_HEAD]);
    expect(commitCall.body.message).toBe(`Update Paperboy to v${NEXT}`);
    expect(texts().some(t => t.includes(`Updated to ${NEXT}`) && t.includes("Cloudflare is rebuilding"))).toBe(true);
    expect(JSON.parse((await env.PAPER_KV.get(UPDATE_PENDING_KEY))!).target).toBe(NEXT);
    // Subrequest budget: GitHub + raw + Telegram well under 50.
    expect(world.github.length + world.telegram.length + 2).toBeLessThan(50);
  });

  it("several Paperboy repos: the owner picks one with a button", async () => {
    world.repos = [
      { full_name: "someone/paperboy", pkg: JSON.stringify({ name: "paperboy" }) },
      { full_name: "someone/papersift-lab", pkg: JSON.stringify({ name: "papersift" }) },
      { full_name: "someone/unrelated", pkg: JSON.stringify({ name: "other" }) },
    ];
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "github_token" });
    await handleTelegramUpdate(env, msg(FAKE_GH), logger, noScan);
    const pick = world.telegram.filter(c => c.method === "sendMessage").pop()!;
    expect(pick.body.text).toContain("Which repository");
    expect(JSON.stringify(pick.body.reply_markup)).toContain("someone/paperboy");
    expect(JSON.stringify(pick.body.reply_markup)).toContain("u|repo|1");
    expect(JSON.stringify(pick.body.reply_markup)).not.toContain("unrelated");
    await handleTelegramUpdate(env, cb("u|repo|1"), logger, noScan);
    expect((await loadConnection(env))!.repo).toBe("someone/papersift-lab");
  });

  it("an invalid token is deleted, refused and not stored", async () => {
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "github_token" });
    await handleTelegramUpdate(env, msg(OTHER_GH, 42, 321), logger, noScan);
    expect(world.telegram.find(c => c.method === "deleteMessage")!.body.message_id).toBe(321);
    expect(texts().pop()).toContain("didn't accept that token");
    expect(await env.PAPER_KV.get(GITHUB_KEY)).toBeNull();
  });

  it("not a token at all: asks again, nothing sent to GitHub", async () => {
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "github_token" });
    await handleTelegramUpdate(env, msg("hello"), logger, noScan);
    expect(world.github.length).toBe(0);
    expect(texts().pop()).toContain("doesn't look like a GitHub token");
  });

  it("a read-only token is refused before anything is written", async () => {
    world.writable = false;
    await saveSettings(env, { ownerId: 42, onboarded: true, awaiting: "github_token" });
    await handleTelegramUpdate(env, msg(FAKE_GH), logger, noScan);
    expect(texts().pop()).toContain("can't write to it");
    expect(await env.PAPER_KV.get(GITHUB_KEY)).toBeNull();
  });

  it("a bundle that fails its sha256 check aborts with nothing written", async () => {
    world.tamper = true;
    await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token: FAKE_GH, repo: "someone/Paper-sift" }));
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    expect(world.github.some(c => c.method === "POST" && c.path.endsWith("/git/trees"))).toBe(false);
    expect(world.refPatched).toBeUndefined();
    expect(texts().pop()).toContain("integrity check");
  });

  it("an expired token is forgotten and the owner is asked to reconnect", async () => {
    await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token: OTHER_GH, repo: "someone/Paper-sift" }));
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    expect(texts().pop()).toContain("expired or was revoked");
    expect(await env.PAPER_KV.get(GITHUB_KEY)).toBeNull();
  });

  it("GITHUB_TOKEN / GITHUB_REPO secrets work instead of pasting", async () => {
    env.GITHUB_TOKEN = FAKE_GH;
    env.GITHUB_REPO = "someone/Paper-sift";
    await handleTelegramUpdate(env, cb("u|go"), logger, noScan);
    expect(world.refPatched).toBeDefined();
  });

  it("a token pasted out of the blue is still deleted from the chat", async () => {
    await handleTelegramUpdate(env, msg(FAKE_GH, 42, 555), logger, noScan);
    expect(world.telegram.find(c => c.method === "deleteMessage")!.body.message_id).toBe(555);
  });

  it("Disconnect GitHub removes the stored token", async () => {
    await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token: FAKE_GH, repo: "someone/Paper-sift" }));
    await handleTelegramUpdate(env, cb("u|disconnect"), logger, noScan);
    expect(await env.PAPER_KV.get(GITHUB_KEY)).toBeNull();
  });
});
