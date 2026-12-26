// One-click updates. The maintainer publishes update/version.json + update/bundle.json
// in the upstream repo (npm run release:bundle). An installed bot checks version.json
// once a day; when the owner taps "Update now" it writes the new files into the
// owner's OWN GitHub repo (a Worker built from it via Workers Builds). Cloudflare
// Workers Builds then redeploys the bot from that repo by itself.
//
// Rules:
//  - Only files listed in the bundle are written. wrangler.toml (with the owner's KV id
//    and Worker name), .dev.vars*, .github/ are never touched.
//  - Files are deleted only if the previous update/manifest.json listed them, so files
//    the owner added themselves are never removed.
//  - The bundle is fetched at a pinned upstream commit and must match the sha256 in
//    version.json, or nothing is written.
//  - One commit on top of the owner's current branch head, fast-forward only.
//  - The GitHub token lives in KV under GITHUB_KEY (or the GITHUB_TOKEN secret). It is
//    never logged, echoed, or included in /export.

import { VERSION } from "../version";

export const UPDATE_NOTIFIED_KEY = "update:notified";
export const UPDATE_PENDING_KEY = "update:pending";
export const GITHUB_KEY = "secret:github_connection";
export const REPO_CHOICES_KEY = "update:repo_choices";
export const DEFAULT_UPSTREAM_REPO = "mmd-kad/PaperBoy";
export const DEFAULT_UPSTREAM_BRANCH = "main";
export const MANIFEST_PATH = "update/manifest.json";
export const VERSION_PATH = "update/version.json";
export const BUNDLE_PATH = "update/bundle.json";
/** After this long without the new version running, explain the manual route once. */
export const PENDING_HINT_AFTER_MS = 2 * 3600 * 1000;
export const PENDING_GIVE_UP_MS = 3 * 86400 * 1000;

const GITHUB_API = "https://api.github.com";
const GITHUB_RAW = "https://raw.githubusercontent.com";
const USER_AGENT = "paperboy-updater (+https://github.com/mmd-kad/PaperBoy)";
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_RE = /^[A-Za-z0-9_./-]+$/;

interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface UpdateEnv {
  PAPER_KV: KVLike;
  UPSTREAM_REPO?: string;
  UPSTREAM_BRANCH?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

function parseVersion(v: string): { nums: number[]; pre: string } | null {
  const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}

/** -1, 0 or 1. Unparseable versions compare as equal (never trigger an update). */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; // 1.2.0 > 1.2.0-beta
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

export function isNewer(remote: string, local: string = VERSION): boolean {
  return compareVersions(remote, local) > 0;
}

export interface VersionInfo {
  version: string;
  released?: string;
  notes: string[];
  bundle: string;
  sha256: string;
  wrangler_changes?: string[];
  /** Prebuilt single-module Worker for the Cloudflare-key and manual (paste) methods. */
  worker?: string;
  worker_sha256?: string;
  main_module?: string;
  compatibility_date?: string;
  compatibility_flags?: string[];
  /** Optional Workers AI embedding model chain; bots adopt it on update check
   *  so a renamed/removed Cloudflare model can be replaced without a release. */
  aiModels?: string[];
}

export const WORKER_PATH = "update/worker.js";

export function parseVersionInfo(raw: unknown): VersionInfo | null {
  const v = raw as any;
  if (!v || typeof v !== "object") return null;
  if (!parseVersion(v.version)) return null;
  if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256)) return null;
  if (v.bundle !== BUNDLE_PATH) return null;
  return {
    version: v.version,
    released: typeof v.released === "string" ? v.released : undefined,
    notes: Array.isArray(v.notes) ? v.notes.filter((n: unknown) => typeof n === "string").slice(0, 15) : [],
    bundle: v.bundle,
    sha256: v.sha256,
    aiModels: Array.isArray(v.aiModels)
      ? v.aiModels.filter((m: unknown) => typeof m === "string" && /^@cf\/[A-Za-z0-9_.\/-]{1,80}$/.test(m as string)).slice(0, 5)
      : undefined,
    wrangler_changes: Array.isArray(v.wrangler_changes)
      ? v.wrangler_changes.filter((n: unknown) => typeof n === "string").slice(0, 10)
      : undefined,
    ...(v.worker === WORKER_PATH && typeof v.worker_sha256 === "string" && /^[0-9a-f]{64}$/.test(v.worker_sha256)
      ? {
          worker: v.worker,
          worker_sha256: v.worker_sha256,
          main_module: typeof v.main_module === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v.main_module) ? v.main_module : "worker.js",
          compatibility_date: typeof v.compatibility_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.compatibility_date) ? v.compatibility_date : undefined,
          compatibility_flags: Array.isArray(v.compatibility_flags)
            ? v.compatibility_flags.filter((f: unknown) => typeof f === "string" && /^[a-z0-9_]{1,64}$/.test(f as string)).slice(0, 20)
            : undefined,
        }
      : {}),
  };
}

export function upstreamOf(env: UpdateEnv): { repo: string; branch: string } {
  const repo = String(env.UPSTREAM_REPO || "").trim();
  const branch = String(env.UPSTREAM_BRANCH || "").trim();
  return {
    repo: REPO_RE.test(repo) ? repo : DEFAULT_UPSTREAM_REPO,
    branch: BRANCH_RE.test(branch) ? branch : DEFAULT_UPSTREAM_BRANCH,
  };
}

/** One subrequest to raw.githubusercontent.com. Null on any failure. */
export async function fetchLatestVersion(env: UpdateEnv, ref?: string): Promise<VersionInfo | null> {
  const { repo, branch } = upstreamOf(env);
  try {
    const res = await fetch(`${GITHUB_RAW}/${repo}/${ref || branch}/${VERSION_PATH}`, {
      headers: { "User-Agent": USER_AGENT, "Cache-Control": "no-cache" },
    });
    if (!res.ok) return null;
    return parseVersionInfo(await res.json());
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

/** Git's blob id: sha1("blob <len>\0" + content). Lets us skip files that did not change. */
export async function gitBlobSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(header.length + body.length);
  all.set(header, 0);
  all.set(body, header.length);
  return toHex(await crypto.subtle.digest("SHA-1", all));
}

// ---------------------------------------------------------------------------
// GitHub connection (the owner's own repo)
// ---------------------------------------------------------------------------

export interface GitHubConnection {
  token: string;
  repo: string;
  source: "kv" | "env";
  connectedAt?: string;
}

/** A pasted message that is clearly a GitHub token (fine-grained or classic). */
export function looksLikeGitHubToken(text: string): boolean {
  return /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})$/.test(String(text || "").trim());
}

/** Anything token-shaped inside a longer text, for log redaction. */
export function redactSecrets(text: string): string {
  return String(text || "")
    .replace(/(github_pat_|gh[pousr]_)[A-Za-z0-9_]{8,}/g, "$1[redacted]")
    // Cloudflare API tokens and other long opaque keys.
    .replace(/[A-Za-z0-9_-]{36,}/g, "[redacted]");
}

export async function loadConnection(env: UpdateEnv): Promise<GitHubConnection | null> {
  const envToken = String(env.GITHUB_TOKEN || "").trim();
  const envRepo = String(env.GITHUB_REPO || "").trim();
  if (envToken && REPO_RE.test(envRepo)) return { token: envToken, repo: envRepo, source: "env" };
  const raw = await env.PAPER_KV.get(GITHUB_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (typeof c.token === "string" && c.token && typeof c.repo === "string" && REPO_RE.test(c.repo)) {
      return { token: c.token, repo: c.repo, source: "kv", connectedAt: c.connectedAt };
    }
  } catch {
    // fall through
  }
  return null;
}

export async function saveConnection(env: UpdateEnv, token: string, repo: string): Promise<void> {
  await env.PAPER_KV.put(GITHUB_KEY, JSON.stringify({ token, repo, connectedAt: new Date().toISOString() }));
}

export async function deleteConnection(env: UpdateEnv): Promise<void> {
  await env.PAPER_KV.delete(GITHUB_KEY);
  await env.PAPER_KV.delete(REPO_CHOICES_KEY);
}

interface GhResponse {
  status: number;
  data: any;
  rateLimited: boolean;
}

async function gh(token: string, method: string, path: string, body?: unknown, accept = "application/vnd.github+json"): Promise<GhResponse> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // raw text (e.g. a file fetched with the raw media type)
  }
  const rateLimited =
    res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(String(data?.message || ""))));
  return { status: res.status, data, rateLimited };
}

export type DiscoverResult =
  | { ok: true; repos: string[] }
  | { ok: false; code: "bad_token" | "rate_limited" | "none_found" | "error"; detail?: string };

/**
 * Which repos can this token see that contain Paperboy? Lists the owner's repos
 * (1 request) and checks package.json in up to 6 likely ones (≤6 requests).
 */
export async function discoverRepos(token: string): Promise<DiscoverResult> {
  const list = await gh(token, "GET", "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator");
  if (list.status === 401) return { ok: false, code: "bad_token" };
  if (list.rateLimited) return { ok: false, code: "rate_limited" };
  if (list.status !== 200 || !Array.isArray(list.data)) return { ok: false, code: "error", detail: `GitHub said ${list.status}` };
  const names: string[] = list.data.map((r: any) => String(r.full_name || "")).filter((n: string) => REPO_RE.test(n));
  const likely = (n: string) => (/paper.?(sift|boy)/i.test(n) ? 0 : 1);
  const candidates = [...names].sort((a, b) => likely(a) - likely(b)).slice(0, 6);
  const found: string[] = [];
  for (const repo of candidates) {
    const pkg = await gh(token, "GET", `/repos/${repo}/contents/package.json`, undefined, "application/vnd.github.raw+json");
    if (pkg.rateLimited) break;
    if (pkg.status !== 200) continue;
    const parsed = typeof pkg.data === "string" ? safeJson(pkg.data) : pkg.data;
    if (parsed && (parsed.name === "paperboy" || parsed.name === "papersift")) found.push(repo);
  }
  return found.length ? { ok: true, repos: found } : { ok: false, code: "none_found" };
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Write check: creating an unreferenced blob needs Contents: write and changes nothing visible. */
export async function checkWriteAccess(token: string, repo: string): Promise<"ok" | "no_write" | "bad_token" | "rate_limited"> {
  const r = await gh(token, "POST", `/repos/${repo}/git/blobs`, { content: "paperboy write check", encoding: "utf-8" });
  if (r.status === 201) return "ok";
  if (r.status === 401) return "bad_token";
  if (r.rateLimited) return "rate_limited";
  return "no_write";
}

// ---------------------------------------------------------------------------
// The update itself
// ---------------------------------------------------------------------------

export interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha?: string;
}

export interface PlannedEntry {
  path: string;
  mode: string;
  type: "blob";
  content?: string;
  sha?: null;
}

export interface UpdatePlan {
  entries: PlannedEntry[];
  changed: string[];
  added: string[];
  deleted: string[];
}

/** Paths an update may never write or delete, whatever a bundle or manifest says. */
export function isProtectedPath(path: string): boolean {
  return (
    path === "wrangler.toml" ||
    path === "wrangler.jsonc" ||
    path === "wrangler.json" ||
    path.startsWith(".dev.vars") ||
    path.startsWith(".github/") ||
    path.startsWith(".git/") ||
    path.includes("..") ||
    path.startsWith("/")
  );
}

/**
 * Pure: what to write. `blobShas` holds the git blob id of every bundle file.
 * Unchanged files are skipped; deletions are limited to the previous manifest.
 */
export function planUpdate(args: {
  files: Record<string, string>;
  blobShas: Record<string, string>;
  tree: TreeEntry[];
  previousManifest: string[];
  versionText: string;
}): UpdatePlan {
  const existing = new Map(args.tree.filter(e => e.type === "blob").map(e => [e.path, e]));
  const entries: PlannedEntry[] = [];
  const changed: string[] = [];
  const added: string[] = [];
  const deleted: string[] = [];
  const newPaths = Object.keys(args.files).filter(p => !isProtectedPath(p) && !p.startsWith("update/")).sort();

  for (const path of newPaths) {
    const current = existing.get(path);
    if (current && current.sha === args.blobShas[path]) continue;
    const mode = current?.mode === "100755" ? "100755" : "100644";
    entries.push({ path, mode, type: "blob", content: args.files[path] });
    (current ? changed : added).push(path);
  }

  const keep = new Set(newPaths);
  for (const path of args.previousManifest) {
    if (typeof path !== "string" || isProtectedPath(path) || path.startsWith("update/")) continue;
    if (keep.has(path) || !existing.has(path)) continue;
    entries.push({ path, mode: existing.get(path)!.mode || "100644", type: "blob", sha: null });
    deleted.push(path);
  }

  if (entries.length > 0) {
    entries.push({ path: MANIFEST_PATH, mode: "100644", type: "blob", content: JSON.stringify(newPaths, null, 2) + "\n" });
    entries.push({ path: VERSION_PATH, mode: "100644", type: "blob", content: args.versionText });
    // The old bundle is only useful upstream; do not leave a stale copy behind.
    if (existing.has(BUNDLE_PATH)) entries.push({ path: BUNDLE_PATH, mode: "100644", type: "blob", sha: null });
  }
  return { entries, changed, added, deleted };
}

export type UpdateResult =
  | { ok: true; version: string; commit: string; changed: number; added: number; deleted: number; wranglerChanges: string[] }
  | {
      ok: false;
      code: "bad_token" | "no_access" | "not_found" | "rate_limited" | "hash_mismatch" | "upstream" | "conflict" | "up_to_date" | "error";
      detail?: string;
    };

function ghFailure(r: GhResponse, what: string, notFound: "not_found" | "no_access" = "not_found"): UpdateResult {
  if (r.status === 401) return { ok: false, code: "bad_token" };
  if (r.rateLimited) return { ok: false, code: "rate_limited" };
  if (r.status === 404) return { ok: false, code: notFound, detail: what };
  if (r.status === 403) return { ok: false, code: "no_access", detail: what };
  if (r.status === 409 || r.status === 422) return { ok: false, code: "conflict", detail: `${what}: ${r.data?.message || r.status}` };
  return { ok: false, code: "error", detail: `${what}: GitHub said ${r.status}` };
}

/** Download, verify and commit the latest release into the owner's repo (≈11 subrequests). */
export async function applyUpdate(env: UpdateEnv, conn: GitHubConnection): Promise<UpdateResult> {
  const { repo: upstream, branch: upstreamBranch } = upstreamOf(env);
  const token = conn.token;

  // 1. Pin the upstream commit, so version.json and bundle.json come from the same tree.
  const head = await gh(token, "GET", `/repos/${upstream}/commits/${encodeURIComponent(upstreamBranch)}`);
  if (head.status !== 200 || typeof head.data?.sha !== "string") {
    const f = ghFailure(head, "upstream commit");
    return f.ok === false && (f.code === "bad_token" || f.code === "rate_limited") ? f : { ok: false, code: "upstream", detail: "could not read the Paperboy release" };
  }
  const pinned = head.data.sha as string;

  // 2-3. version.json + bundle.json at that commit; the bundle must match the hash.
  const info = await fetchLatestVersion(env, pinned);
  if (!info) return { ok: false, code: "upstream", detail: "no valid update/version.json in the release" };
  if (!isNewer(info.version)) return { ok: false, code: "up_to_date" };
  let bundleBytes: Uint8Array;
  try {
    const res = await fetch(`${GITHUB_RAW}/${upstream}/${pinned}/${BUNDLE_PATH}`, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return { ok: false, code: "upstream", detail: `bundle download failed (${res.status})` };
    bundleBytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return { ok: false, code: "upstream", detail: "bundle download failed" };
  }
  if ((await sha256Hex(bundleBytes)) !== info.sha256) return { ok: false, code: "hash_mismatch" };
  const bundle = safeJson(new TextDecoder().decode(bundleBytes));
  if (!bundle || bundle.version !== info.version || !bundle.files || typeof bundle.files !== "object") {
    return { ok: false, code: "upstream", detail: "bundle does not match version.json" };
  }
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(bundle.files)) if (typeof content === "string") files[path] = content;

  // 4-7. The owner's repo: branch head and full tree.
  const repoInfo = await gh(token, "GET", `/repos/${conn.repo}`);
  if (repoInfo.status !== 200) return ghFailure(repoInfo, "your repository");
  const branch = String(repoInfo.data?.default_branch || "main");
  const ref = await gh(token, "GET", `/repos/${conn.repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  if (ref.status !== 200) return ghFailure(ref, "your branch");
  const parent = String(ref.data?.object?.sha || "");
  const commit = await gh(token, "GET", `/repos/${conn.repo}/git/commits/${parent}`);
  if (commit.status !== 200) return ghFailure(commit, "your latest commit");
  const baseTree = String(commit.data?.tree?.sha || "");
  const tree = await gh(token, "GET", `/repos/${conn.repo}/git/trees/${baseTree}?recursive=1`);
  if (tree.status !== 200) return ghFailure(tree, "your files");
  if (tree.data?.truncated) return { ok: false, code: "error", detail: "your repository is too large to update automatically" };
  const entries: TreeEntry[] = Array.isArray(tree.data?.tree) ? tree.data.tree : [];

  // 8. Which files did earlier releases manage? (Only those may be deleted.)
  let previousManifest: string[] = [];
  const manifestEntry = entries.find(e => e.path === MANIFEST_PATH && e.type === "blob");
  if (manifestEntry?.sha) {
    const blob = await gh(token, "GET", `/repos/${conn.repo}/git/blobs/${manifestEntry.sha}`);
    if (blob.status === 200 && typeof blob.data?.content === "string") {
      const parsed = safeJson(atob(blob.data.content.replace(/\s+/g, "")));
      if (Array.isArray(parsed)) previousManifest = parsed.filter((p: unknown) => typeof p === "string");
    }
  }

  // 9. Plan.
  const blobShas: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) blobShas[path] = await gitBlobSha(content);
  const versionText = JSON.stringify(info, null, 2) + "\n";
  const plan = planUpdate({ files, blobShas, tree: entries, previousManifest, versionText });
  if (plan.entries.length === 0) return { ok: false, code: "up_to_date" };

  // 10-12. One tree, one commit, fast-forward the branch.
  const newTree = await gh(token, "POST", `/repos/${conn.repo}/git/trees`, { base_tree: baseTree, tree: plan.entries });
  if (newTree.status !== 201) return ghFailure(newTree, "writing files", "no_access");
  const newCommit = await gh(token, "POST", `/repos/${conn.repo}/git/commits`, {
    message: `Update Paperboy to v${info.version}`,
    tree: newTree.data.sha,
    parents: [parent],
  });
  if (newCommit.status !== 201) return ghFailure(newCommit, "creating the commit", "no_access");
  const moved = await gh(token, "PATCH", `/repos/${conn.repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    sha: newCommit.data.sha,
    force: false,
  });
  if (moved.status !== 200) return ghFailure(moved, "updating your branch", "no_access");

  return {
    ok: true,
    version: info.version,
    commit: String(newCommit.data.sha),
    changed: plan.changed.length,
    added: plan.added.length,
    deleted: plan.deleted.length,
    wranglerChanges: info.wrangler_changes || [],
  };
}

// ---------------------------------------------------------------------------
// Bookkeeping: notify once per version, confirm once after the redeploy
// ---------------------------------------------------------------------------

export interface PendingUpdate {
  /** How the update was installed; decides the "still old" hint. Missing = github. */
  method?: "github" | "cloudflare";
  target: string;
  from: string;
  requestedAt: number;
  chatId: number;
  hinted?: boolean;
}

export async function setPendingUpdate(env: UpdateEnv, p: PendingUpdate): Promise<void> {
  await env.PAPER_KV.put(UPDATE_PENDING_KEY, JSON.stringify(p), { expirationTtl: 7 * 86400 });
}

export type PendingAction =
  | { kind: "none" }
  | { kind: "confirm"; pending: PendingUpdate }
  | { kind: "hint"; pending: PendingUpdate }
  | { kind: "expire"; pending: PendingUpdate };

/** Pure: what to do about a pending update given the running version and the time. */
export function decidePending(p: PendingUpdate | null, running: string, now: number): PendingAction {
  if (!p) return { kind: "none" };
  if (compareVersions(running, p.target) >= 0) return { kind: "confirm", pending: p };
  if (now - p.requestedAt > PENDING_GIVE_UP_MS) return { kind: "expire", pending: p };
  if (!p.hinted && now - p.requestedAt > PENDING_HINT_AFTER_MS) return { kind: "hint", pending: p };
  return { kind: "none" };
}

export async function loadPending(env: UpdateEnv): Promise<PendingUpdate | null> {
  const raw = await env.PAPER_KV.get(UPDATE_PENDING_KEY);
  if (!raw) return null;
  const p = safeJson(raw);
  return p && typeof p.target === "string" && typeof p.chatId === "number" ? (p as PendingUpdate) : null;
}

/** Should the owner hear about `info`? True once per new version. */
export async function shouldNotify(env: UpdateEnv, info: VersionInfo | null): Promise<boolean> {
  if (!info || !isNewer(info.version)) return false;
  return (await env.PAPER_KV.get(UPDATE_NOTIFIED_KEY)) !== info.version;
}

export async function markNotified(env: UpdateEnv, version: string): Promise<void> {
  await env.PAPER_KV.put(UPDATE_NOTIFIED_KEY, version, { expirationTtl: 180 * 86400 });
}

/** The prefilled "new fine-grained token" page: name, description, 1 year, Contents read & write. */
export function tokenCreationUrl(): string {
  const description =
    "Lets your Paperboy bot update its own code. Under Repository access choose Only select repositories and pick your Paperboy repository.";
  return (
    "https://github.com/settings/personal-access-tokens/new?name=Paperboy+updates" +
    `&description=${encodeURIComponent(description)}&expires_in=366&contents=write`
  );
}
