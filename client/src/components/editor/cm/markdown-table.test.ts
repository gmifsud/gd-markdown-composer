import { expect, test } from "bun:test";
import { countTables, formatTables, tableEdits } from "./markdown-table";

test("countTables counts tidy and untidy tables, not code or prose", () => {
  expect(countTables("| a   | b   |\n| --- | --- |\n\n| x | y |\n|-|-|\n")).toBe(2);
  expect(countTables("```\n| a | b |\n|-|-|\n```\njust | a pipe\n")).toBe(0);
});

test("columns are padded to line up, following each column's alignment", () =>
  expect(formatTables("| a | bb |\n|---|:-:|\n| ccc | d |\n"))
    .toBe("| a   | bb  |\n| --- | :-: |\n| ccc |  d  |\n"));

test("right alignment and missing outer pipes", () =>
  expect(formatTables("Name | Qty\n:--- | ---:\napple | 3\nfig | 120"))
    .toBe("| Name  | Qty |\n| :---- | --: |\n| apple |   3 |\n| fig   | 120 |"));

test("escaped pipes and code spans stay inside their cell", () =>
  expect(formatTables("| a \\| b | `x` |\n|---|---|\n| 1 | 2 |"))
    .toBe("| a \\| b | `x` |\n| ------ | --- |\n| 1      | 2   |"));

test("short rows are filled in; extra cells are kept, never dropped", () =>
  expect(formatTables("| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |"))
    .toBe("| a   | b   |\n| --- | --- |\n| 1   |     |\n| 1   | 2   | 3 |"));

test("an indented table (in a list) keeps its indent", () =>
  expect(formatTables("- item\n\n  | a | b |\n  |-|-|\n  | long | x |\n"))
    .toBe("- item\n\n  | a    | b   |\n  | ---- | --- |\n  | long | x   |\n"));

test("tables in code blocks and front matter are left alone", () => {
  const text = "---\ntitle: a | b\n---\n```\n| a | b |\n|-|-|\n```\n";
  expect(tableEdits(text)).toEqual([]);
});

test("text without tables, or with tidy tables, needs no edits", () => {
  expect(tableEdits("just | a pipe in prose\n\nand more")).toEqual([]);
  expect(tableEdits("| a   | b   |\n| --- | --- |\n| 1   | 2   |\n")).toEqual([]);
});

test("edits cover only the tables, so the rest of the text keeps its place", () => {
  const text = "intro\n\n| a | b |\n|-|-|\n\noutro";
  const [edit] = tableEdits(text);
  expect(text.slice(0, edit.from)).toBe("intro\n\n");
  expect(text.slice(edit.to)).toBe("\n\noutro");
});

test("Windows line endings are kept", () =>
  expect(formatTables("| a | bb |\r\n|-|-|\r\n| 1 | 2 |\r\n"))
    .toBe("| a   | bb  |\r\n| --- | --- |\r\n| 1   | 2   |\r\n"));

test("a row indented less than the header loses no characters", () =>
  expect(formatTables("  | a | b |\n  |-|-|\n|bb|cc|"))
    .toBe("  | a   | b   |\n  | --- | --- |\n  | bb  | cc  |"));
