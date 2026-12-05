// Starts a new release version: bumps `version` in package.json.
//
//   bun run version:bump patch     1.0.0 → 1.0.1
//   bun run version:bump minor     1.0.0 → 1.1.0
//   bun run version:bump major     1.0.0 → 2.0.0
//
// The build number keeps counting up across versions, so every installer's
// file version (e.g. 1.1.0.9) stays unique. Nothing is committed or tagged:
// commit package.json and tag the release (v1.1.0) yourself.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { bumpVersion } = require("./version-info.cjs");

const part = process.argv[2];
const pkgPath = path.resolve(import.meta.dirname, "..", "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

let next;
try {
  next = bumpVersion(pkg.version, part);
} catch (err) {
  console.error(`[version] ${err.message}`);
  console.error("Usage: bun run version:bump <major|minor|patch>");
  process.exit(1);
}

const previous = pkg.version;
pkg.version = next;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
console.log(`[version] ${previous} → ${next}. Commit package.json and tag the release v${next}.`);
