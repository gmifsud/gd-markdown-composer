import { test, expect } from "bun:test";
import { bumpVersion, fullVersion, highestPackagedBuild, nextBuild, resolveBuildNumber } from "./version-info.cjs";

test("the page and the installer read the same build number", () => {
  expect(resolveBuildNumber({ buildNumber: 7 }, {})).toBe("7");
  // CI run numbers win over package.json.
  expect(resolveBuildNumber({ buildNumber: 7 }, { BUILD_NUMBER: "42" })).toBe("42");
  expect(resolveBuildNumber({ buildNumber: 7 }, { GITHUB_RUN_NUMBER: "9" })).toBe("9");
  expect(resolveBuildNumber({}, { BUILD_NUMBER: "  " })).toBe("");
});

test("packaging locally takes the next number and saves it afterwards; CI uses its run number", () => {
  expect(nextBuild({ buildNumber: 7 }, {})).toEqual({ buildNumber: "8", persist: true });
  expect(nextBuild({}, {})).toEqual({ buildNumber: "1", persist: true });
  expect(nextBuild({ buildNumber: 7 }, { GITHUB_RUN_NUMBER: "120" })).toEqual({ buildNumber: "120", persist: false });
});

test("the next number is past every build already packaged, even if package.json fell behind", () => {
  // package.json says 1, but electron-dist already holds 1.0.0.2.
  expect(nextBuild({ buildNumber: 1 }, {}, ["1.0.0.1", "1.0.0.2", "win-unpacked", "GD Setup 1.0.0.exe"]))
    .toEqual({ buildNumber: "3", persist: true });
  // Numbers count across versions.
  expect(nextBuild({ version: "1.1.0", buildNumber: 4 }, {}, ["1.0.0.9"])).toEqual({ buildNumber: "10", persist: true });
  // CI run numbers are used as they are.
  expect(nextBuild({ buildNumber: 1 }, { BUILD_NUMBER: "2" }, ["1.0.0.5"])).toEqual({ buildNumber: "2", persist: false });
});

test("highestPackagedBuild reads <major>.<minor>.<patch>.<build> folder names", () => {
  expect(highestPackagedBuild(["1.0.0.1", "1.0.0.12", "2.0.0.3", "1.0.0", "x.1.2.3", ".icon-ico"])).toBe(12);
  expect(highestPackagedBuild([])).toBe(0);
});

test("full version appends the build number when there is one", () => {
  expect(fullVersion("1.2.3", "8")).toBe("1.2.3.8");
  expect(fullVersion("1.2.3", "")).toBe("1.2.3");
});

test("release bumps follow semver", () => {
  expect(bumpVersion("1.2.3", "patch")).toBe("1.2.4");
  expect(bumpVersion("1.2.3", "minor")).toBe("1.3.0");
  expect(bumpVersion("1.2.3", "major")).toBe("2.0.0");
  expect(() => bumpVersion("1.2", "patch")).toThrow();
  expect(() => bumpVersion("1.2.3", "huge" as never)).toThrow();
});
