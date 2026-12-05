import { expect, test } from "bun:test";
import { jsonLossRisk, jsonToYaml, sortJsonKeys, sortYamlKeys, yamlToJson } from "./structured-tools";

// ── Guarding against silent data loss ───────────────────────────────────────

test("numbers JavaScript can't hold exactly are a risk", () => {
  expect(jsonLossRisk('{"id": 12345678901234567890}')).toMatch(/too large|precision/i);
  expect(jsonLossRisk('{"x": 0.12345678901234567891}')).toMatch(/precision/i);
  expect(jsonLossRisk('{"id": 9007199254740991, "x": 1.5, "y": -3e5}')).toBeNull();
});

test("numbers inside strings don't count", () =>
  expect(jsonLossRisk('{"id": "12345678901234567890"}')).toBeNull());

test("duplicate keys are a risk (only the last would survive)", () =>
  expect(jsonLossRisk('{"a": 1, "a": 2}')).toMatch(/duplicate/i));

// ── Sort keys ────────────────────────────────────────────────────────────────

test("JSON keys are sorted at every level; arrays keep their order", () =>
  expect(sortJsonKeys('{"b": 1, "a": {"d": [3, 1], "c": true}}'))
    .toBe('{\n  "a": {\n    "c": true,\n    "d": [\n      3,\n      1\n    ]\n  },\n  "b": 1\n}'));

test("JSON sorting keeps the file's indentation and final newline", () =>
  expect(sortJsonKeys('{\n    "b": 1,\n    "a": 2\n}\n')).toBe('{\n    "a": 2,\n    "b": 1\n}\n'));

test("JSON sorting puts item2 before item10", () =>
  expect(sortJsonKeys('{"item10": 1, "item2": 2}')).toBe('{\n  "item2": 2,\n  "item10": 1\n}'));

test("JSON sorting refuses what it would damage", () => {
  expect(() => sortJsonKeys('{"b": 12345678901234567890, "a": 1}')).toThrow(/too large|precision/i);
  expect(() => sortJsonKeys('{"a": 1, "a": 2}')).toThrow(/duplicate/i);
  expect(() => sortJsonKeys("{nope")).toThrow();
});

test("YAML keys are sorted at every level, comments travel with their keys", () =>
  expect(sortYamlKeys("b: 1\n# about a\na:\n  d: 2\n  c: 3\n")).toBe("# about a\na:\n  c: 3\n  d: 2\nb: 1\n"));

test("YAML sorting works on every document of a multi-document file", () =>
  expect(sortYamlKeys("b: 1\na: 2\n---\nz: 1\ny: 2\n")).toBe("a: 2\nb: 1\n---\ny: 2\nz: 1\n"));

test("YAML sorting refuses to break anchors and aliases", () =>
  // Sorting would put the alias (*base) before its anchor (&base).
  expect(() => sortYamlKeys("z: &base 1\na: *base\n")).toThrow(/anchor|alias|meaning/i));

// ── Convert ──────────────────────────────────────────────────────────────────

test("JSON to YAML", () =>
  expect(jsonToYaml('{"name": "app", "ports": [80, 443], "debug": false}'))
    .toBe("name: app\nports:\n  - 80\n  - 443\ndebug: false\n"));

test("JSON to YAML refuses numbers it would change", () =>
  expect(() => jsonToYaml('{"id": 12345678901234567890}')).toThrow(/too large|precision/i));

test("YAML to JSON", () =>
  expect(yamlToJson("name: app\nports:\n  - 80\n# note\ndebug: false\n"))
    .toBe('{\n  "name": "app",\n  "ports": [\n    80\n  ],\n  "debug": false\n}\n'));

test("YAML to JSON refuses values JSON can't hold, and several documents", () => {
  expect(() => yamlToJson("x: .inf\n")).toThrow(/can't be written as JSON|JSON can't/i);
  expect(() => yamlToJson("a: 1\n---\nb: 2\n")).toThrow(/document/i);
  expect(() => yamlToJson("a: [1\n")).toThrow();
});

test("YAML to JSON refuses integers JavaScript can't hold exactly", () => {
  expect(() => yamlToJson("id: 12345678901234567890\n")).toThrow(/too large/i);
  expect(yamlToJson("id: 9007199254740991\n")).toBe('{\n  "id": 9007199254740991\n}\n');
});
