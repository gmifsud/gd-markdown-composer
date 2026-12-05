import { beforeEach, expect, test } from "bun:test";
import {
  cancelEditorFocus, keepTabModes, keepTabStates, moveTabMode, moveTabState, normalizeTabModes,
  editsToLeave, requestEditorFocus, resetTabStates, resumeUnsaved, tabState, takeEditorFocus, withTabMode,
} from "./tab-state";
import type { SavedEditor } from "@/components/editor/cm/editor-state";

const editor = (name: string) => ({ name }) as unknown as SavedEditor;

beforeEach(resetTabStates);

// ── Layout per tab ───────────────────────────────────────────────────────────

test("setting one tab's layout leaves the others alone", () => {
  const modes = { "db:1": "split", "db:2": "edit" } as const;
  expect(withTabMode(modes, "db:1", "preview")).toEqual({ "db:1": "preview", "db:2": "edit" });
});

test("setting the same layout again returns the same object", () => {
  const modes = { "db:1": "split" } as const;
  expect(withTabMode(modes, "db:1", "split")).toBe(modes);
});

test("a moved file keeps its layout", () =>
  expect(moveTabMode({ "file:/a": "edit", "db:1": "split" }, "file:/a", "file:/b"))
    .toEqual({ "file:/b": "edit", "db:1": "split" }));

test("layouts of closed tabs are dropped", () => {
  expect(keepTabModes({ "db:1": "edit", "db:2": "split" }, ["db:2"])).toEqual({ "db:2": "split" });
  const modes = { "db:1": "edit" } as const;
  expect(keepTabModes(modes, ["db:1", "db:2"])).toBe(modes);
});

test("stored layouts are cleaned: unknown layouts and closed tabs go", () => {
  expect(normalizeTabModes({ "db:1": "edit", "db:2": "sideways", "db:3": "split" }, ["db:1", "db:2"]))
    .toEqual({ "db:1": "edit" });
  expect(normalizeTabModes(undefined, ["db:1"])).toEqual({});
  expect(normalizeTabModes(["edit"], ["0"])).toEqual({});
});

// ── Editor state per tab (this session) ──────────────────────────────────────

test("each tab has its own editor state, kept after its editor is gone", () => {
  tabState("db:1").current = editor("one");
  tabState("db:2").current = editor("two");
  expect(tabState("db:1").current).toEqual(editor("one"));
  expect(tabState("db:2").current).toEqual(editor("two"));
  expect(tabState("db:3").current).toBeNull();
});

test("closing a tab forgets its state", () => {
  tabState("db:1").current = editor("one");
  tabState("db:1").previewScroll = 120;
  keepTabStates(["db:2"]);
  expect(tabState("db:1").current).toBeNull();
  expect(tabState("db:1").previewScroll).toBe(0);
});

test("a moved file keeps its state, even when its editor saves after the move", () => {
  const open = tabState("file:/a");
  open.current = editor("before");
  moveTabState("file:/a", "file:/b");
  expect(tabState("file:/b").current).toEqual(editor("before"));
  // The old editor unmounts after the move and saves what it had.
  open.current = editor("latest");
  expect(tabState("file:/b").current).toEqual(editor("latest"));
});

test("a new file opened at a moved file's old path starts fresh", () => {
  tabState("file:/a").current = editor("moved");
  moveTabState("file:/a", "file:/b");
  expect(tabState("file:/a").current).toBeNull();
  tabState("file:/a").current = editor("new");
  expect(tabState("file:/b").current).toEqual(editor("moved"));
});

// ── Focus on switching ───────────────────────────────────────────────────────

test("switching to a tab asks for focus once, for that tab only", () => {
  requestEditorFocus("db:1");
  expect(takeEditorFocus("db:2")).toBe(false);
  expect(takeEditorFocus("db:1")).toBe(true);
  expect(takeEditorFocus("db:1")).toBe(false);
});

test("closing a tab cancels a pending focus request", () => {
  requestEditorFocus("db:1");
  cancelEditorFocus();
  expect(takeEditorFocus("db:1")).toBe(false);
});

// ── Unsaved edits left behind ────────────────────────────────────────────────

const snap = (content: string, title = "t") => ({ content, title });

test("nothing left behind: start from what was loaded", () =>
  expect(resumeUnsaved(null, snap("disk"))).toBeNull());

test("edits that were saved after all are not brought back", () =>
  expect(resumeUnsaved({ edits: snap("mine"), base: snap("disk"), conflict: false }, snap("mine"))).toBeNull());

test("the file is as the edits left it: they come back and save as usual", () =>
  expect(resumeUnsaved({ edits: snap("mine"), base: snap("disk"), conflict: false }, snap("disk")))
    .toEqual({ edits: snap("mine"), conflict: false }));

test("the file changed meanwhile: the edits come back without overwriting it", () =>
  expect(resumeUnsaved({ edits: snap("mine"), base: snap("disk"), conflict: false }, snap("theirs")))
    .toEqual({ edits: snap("mine"), conflict: true }));

test("a conflict stays a conflict", () =>
  expect(resumeUnsaved({ edits: snap("mine"), base: snap("disk"), conflict: true }, snap("disk")))
    .toEqual({ edits: snap("mine"), conflict: true }));

test("an unsaved title counts as an edit", () =>
  expect(resumeUnsaved({ edits: snap("same", "New name"), base: snap("same", "Old"), conflict: false }, snap("same", "Old")))
    .toEqual({ edits: snap("same", "New name"), conflict: false }));

test("closing a tab forgets its unsaved edits", () => {
  tabState("db:1").unsaved = { edits: snap("mine"), base: snap("disk"), conflict: true };
  keepTabStates([]);
  expect(tabState("db:1").unsaved).toBeNull();
});

// ── What an editor leaves when it goes away ──────────────────────────────────

const leaving = (patch: Partial<Parameters<typeof editsToLeave>[0]>) => editsToLeave({
  latest: snap("disk"), saved: snap("disk"), conflict: false, saving: false, editable: true, ...patch,
});

test("a clean editor leaves nothing and the next one needn't wait", () =>
  expect(leaving({})).toEqual({ unsaved: null, save: false }));

test("unsaved edits are left with the tab, on the last saved version, and saved", () =>
  expect(leaving({ latest: snap("mine") }))
    .toEqual({ unsaved: { edits: snap("mine"), base: snap("disk"), conflict: false }, save: true }));

test("edits whose save is still on its way are left too, until it is confirmed", () =>
  expect(leaving({ latest: snap("mine"), saving: true }))
    .toEqual({ unsaved: { edits: snap("mine"), base: snap("disk"), conflict: false }, save: true }));

test("a save on its way is waited for even when the text is back to the saved version", () =>
  expect(leaving({ saving: true })).toEqual({ unsaved: null, save: true }));

test("edits paused by a conflict are left, still paused, and not saved", () =>
  expect(leaving({ latest: snap("mine"), conflict: true }))
    .toEqual({ unsaved: { edits: snap("mine"), base: snap("disk"), conflict: true }, save: false }));

test("a read-only editor, or one whose document is gone, leaves nothing", () =>
  expect(leaving({ latest: snap("mine"), editable: false })).toEqual({ unsaved: null, save: false }));
