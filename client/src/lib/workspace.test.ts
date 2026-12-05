import { expect, test } from "bun:test";
import { allTabs, focusedPane, type PaneState } from "./panes";
import {
  createLiveWorkspace, parseStoredWorkspace, urlSync, workspaceReducer, type WorkspaceState,
} from "./workspace";

/** A workspace with two side-by-side panes: p1 holds db:1 and db:2, p2 holds db:3. */
function twoPanes(focused: "p1" | "p2" = "p1"): WorkspaceState {
  const paneState: PaneState = {
    panes: [
      { id: "p1", tabs: ["db:1", "db:2"], active: "db:1" },
      { id: "p2", tabs: ["db:3"], active: "db:3" },
    ],
    layout: {
      kind: "split", direction: "row", sizes: [50, 50],
      children: [{ kind: "pane", pane: "p1" }, { kind: "pane", pane: "p2" }],
    },
    focused,
  };
  return parseStoredWorkspace(JSON.stringify({ paneState }));
}

const pane = (state: WorkspaceState, id: string) => state.paneState.panes.find(p => p.id === id);

test("a saved workspace from before panes loads as one pane holding its tabs", () => {
  const state = parseStoredWorkspace(JSON.stringify({ openTabs: ["db:1", "db:2"] }));
  expect(state.paneState.panes).toHaveLength(1);
  expect(state.paneState.panes[0].tabs).toEqual(["db:1", "db:2"]);
  expect(state.openTabs).toEqual(["db:1", "db:2"]);
});

test("opening a document already in pane p2 focuses p2", () => {
  const state = workspaceReducer(twoPanes("p1"), { type: "open", uri: "db:3" });
  expect(state.paneState.focused).toBe("p2");
  expect(focusedPane(state.paneState).active).toBe("db:3");
  expect(pane(state, "p1")!.tabs).toEqual(["db:1", "db:2"]);
});

test("navigating to a document in no pane opens it in the focused pane", () => {
  const state = workspaceReducer(twoPanes("p2"), { type: "open", uri: "db:9" });
  expect(state.paneState.panes).toHaveLength(2);
  expect(state.paneState.focused).toBe("p2");
  expect(pane(state, "p2")).toEqual({ id: "p2", tabs: ["db:3", "db:9"], active: "db:9" });
  expect(state.openTabs).toEqual(allTabs(state.paneState));
  expect(state.recent[0]).toBe("db:9");
});

test("pruneDb removes deleted documents from their panes and collapses a pane left empty", () => {
  const state = workspaceReducer(twoPanes("p2"), { type: "pruneDb", existingIds: [1] });
  expect(state.paneState.panes).toEqual([{ id: "p1", tabs: ["db:1"], active: "db:1" }]);
  expect(state.paneState.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(state.paneState.focused).toBe("p1");
  expect(state.openTabs).toEqual(["db:1"]);
});

test("close keeps openTabs equal to allTabs(paneState)", () => {
  const state = workspaceReducer(twoPanes(), { type: "close", uris: ["db:1"] });
  expect(pane(state, "p1")).toEqual({ id: "p1", tabs: ["db:2"], active: "db:2" });
  expect(state.openTabs).toEqual(allTabs(state.paneState));
  expect(state.openTabs).toEqual(["db:2", "db:3"]);
});

test("retarget follows the move inside its pane", () => {
  const start = parseStoredWorkspace(JSON.stringify({
    pinned: ["file:/a/x.md"],
    paneState: {
      panes: [
        { id: "p1", tabs: ["db:1"], active: "db:1" },
        { id: "p2", tabs: ["file:/b.md", "file:/a/x.md", "file:/c.md"], active: "file:/a/x.md" },
      ],
      layout: {
        kind: "split", direction: "row", sizes: [50, 50],
        children: [{ kind: "pane", pane: "p1" }, { kind: "pane", pane: "p2" }],
      },
      focused: "p1",
    },
  }));
  const state = workspaceReducer(start, { type: "retarget", from: "file:/a/x.md", to: "file:/d/x.md" });
  expect(pane(state, "p2")).toEqual({ id: "p2", tabs: ["file:/b.md", "file:/d/x.md", "file:/c.md"], active: "file:/d/x.md" });
  expect(pane(state, "p1")).toBe(pane(start, "p1"));
  expect(state.pinned).toEqual(["file:/d/x.md"]);
  expect(state.openTabs).toEqual(allTabs(state.paneState));
});

test("closePane moves pinned tabs and tabs hidden by explorer groups to the sibling, and closes the rest", () => {
  const start = parseStoredWorkspace(JSON.stringify({
    pinned: ["db:3"],
    groups: [{ id: "g", name: "Hidden", folders: ["/hid"], hidden: true, collapsed: false }],
    tabModes: { "db:4": "edit", "db:1": "preview" },
    paneState: {
      panes: [
        { id: "p1", tabs: ["db:1"], active: "db:1" },
        { id: "p2", tabs: ["db:3", "file:/hid/a.md", "db:4"], active: "db:4" },
      ],
      layout: {
        kind: "split", direction: "row", sizes: [50, 50],
        children: [{ kind: "pane", pane: "p1" }, { kind: "pane", pane: "p2" }],
      },
      focused: "p2",
    },
  }));
  const state = workspaceReducer(start, { type: "closePane", id: "p2", caseInsensitive: false });
  expect(state.paneState.panes).toEqual([{ id: "p1", tabs: ["db:1", "db:3", "file:/hid/a.md"], active: "db:1" }]);
  expect(state.paneState.focused).toBe("p1");
  expect(state.openTabs).toEqual(allTabs(state.paneState));
  expect(state.pinned).toEqual(["db:3"]);
  expect(state.tabModes).toEqual({ "db:1": "preview" });
});

test("split down moves the focused pane's active tab into a new pane below it", () => {
  const state = workspaceReducer(twoPanes("p1"), { type: "split", direction: "down" });
  expect(pane(state, "p1")).toEqual({ id: "p1", tabs: ["db:2"], active: "db:2" });
  const made = state.paneState.panes.find(p => p.id !== "p1" && p.id !== "p2")!;
  expect(made).toEqual({ id: made.id, tabs: ["db:1"], active: "db:1" });
  expect(state.paneState.focused).toBe(made.id);
  const layout = state.paneState.layout as Extract<PaneState["layout"], { kind: "split" }>;
  expect(layout.children[0]).toEqual({
    kind: "split", direction: "column", sizes: [50, 50],
    children: [{ kind: "pane", pane: "p1" }, { kind: "pane", pane: made.id }],
  });
  expect(state.openTabs).toEqual(allTabs(state.paneState));
});

test("split does nothing when the focused pane has only one tab", () => {
  const start = twoPanes("p2");
  expect(workspaceReducer(start, { type: "split", direction: "down" })).toBe(start);
  expect(workspaceReducer(start, { type: "split", direction: "right" })).toBe(start);
});

test("moveTabToNextPane moves the active tab to the next pane in reading order, wrapping round", () => {
  const forward = workspaceReducer(twoPanes("p1"), { type: "moveTabToNextPane" });
  expect(pane(forward, "p2")).toEqual({ id: "p2", tabs: ["db:3", "db:1"], active: "db:1" });
  expect(forward.paneState.focused).toBe("p2");
  // From the last pane it wraps to the first; p2 is left empty, so it closes.
  const wrapped = workspaceReducer(twoPanes("p2"), { type: "moveTabToNextPane" });
  expect(wrapped.paneState.panes).toEqual([{ id: "p1", tabs: ["db:1", "db:2", "db:3"], active: "db:3" }]);
  expect(wrapped.paneState.focused).toBe("p1");
  expect(wrapped.openTabs).toEqual(allTabs(wrapped.paneState));
});

test("moveTabToNextPane does nothing with one pane", () => {
  const start = parseStoredWorkspace(JSON.stringify({ openTabs: ["db:1", "db:2"] }));
  expect(workspaceReducer(start, { type: "moveTabToNextPane" })).toBe(start);
});

// ── The URL and the live state ───────────────────────────────────────────────

const oneTab = () => parseStoredWorkspace(JSON.stringify({ openTabs: ["db:1"] }));

test("deleting the only tab: the render of \"/\" that comes before the reducer update reopens nothing", () => {
  const live = createLiveWorkspace(oneTab(), "db:1");
  // close([db:1]) from a delete's onSuccess: the action applies, then navigates to "/".
  live.apply({ type: "close", uris: ["db:1"] });
  live.urlUri = null;
  // wouter's location renders first, while React's state still holds db:1;
  // the render passes only its URL, so the live state stays closed.
  live.rendered(null);
  expect(live.state.openTabs).toEqual([]);
  expect(urlSync(live.state, null, true)).toEqual({ kind: "none" });
  // Then the reducer update renders: still nothing to do.
  live.rendered(null);
  expect(urlSync(live.state, null, false)).toEqual({ kind: "none" });
});

test("closing the active tab: the neighbour's URL rendering first opens nothing", () => {
  const live = createLiveWorkspace(parseStoredWorkspace(JSON.stringify({ openTabs: ["db:1", "db:2"] })), "db:1");
  live.apply({ type: "close", uris: ["db:1"] });
  live.urlUri = "db:2";
  live.rendered("db:2");
  expect(urlSync(live.state, "db:2", true)).toEqual({ kind: "none" });
  expect(live.state.openTabs).toEqual(["db:2"]);
});

test("a render whose URL hasn't moved can't undo an action's navigation", () => {
  const live = createLiveWorkspace(oneTab(), "db:1");
  live.urlUri = "db:2"; // an action navigated
  live.rendered("db:1"); // a render that hasn't seen it
  expect(live.urlUri).toBe("db:2");
  live.rendered("db:3"); // a navigation from outside
  expect(live.urlUri).toBe("db:3");
});

test("urlSync opens a document the URL moved to, and fills \"/\" with the focused document", () => {
  const state = oneTab();
  expect(urlSync(state, "db:7", true)).toEqual({ kind: "open", uri: "db:7" });
  expect(urlSync(state, null, true)).toEqual({ kind: "show", uri: "db:1" });
  expect(urlSync(state, "db:7", false)).toEqual({ kind: "show", uri: "db:1" });
  expect(urlSync(state, "db:1", true)).toEqual({ kind: "none" });
});
