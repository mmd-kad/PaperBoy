// The committed update/ files must match the tree, so a release can never ship a
// stale bundle. Fix a failure with: git add -A && npm run release:bundle
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
// @ts-ignore - plain .mjs helper shared with scripts/release-bundle.mjs
import { buildRelease, buildInstaller, isManagedPath, parseChangelog } from "../scripts/bundle-lib.mjs";

const root = join(__dirname, "..");
let inGit = false;
try {
  execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, stdio: "ignore" });
  inGit = existsSync(join(root, "update/version.json")) && existsSync(join(root, "update/bundle.json"));
} catch {
  inGit = false;
}

describe("update bundle", () => {
  it("never ships the owner's config, CI or the update files", () => {
    expect(isManagedPath("wrangler.toml")).toBe(false);
    expect(isManagedPath(".dev.vars.example")).toBe(false);
    expect(isManagedPath(".github/workflows/ci.yml")).toBe(false);
    expect(isManagedPath("update/bundle.json")).toBe(false);
    expect(isManagedPath("test/bot-flow.test.ts")).toBe(false);
    expect(isManagedPath("installer/src/index.ts")).toBe(false);
    expect(isManagedPath("installer/worker.js")).toBe(false);
    expect(isManagedPath("src/index.ts")).toBe(true);
  });

  it("reads notes and manual steps from the changelog", () => {
    const log = parseChangelog("# x\n\n## 2.0.0 — 2027-01-02\n\n- One\n- Two\n\n### Manual wrangler steps\n- Change cron\n\n## 1.0.0\n- old\n");
    expect(log).toEqual({ version: "2.0.0", released: "2027-01-02", notes: ["One", "Two"], wranglerChanges: ["Change cron"] });
  });

  it.runIf(inGit)("committed update/ files match the current tree (worker.js rebuilt with wrangler)", () => {
    const fresh = buildRelease(root);
    const version = JSON.parse(fresh.versionText);
    expect(version).toMatchObject({ worker: "update/worker.js", main_module: "worker.js", compatibility_flags: [] });
    // Pasteable into a dashboard "Hello World" Worker: no Node.js built-in imports.
    expect(/^\s*import\s[^;]*["']node:/m.test(fresh.workerText)).toBe(false);
    expect(/(?:from|import\()\s*["'](?:node:)?(?:stream|events|process|buffer|crypto|util)["']/.test(fresh.workerText)).toBe(false);
    expect(readFileSync(join(root, "update/worker.js"), "utf8") === fresh.workerText).toBe(true);
    expect(readFileSync(join(root, "update/version.json"), "utf8")).toBe(fresh.versionText);
    expect(readFileSync(join(root, "update/manifest.json"), "utf8")).toBe(fresh.manifestText);
    expect(readFileSync(join(root, "update/bundle.json"), "utf8") === fresh.bundleText).toBe(true);
  }, 120_000);

  it.runIf(inGit)("committed installer/worker.js matches installer/src (pasteable, no logging)", () => {
    const fresh = buildInstaller(root);
    expect(/^\s*import\s[^;]*["']node:/m.test(fresh)).toBe(false);
    expect(fresh).not.toContain("console.");
    expect(readFileSync(join(root, "installer/worker.js"), "utf8") === fresh).toBe(true);
  }, 120_000);
});
