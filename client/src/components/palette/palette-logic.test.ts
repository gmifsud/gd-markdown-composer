import { test, expect } from "bun:test";
import {
  buildQuickOpenItems, clampLine, paletteKeyFor, parsePaletteQuery, rankItem, rankRows, swallowedInPalette, type KeyLike,
} from "./palette-logic";

test("prefix parsing", () => {
  expect(parsePaletteQuery(">  save")).toEqual({ mode: "commands", text: "save", line: null });
  expect(parsePaletteQuery("@intro")).toEqual({ mode: "headings", text: "intro", line: null });
  expect(parsePaletteQuery(":12")).toEqual({ mode: "line", text: "12", line: 12 });
  expect(parsePaletteQuery(":")).toEqual({ mode: "line", text: "", line: null });
  expect(parsePaletteQuery(":abc")).toEqual({ mode: "line", text: "abc", line: null });
  expect(parsePaletteQuery(" read ")).toEqual({ mode: "files", text: "read", line: null });
});

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...mods,
});

test("key matching", () => {
  expect(paletteKeyFor(key("p", { ctrlKey: true }))).toBe("files");
  expect(paletteKeyFor(key("p", { metaKey: true }))).toBe("files");
  expect(paletteKeyFor(key("P", { ctrlKey: true, shiftKey: true }))).toBe("commands");
  expect(paletteKeyFor(key("F1"))).toBe("commands");
  expect(paletteKeyFor(key("p", { ctrlKey: true, defaultPrevented: true }))).toBeNull();
  expect(paletteKeyFor(key("p", { ctrlKey: true, altKey: true }))).toBeNull();
  expect(paletteKeyFor(key("p"))).toBeNull();
});

test("clampLine", () => {
  expect(clampLine(0, 10)).toBe(1);
  expect(clampLine(99, 10)).toBe(10);
  expect(clampLine(4, 10)).toBe(4);
});

const docs = [{ id: 1, title: "Notes" }, { id: 2, title: "" }];

test("empty query: tabs then recents, deduped", () => {
  const items = buildQuickOpenItems({
    openTabs: ["db:1", "file:/a/b.md"], recent: ["file:/a/b.md", "file:/c/d.md"],
    documents: docs, folderFiles: ["/x/y.md"], query: "",
  });
  expect(items.map(i => [i.uri, i.source])).toEqual([
    ["db:1", "tab"], ["file:/a/b.md", "tab"], ["file:/c/d.md", "recent"],
  ]);
});

test("with a query: tabs, recents, documents, folder files, deduped by uri", () => {
  const items = buildQuickOpenItems({
    openTabs: ["file:/a/b.md"], recent: ["db:1"],
    documents: docs, folderFiles: ["/a/b.md", "/x/y.md"], query: "y",
  });
  expect(items.map(i => [i.uri, i.source])).toEqual([
    ["file:/a/b.md", "tab"], ["db:1", "recent"], ["db:2", "document"], ["file:/x/y.md", "folder"],
  ]);
});

test("labels and details", () => {
  const items = buildQuickOpenItems({
    openTabs: ["db:1", "db:2", "db:9", "file:/a/b.md"], recent: [], documents: docs, folderFiles: [], query: "",
  });
  expect(items.map(i => [i.label, i.detail])).toEqual([
    ["Notes", "Document"], ["Untitled", "Document"], ["Untitled", "Document"], ["b.md", "/a"],
  ]);
});

test("rows are matched on their keywords, never on the identity value", () => {
  // The value is just an id; "db" must not match every document.
  expect(rankItem("db:12", "db", ["Notes"])).toBe(0);
  expect(rankItem("db:12", "not", ["Notes"])).toBeGreaterThan(0);
  // A file's name outranks a match in its folder path.
  const byName = rankItem("file:/a/src-notes.md", "src", ["src-notes.md", "/a"]);
  const byFolder = rankItem("file:/src/readme.md", "src", ["readme.md", "/src"]);
  expect(byName).toBeGreaterThan(byFolder);
  expect(byFolder).toBeGreaterThan(0);
  // Rows without keywords fall back to their value; an empty query keeps everything.
  expect(rankItem("go-to-line", "line", undefined)).toBeGreaterThan(0);
  expect(rankItem("db:12", "", ["Notes"])).toBe(1);
});

test("keys swallowed inside the palette", () => {
  expect(swallowedInPalette(key("f", { ctrlKey: true }))).toBe(true);
  expect(swallowedInPalette(key("F", { ctrlKey: true, shiftKey: true }))).toBe(true);
  expect(swallowedInPalette(key("h", { metaKey: true }))).toBe(true);
  expect(swallowedInPalette(key("F3"))).toBe(true);
  expect(swallowedInPalette(key("F3", { shiftKey: true }))).toBe(true);
  // The pane shortcuts would focus or split a pane behind the dialog.
  expect(swallowedInPalette(key("1", { ctrlKey: true, code: "Digit1" }))).toBe(true);
  expect(swallowedInPalette(key("4", { metaKey: true, code: "Digit4" }))).toBe(true);
  expect(swallowedInPalette(key("\\", { ctrlKey: true, code: "Backslash" }))).toBe(true);
  // Typing, Ctrl+S (save), the palette's own keys and Ctrl+5 (no pane 5) pass through.
  expect(swallowedInPalette(key("f"))).toBe(false);
  expect(swallowedInPalette(key("s", { ctrlKey: true }))).toBe(false);
  expect(swallowedInPalette(key("p", { ctrlKey: true }))).toBe(false);
  expect(swallowedInPalette(key("5", { ctrlKey: true, code: "Digit5" }))).toBe(false);
  expect(swallowedInPalette(key("1"))).toBe(false);
  expect(swallowedInPalette(key("\\"))).toBe(false);
});

const row = (id: string, keywords: string[]) => ({ id, keywords });
const ids = (rows: { id: string }[]) => rows.map(r => r.id);

test("rankRows: the best match comes first, whichever group it came from", () => {
  // An open tab that barely matches must not beat a document that matches exactly.
  const rows = [row("db:1", ["TabA"]), row("db:2", ["TabB"])];
  expect(ids(rankRows(rows, "TabB", r => r.keywords))).toEqual(["db:2", "db:1"]);
});

test("rankRows: a command named after the query beats one whose category happens to match", () => {
  const rows = [row("file.newJson", ["New JSON Document", "File"]), row("search.find", ["Find in Document", "Search"])];
  expect(ids(rankRows(rows, "find", r => r.keywords))[0]).toBe("search.find");
});

test("rankRows: equal matches keep their order (open tabs before recents and documents)", () => {
  const rows = [row("tab", ["notes.md"]), row("recent", ["notes.md"]), row("doc", ["notes.md"])];
  expect(ids(rankRows(rows, "notes", r => r.keywords))).toEqual(["tab", "recent", "doc"]);
});

test("rankRows: rows that don't match are left out; no query keeps everything in order", () => {
  const rows = [row("a", ["alpha"]), row("b", ["beta"])];
  expect(ids(rankRows(rows, "alp", r => r.keywords))).toEqual(["a"]);
  expect(ids(rankRows(rows, "", r => r.keywords))).toEqual(["a", "b"]);
});
