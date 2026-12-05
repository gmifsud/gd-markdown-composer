import { afterEach, describe, expect, test } from "bun:test";
import {
  TAB_DRAG_TYPE, beginTabDrag, dropTab, endTabDrag, isTabDrag, isTabDragging, paneShortcut, type ShortcutKey,
} from "./pane-input";
import { takePaneFocusRequest } from "./pane-focus";
import { singlePane, type Edge, type PaneState } from "./panes";
import { resetTabStates, takeEditorFocus } from "./tab-state";

describe("isTabDrag", () => {
  test("only drags carrying a tab", () => {
    expect(isTabDrag([TAB_DRAG_TYPE])).toBe(true);
    expect(isTabDrag(["text/plain", TAB_DRAG_TYPE])).toBe(true);
    expect(isTabDrag(["Files"])).toBe(false);
    expect(isTabDrag(["application/x-mdc-folder"])).toBe(false);
    expect(isTabDrag([])).toBe(false);
    expect(isTabDrag(null)).toBe(false);
  });
});

describe("paneShortcut", () => {
  const key = (k: Partial<ShortcutKey>): ShortcutKey => ({
    key: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...k,
  });

  test("Mod+1…Mod+4 focus panes 1–4", () => {
    expect(paneShortcut(key({ key: "1", code: "Digit1", ctrlKey: true }))).toEqual({ kind: "focus", index: 0 });
    expect(paneShortcut(key({ key: "4", code: "Digit4", metaKey: true }))).toEqual({ kind: "focus", index: 3 });
  });

  test("the physical key counts (AZERTY types & for 1)", () => {
    expect(paneShortcut(key({ key: "&", code: "Digit1", ctrlKey: true }))).toEqual({ kind: "focus", index: 0 });
    expect(paneShortcut(key({ key: "2", ctrlKey: true }))).toEqual({ kind: "focus", index: 1 });
  });

  test("Mod+\\ splits right", () => {
    expect(paneShortcut(key({ key: "\\", code: "Backslash", ctrlKey: true }))).toEqual({ kind: "splitRight" });
    expect(paneShortcut(key({ key: "\\", metaKey: true }))).toEqual({ kind: "splitRight" });
  });

  test("other keys and modifiers are not pane shortcuts", () => {
    expect(paneShortcut(key({ key: "5", code: "Digit5", ctrlKey: true }))).toBeNull();
    expect(paneShortcut(key({ key: "0", code: "Digit0", ctrlKey: true }))).toBeNull();
    expect(paneShortcut(key({ key: "1", code: "Digit1" }))).toBeNull();
    expect(paneShortcut(key({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(paneShortcut(key({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))).toBeNull();
    // Shift+Mod+\ is the editor's "go to matching bracket".
    expect(paneShortcut(key({ key: "|", code: "Backslash", ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  test("keys someone else handled are left alone", () => {
    expect(paneShortcut(key({ key: "1", code: "Digit1", ctrlKey: true, defaultPrevented: true }))).toBeNull();
    expect(paneShortcut(key({ key: "\\", code: "Backslash", ctrlKey: true, defaultPrevented: true }))).toBeNull();
  });
});

describe("tab drag state", () => {
  afterEach(() => endTabDrag());

  const fakeData = () => {
    const data: Record<string, string> = {};
    return {
      data,
      transfer: { setData: (type: string, value: string) => { data[type] = value; }, effectAllowed: "all" } as unknown as DataTransfer,
    };
  };

  test("a drag carries the tab's URI and shows the drop zones just after it starts", async () => {
    const { data, transfer } = fakeData();
    beginTabDrag(transfer, "file:/a.md");
    expect(data[TAB_DRAG_TYPE]).toBe("file:/a.md");
    expect(transfer.effectAllowed).toBe("move");
    expect(isTabDragging()).toBe(false);
    await new Promise(r => setTimeout(r, 5));
    expect(isTabDragging()).toBe(true);
    endTabDrag();
    expect(isTabDragging()).toBe(false);
  });

  test("a drag that ends at once never shows the drop zones", async () => {
    beginTabDrag(fakeData().transfer, "file:/a.md");
    endTabDrag();
    await new Promise(r => setTimeout(r, 5));
    expect(isTabDragging()).toBe(false);
  });
});

describe("dropTab", () => {
  const g = globalThis as { document?: unknown };
  const realDocument = g.document;
  afterEach(() => {
    g.document = realDocument;
    resetTabStates();
    takePaneFocusRequest();
  });

  /** The dragged tab, in pane p1, has DOM focus (a mousedown on it focuses it). */
  const withFocusInPane = (pane: string) => {
    const body = {};
    g.document = {
      body,
      activeElement: { closest: () => ({ getAttribute: () => pane }) },
    };
  };

  const twoTabs = (): PaneState => singlePane(["a", "b"], "a");

  test("a drop that moves the tab moves it, and the caret follows it", () => {
    withFocusInPane("p1");
    const moves: [string, string, Edge | undefined][] = [];
    dropTab(twoTabs(), (uri, target, edge) => moves.push([uri, target, edge]), "a", "p1", "right");
    expect(moves).toEqual([["a", "p1", "right"]]);
    expect(takePaneFocusRequest()?.from).toBe("p1");
    expect(takeEditorFocus("a")).toBe(true);
  });

  test("a drop that changes nothing does nothing", () => {
    withFocusInPane("p1");
    const moves: unknown[] = [];
    // Into the pane that already holds it.
    dropTab(twoTabs(), (...args) => moves.push(args), "a", "p1");
    // Splitting a pane's only tab off itself.
    dropTab(singlePane(["a"], "a"), (...args) => moves.push(args), "a", "p1", "left");
    expect(moves).toEqual([]);
    expect(takePaneFocusRequest()).toBeNull();
    expect(takeEditorFocus("a")).toBe(false);
  });
});
