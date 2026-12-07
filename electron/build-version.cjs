'use strict';

const fs = require('fs');
const path = require('path');
const { applyEnvFiles, fullVersion, nextBuild } = require('../script/version-info.cjs');

/**
 * electron-builder config: stamps the installer and executable with the full
 * version (e.g. 1.0.1.4) and writes the build number into the packaged
 * package.json, where electron/main.cjs reads it for the About dialog.
 *
 * - When run via `bun run package` or CI (BUILD_NUMBER / GITHUB_RUN_NUMBER is
 *   set), uses that exact build number without saving package.json again.
 * - When `electron-builder` is invoked directly without BUILD_NUMBER, picks the
 *   next build number past package.json and electron-dist/, and saves it back to
 *   package.json once packaging succeeds.
 */
module.exports = function resolveBuildVersionConfig() {
  if (globalThis.__mdcBuildVersionConfig) {
    return globalThis.__mdcBuildVersionConfig;
  }

  const root = path.resolve(__dirname, '..');
  applyEnvFiles(
    [
      path.join(root, 'electron-builder.env'),
      path.join(root, '.env.local'),
      path.join(root, '.env'),
    ],
    process.env,
  );

  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  const distDir = path.join(root, 'electron-dist');
  const packaged = fs.existsSync(distDir) ? fs.readdirSync(distDir) : [];
  const { buildNumber, persist } = nextBuild(pkg, process.env, packaged);
  const buildVersion = fullVersion(String(pkg.version || '1.0.0'), buildNumber);

  console.log(`[build-version] Packaging version ${buildVersion}${buildNumber ? ` (build #${buildNumber})` : ''}`);

  const config = {
    ...(buildNumber ? { buildNumber } : {}),
    buildVersion,
    extraMetadata: { buildNumber },
    ...(persist
      ? {
          afterAllArtifactBuild: () => {
            const latest = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
            latest.buildNumber = Number(buildNumber);
            fs.writeFileSync(pkgPath, JSON.stringify(latest, null, 2) + '\n', 'utf8');
            console.log(`[build-version] Saved buildNumber ${buildNumber} to package.json`);
            return [];
          },
        }
      : {}),
  };

  globalThis.__mdcBuildVersionConfig = config;
  return config;
};
