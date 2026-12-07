'use strict';

const fs = require('fs');

/**
 * One place that decides the app's version, shared by the Vite build (the
 * version the page shows), electron-builder (the installer and file version)
 * and the packaging and release scripts, so they can never disagree.
 *
 * Version: `version` in package.json (semver), changed only by a release bump.
 * Build number: `buildNumber` in package.json, raised by one for every local
 * desktop package; CI uses its run number instead (BUILD_NUMBER or
 * GITHUB_RUN_NUMBER). Full version: "<version>.<buildNumber>".
 */

/** The CI run number, if this build runs in CI. */
function ciBuildNumber(env) {
  const value = String(env.BUILD_NUMBER || env.GITHUB_RUN_NUMBER || '').trim();
  return value;
}

/** The build number to stamp on what is being built now ("" if none). */
function resolveBuildNumber(pkg, env) {
  return ciBuildNumber(env) || (pkg.buildNumber ? String(pkg.buildNumber) : '');
}

/**
 * The highest build number among packaged output folders, which are named
 * after the full version ("1.0.0.2"); 0 if there are none.
 */
function highestPackagedBuild(names) {
  let highest = 0;
  for (const name of names) {
    const match = /^\d+\.\d+\.\d+\.(\d+)$/.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

/**
 * The number for a new desktop package. Locally it is one past both
 * package.json's buildNumber and every build already packaged (`packaged`:
 * the electron-dist folder names), so a buildNumber that was lost or reverted
 * can never reuse a number or go backwards. It is written to package.json
 * once packaging succeeds (`persist`). In CI it is the run number.
 */
function nextBuild(pkg, env, packaged = []) {
  const ci = ciBuildNumber(env);
  if (ci) return { buildNumber: ci, persist: false };
  const last = Math.max(Number(pkg.buildNumber) || 0, highestPackagedBuild(packaged));
  return { buildNumber: String(last + 1), persist: true };
}

function fullVersion(version, buildNumber) {
  return buildNumber ? `${version}.${buildNumber}` : version;
}

const PARTS = ['major', 'minor', 'patch'];

/** "1.2.3" + "minor" → "1.3.0". */
function bumpVersion(version, part) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  if (!match) throw new Error(`"${version}" is not a major.minor.patch version`);
  const index = PARTS.indexOf(part);
  if (index < 0) throw new Error(`Unknown part "${part}": use major, minor or patch`);
  const numbers = match.slice(1).map(Number);
  numbers[index] += 1;
  for (let i = index + 1; i < 3; i++) numbers[i] = 0;
  return numbers.join('.');
}

/** Parses KEY=VALUE lines from an env file (ignoring comments and blank lines). */
function parseEnvFile(content) {
  const result = {};
  for (const rawLine of String(content).split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trimStart();
    const eqIndex = line.indexOf('=');
    if (eqIndex < 1) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const closing = value.indexOf(quote, 1);
      if (closing >= 1) {
        value = value.slice(1, closing);
      }
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    result[key] = value;
  }
  return result;
}

/**
 * Loads env files into `env` in order without overriding variables that are
 * already set to a non-empty value (so CI env vars always take precedence).
 */
function applyEnvFiles(filePaths, env) {
  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) continue;
    const parsed = parseEnvFile(fs.readFileSync(filePath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (!env[key]) env[key] = value;
    }
  }
}

/** True when a GitHub publish token is configured in `env`. */
function hasPublishToken(env) {
  return Boolean(String(env.GITHUB_RELEASE_TOKEN || env.GH_TOKEN || env.GITHUB_TOKEN || '').trim());
}

/** True when CLI args explicitly request `--publish always` (or `-p always`). */
function isExplicitPublish(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--publish' || arg === '-p') {
      if (args[i + 1] === 'always') return true;
    } else if (arg.startsWith('--publish=')) {
      if (arg.slice('--publish='.length) === 'always') return true;
    } else if (arg.startsWith('-p=')) {
      if (arg.slice('-p='.length) === 'always') return true;
    }
  }
  return false;
}

module.exports = {
  resolveBuildNumber,
  nextBuild,
  highestPackagedBuild,
  fullVersion,
  bumpVersion,
  parseEnvFile,
  applyEnvFiles,
  hasPublishToken,
  isExplicitPublish,
};
