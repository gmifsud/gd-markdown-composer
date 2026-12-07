// Builds and packages the desktop app with one build number for everything:
// the page (About dialog, web build), the server bundle and the installer.
//
//   bun run package            current platform
//   bun run package:publish    build, package, and publish to GitHub Releases
//   bun run package --win      any electron-builder arguments pass through
//
// Locally the number is one past package.json's buildNumber and every build in
// electron-dist/, saved back only when packaging succeeds (commit that
// change). In CI it is BUILD_NUMBER or GITHUB_RUN_NUMBER and package.json is
// left alone.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const {
  applyEnvFiles,
  fullVersion,
  hasPublishToken,
  isExplicitPublish,
  nextBuild,
} = require("./version-info.cjs");

const root = path.resolve(import.meta.dirname, "..");
const env = { ...process.env };
applyEnvFiles(
  [
    path.join(root, "electron-builder.env"),
    path.join(root, ".env.local"),
    path.join(root, ".env"),
  ],
  env,
);

const extraArgs = process.argv.slice(2);
if (isExplicitPublish(extraArgs) && !hasPublishToken(env)) {
  console.error(
    "[package] Missing GH_TOKEN for publishing. Add GH_TOKEN=... to electron-builder.env (or .env.local), or set GH_TOKEN in CI.",
  );
  process.exit(1);
}

const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

// Builds already packaged here (electron-dist/<full version>/), so a
// buildNumber lost from package.json can't make a number repeat or go back.
const distDir = path.join(root, "electron-dist");
const packaged = existsSync(distDir) ? readdirSync(distDir) : [];
const { buildNumber, persist } = nextBuild(pkg, env, packaged);
const version = fullVersion(pkg.version, buildNumber);
env.BUILD_NUMBER = buildNumber;
console.log(`[package] Version ${version}${persist ? "" : " (CI build number)"}`);

function run(cmd) {
  console.log(`[package] ${cmd.join(" ")}`);
  const result = Bun.spawnSync(cmd, { cwd: root, env, stdio: ["inherit", "inherit", "inherit"] });
  if (result.exitCode !== 0) {
    console.error(`[package] Failed (exit ${result.exitCode}); build number left at ${pkg.buildNumber ?? 0}.`);
    process.exit(result.exitCode ?? 1);
  }
}

run(["bun", "run", "build"]);
run(["bunx", "electron-builder", "--config", "electron-builder.yml", ...extraArgs]);

if (persist) {
  // Re-read so edits made while packaging aren't lost.
  const latest = JSON.parse(readFileSync(pkgPath, "utf8"));
  latest.buildNumber = Number(buildNumber);
  writeFileSync(pkgPath, JSON.stringify(latest, null, 2) + "\n", "utf8");
  console.log(`[package] Saved buildNumber ${buildNumber} to package.json — commit it with this release.`);
}
console.log(`[package] Done: electron-dist/${version}/`);
