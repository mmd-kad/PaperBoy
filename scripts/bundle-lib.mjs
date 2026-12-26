// Builds the update bundle that installed bots download when the owner taps
// "Update now". Pure and deterministic, so a test can check the committed files
// are current. No dependencies.
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

/** Never shipped in an update: the owner's own config, CI, tests and the update files themselves. */
export function isManagedPath(path) {
  if (path.startsWith("test/")) return false;
  if (path === "wrangler.toml" || path === "wrangler.jsonc" || path === "wrangler.json") return false;
  if (path.startsWith(".dev.vars")) return false;
  if (path.startsWith(".github/")) return false;
  if (path.startsWith("update/")) return false;
  // The installer is a separate Worker; installed bots never need it.
  if (path.startsWith("installer/")) return false;
  // README images and other media: binary, not needed to run the bot.
  if (/\.(gif|png|jpe?g|mp4|webp)$/i.test(path)) return false;
  return true;
}

export function trackedFiles(root) {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

/** First "## x.y.z — YYYY-MM-DD" section of CHANGELOG.md. */
export function parseChangelog(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => /^##\s+v?\d+\.\d+\.\d+/.test(l));
  if (start === -1) throw new Error("CHANGELOG.md has no '## x.y.z — date' section");
  const head = lines[start].match(/^##\s+v?(\d+\.\d+\.\d+)\s*(?:[—–-]\s*(\d{4}-\d{2}-\d{2}))?/);
  const notes = [];
  const wrangler = [];
  let inWrangler = false;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (/^###\s+.*wrangler/i.test(line)) { inWrangler = true; continue; }
    if (/^###\s/.test(line)) { inWrangler = false; continue; }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) (inWrangler ? wrangler : notes).push(bullet[1].trim());
  }
  return { version: head[1], released: head[2] || "", notes, wranglerChanges: wrangler };
}

export function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** compatibility_date / compatibility_flags from wrangler.toml (simple one-line forms). */
export function parseWranglerCompat(toml) {
  const date = toml.match(/^\s*compatibility_date\s*=\s*"([^"]+)"/m)?.[1];
  const flagsRaw = toml.match(/^\s*compatibility_flags\s*=\s*\[([^\]]*)\]/m)?.[1] ?? "";
  const flags = [...flagsRaw.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  if (!date) throw new Error("wrangler.toml has no compatibility_date");
  return { compatibility_date: date, compatibility_flags: flags };
}

/**
 * The single-module Worker that "Cloudflare key" updates upload: exactly what
 * `wrangler deploy` would upload, from `wrangler deploy --dry-run --outdir`.
 */
export function buildWorker(root, config) {
  const out = mkdtempSync(join(tmpdir(), "paperboy-worker-"));
  try {
    const args = ["deploy", "--dry-run", "--outdir", out];
    if (config) args.push("--config", config);
    execFileSync(join(root, "node_modules", ".bin", "wrangler"), args, {
      cwd: root,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
    });
    const modules = readdirSync(out).filter(f => /\.(m?js|wasm)$/.test(f));
    if (modules.length !== 1 || modules[0] !== "index.js") {
      throw new Error(`expected a single index.js from wrangler, got: ${modules.join(", ")}`);
    }
    return readFileSync(join(out, "index.js"), "utf8");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** installer/worker.js: the stateless installer Worker, pasted into a new dashboard Worker. */
export function buildInstaller(root) {
  return buildWorker(root, join(root, "installer", "wrangler.toml"));
}

/**
 * Returns the exact text of update/bundle.json, update/version.json,
 * update/manifest.json and update/worker.js.
 */
export function buildRelease(root, files = trackedFiles(root), workerText = buildWorker(root)) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const log = parseChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"));
  if (log.version !== pkg.version) {
    throw new Error(`package.json is ${pkg.version} but the top CHANGELOG.md entry is ${log.version}`);
  }
  const managed = files.filter(isManagedPath).sort();
  const contents = {};
  for (const path of managed) {
    const buf = readFileSync(join(root, path));
    const text = buf.toString("utf8");
    if (Buffer.from(text, "utf8").compare(buf) !== 0 || text.includes("\u0000")) {
      throw new Error(`${path} is not UTF-8 text; the update bundle only carries text files`);
    }
    contents[path] = text;
  }
  const bundleText = JSON.stringify({ version: pkg.version, files: contents }) + "\n";
  const version = {
    version: pkg.version,
    released: log.released,
    notes: log.notes,
    bundle: "update/bundle.json",
    sha256: sha256(bundleText),
    worker: "update/worker.js",
    worker_sha256: sha256(workerText),
    main_module: "worker.js",
    // Workers AI embedding model chain; installed bots adopt this on update
    // check, so a renamed/removed Cloudflare model needs no code release.
    aiModels: ["@cf/baai/bge-m3", "@cf/baai/bge-base-en-v1.5", "@cf/baai/bge-small-en-v1.5"],
    ...parseWranglerCompat(readFileSync(join(root, "wrangler.toml"), "utf8")),
  };
  if (log.wranglerChanges.length) version.wrangler_changes = log.wranglerChanges;
  const versionText = JSON.stringify(version, null, 2) + "\n";
  const manifestText = JSON.stringify(managed, null, 2) + "\n";
  return { bundleText, versionText, manifestText, workerText, managed };
}
