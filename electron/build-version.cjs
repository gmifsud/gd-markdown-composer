'use strict';

const fs = require('fs');
const path = require('path');
const { fullVersion, resolveBuildNumber } = require('../script/version-info.cjs');

/**
 * electron-builder config: stamps the installer and executable with the full
 * version (e.g. 1.0.0.8) and writes the build number into the packaged
 * package.json, where electron/main.cjs reads it for the About dialog.
 *
 * It uses the same build number the page was built with (BUILD_NUMBER, set by
 * `bun run package` for both steps, or package.json's buildNumber), so the
 * installer and the About dialog always agree. Choosing and saving the next
 * number is the job of script/package-desktop.mjs, not of this file.
 */
module.exports = function resolveBuildVersionConfig() {
  if (globalThis.__mdcBuildVersionConfig) {
    return globalThis.__mdcBuildVersionConfig;
  }

  const pkgPath = path.resolve(__dirname, '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  const buildNumber = resolveBuildNumber(pkg, process.env);
  const buildVersion = fullVersion(String(pkg.version || '1.0.0'), buildNumber);

  console.log(`[build-version] Packaging version ${buildVersion}${buildNumber ? ` (build #${buildNumber})` : ''}`);

  const config = {
    ...(buildNumber ? { buildNumber } : {}),
    buildVersion,
    extraMetadata: { buildNumber },
  };

  globalThis.__mdcBuildVersionConfig = config;
  return config;
};
