#!/usr/bin/env node
// npm run release:bundle — regenerate update/bundle.json, update/version.json,
// update/manifest.json, update/worker.js and installer/worker.js from the files tracked by git. Run it after `git add -A`
// and after bumping package.json + CHANGELOG.md, then commit the update/ folder.
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRelease, buildInstaller } from "./bundle-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { bundleText, versionText, manifestText, workerText, managed } = buildRelease(root);
mkdirSync(join(root, "update"), { recursive: true });
writeFileSync(join(root, "update/bundle.json"), bundleText);
writeFileSync(join(root, "update/version.json"), versionText);
writeFileSync(join(root, "update/manifest.json"), manifestText);
writeFileSync(join(root, "update/worker.js"), workerText);
const installerText = buildInstaller(root);
writeFileSync(join(root, "installer/worker.js"), installerText);
const v = JSON.parse(versionText);
console.log(`installer/worker.js ${(installerText.length / 1024).toFixed(1)} KiB`);
console.log(`update bundle v${v.version}: ${managed.length} files, ${(bundleText.length / 1024).toFixed(1)} KiB, sha256 ${v.sha256.slice(0, 12)}…; worker.js ${(workerText.length / 1024).toFixed(1)} KiB, sha256 ${v.worker_sha256.slice(0, 12)}…`);
