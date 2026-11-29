'use strict';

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

module.exports = { resolveBuildNumber, nextBuild, highestPackagedBuild, fullVersion, bumpVersion };
