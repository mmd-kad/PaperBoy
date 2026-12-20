// Builds the update bundle that installed bots download when the owner taps
// "Update now". Pure and deterministic, so a test can check the committed files
// are current. No dependencies.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/** Never shipped in an update: the owner's own config, CI, and the update files themselves. */
export function isManagedPath(path) {
  if (path === "wrangler.toml" || path === "wrangler.jsonc" || path === "wrangler.json") return false;
  if (path.startsWith(".dev.vars")) return false;
  if (path.startsWith(".github/")) return false;
  if (path.startsWith("update/")) return false;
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

/** Returns the exact text of update/bundle.json, update/version.json and update/manifest.json. */
export function buildRelease(root, files = trackedFiles(root)) {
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
  };
  if (log.wranglerChanges.length) version.wrangler_changes = log.wranglerChanges;
  const versionText = JSON.stringify(version, null, 2) + "\n";
  const manifestText = JSON.stringify(managed, null, 2) + "\n";
  return { bundleText, versionText, manifestText, managed };
}
