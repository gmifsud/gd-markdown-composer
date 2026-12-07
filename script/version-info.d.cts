// Types for version-info.cjs (used by vite.config.ts).
interface PackageVersionFields {
  version?: string;
  buildNumber?: number | string;
}
type Env = Record<string, string | undefined>;

declare const versionInfo: {
  resolveBuildNumber(pkg: PackageVersionFields, env: Env): string;
  nextBuild(pkg: PackageVersionFields, env: Env, packaged?: string[]): { buildNumber: string; persist: boolean };
  highestPackagedBuild(names: string[]): number;
  fullVersion(version: string, buildNumber: string): string;
  bumpVersion(version: string, part: "major" | "minor" | "patch"): string;
  parseEnvFile(content: string): Record<string, string>;
  applyEnvFiles(filePaths: string[], env: Env): void;
  hasPublishToken(env: Env): boolean;
  isExplicitPublish(args: string[]): boolean;
};
export = versionInfo;
