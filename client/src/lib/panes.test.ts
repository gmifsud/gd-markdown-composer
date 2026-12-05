import { test, expect } from "bun:test";
import {
  MAX_PANES, allTabs, closePane, closeTabs, dropZoneAt, focus, focusedPane, joinAll, moveTab,
  normalizePanes, openIn, paneOf, paneOrder, retarget, setSizes, singlePane, splitPercents, type PaneState,
} from "./panes";

const ids = (ps: PaneState) => ps.panes.map(p => p.id);
const tabsOf = (ps: PaneState, id: string) => ps.panes.find(p => p.id === id)!.tabs;

/** Four panes in a 2x2 grid: a row of two columns, [p1 p3] over [p2 p4] reading across. */
function grid(): PaneState {
  const leaf = (pane: string) => ({ kind: "pane", pane }) as const;
  const column = (a: string, b: string) =>
    ({ kind: "split", direction: "column", children: [leaf(a), leaf(b)], sizes: [50, 50] }) as const;
  return {
    panes: ["p1", "p2", "p3", "p4"].map(id => ({ id, tabs: [id + "a"], active: id + "a" })),
    layout: { kind: "split", direction: "row", children: [column("p1", "p2"), column("p3", "p4")], sizes: [50, 50] },
    focused: "p1",
  };
}

// ── Splitting and opening ────────────────────────────────────────────────────

test("singlePane makes one focused pane p1", () => {
  const ps = singlePane(["a", "b"], "b");
  expect(ps.panes).toEqual([{ id: "p1", tabs: ["a", "b"], active: "b" }]);
  expect(ps.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(ps.focused).toBe("p1");
});

test("a right drop splits into a row with the new pane second, focused", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "right");
  expect(tabsOf(ps, "p1")).toEqual(["a"]);
  expect(tabsOf(ps, "p2")).toEqual(["b"]);
  expect(ps.layout).toEqual({
    kind: "split", direction: "row", sizes: [50, 50],
    children: [{ kind: "pane", pane: "p1" }, { kind: "pane", pane: "p2" }],
  });
  expect(ps.focused).toBe("p2");
});

test("a left drop puts the new pane first", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "left");
  expect(ps.layout).toMatchObject({ direction: "row", children: [{ pane: "p2" }, { pane: "p1" }] });
});

test("a bottom drop splits into a column, a top drop puts the new pane first", () => {
  const base = singlePane(["a", "b"], "b");
  expect(moveTab(base, "b", "p1", "bottom").layout)
    .toMatchObject({ direction: "column", children: [{ pane: "p1" }, { pane: "p2" }] });
  expect(moveTab(base, "b", "p1", "top").layout)
    .toMatchObject({ direction: "column", children: [{ pane: "p2" }, { pane: "p1" }] });
});

test("a new pane takes the smallest unused number", () => {
  let ps = moveTab(singlePane(["a", "b", "c"], "a"), "b", "p1", "right");
  ps = moveTab(ps, "a", "p1", "bottom");
  ps = closePane(ps, "p2", () => true).state; // frees p2
  expect(ids(ps)).toEqual(["p1", "p3"]);
  const next = moveTab(ps, "c", "p3", "right");
  expect(ids(next)).toEqual(["p1", "p3", "p2"]);
});

test("the fifth pane is refused: an edge drop acts like a center drop", () => {
  const ps = grid();
  expect(ps.panes.length).toBe(MAX_PANES);
  const next = moveTab({ ...ps, panes: ps.panes.map(p => (p.id === "p1" ? { ...p, tabs: ["p1a", "x"] } : p)) },
    "x", "p4", "right");
  expect(ids(next)).toEqual(["p1", "p2", "p3", "p4"]);
  expect(tabsOf(next, "p4")).toEqual(["p4a", "x"]);
  expect(focusedPane(next).id).toBe("p4");
});

test("openIn on a document held by another pane focuses it without a copy", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "right");
  const next = openIn(focus(ps, "p1"), "b", []);
  expect(next.focused).toBe("p2");
  expect(allTabs(next)).toEqual(["a", "b"]);
});

test("openIn on a background tab of another pane makes it active", () => {
  let ps = singlePane(["a", "b", "c"], "a");
  ps = moveTab(ps, "c", "p1", "right"); // p2: [c]
  ps = moveTab(ps, "b", "p2"); // p2: [c, b], active b
  const next = openIn(focus(ps, "p1"), "c", []);
  expect(next.focused).toBe("p2");
  expect(paneOf(next, "c")!.active).toBe("c");
});

test("openIn inserts a new document after the focused pane's active tab", () => {
  const next = openIn(singlePane(["a", "b", "c"], "a"), "n", []);
  expect(tabsOf(next, "p1")).toEqual(["a", "n", "b", "c"]);
  expect(next.panes[0].active).toBe("n");
});

test("openIn returns the same state when the document is already active and focused", () => {
  const ps = singlePane(["a", "b"], "b");
  expect(openIn(ps, "b", [])).toBe(ps);
});

// ── Moving and closing ───────────────────────────────────────────────────────

test("moving a pane's last tab away removes the pane and collapses the tree", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "right");
  const next = moveTab(ps, "b", "p1");
  expect(ids(next)).toEqual(["p1"]);
  expect(next.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(tabsOf(next, "p1")).toEqual(["a", "b"]);
  expect(next.focused).toBe("p1");
});

test("dropping a pane's only tab on its own edge does nothing", () => {
  const ps = singlePane(["a"], "a");
  expect(moveTab(ps, "a", "p1", "right")).toBe(ps);
});

test("a moved tab leaves its source pane with a neighbour active", () => {
  let ps = singlePane(["a", "b", "c"], "b");
  ps = moveTab(ps, "c", "p1", "right"); // p1: [a, b]
  const next = moveTab(ps, "b", "p2");
  expect(paneOf(next, "a")!.active).toBe("a");
});

test("moving to the pane it is already in changes nothing", () => {
  const ps = singlePane(["a", "b"], "a");
  expect(moveTab(ps, "b", "p1")).toBe(ps);
});

test("closeTabs on the active tab picks the right-hand neighbour", () => {
  const next = closeTabs(singlePane(["a", "b", "c"], "b"), ["b"], []);
  expect(next.panes[0]).toMatchObject({ tabs: ["a", "c"], active: "c" });
});

test("closeTabs falls back to the left neighbour", () => {
  const next = closeTabs(singlePane(["a", "b", "c"], "c"), ["c"], []);
  expect(next.panes[0].active).toBe("b");
});

test("closeTabs uses display order, pinned first", () => {
  // Display: [c, a, b]. Closing a (active) picks b, its right neighbour in display order.
  const next = closeTabs(singlePane(["a", "b", "c"], "a"), ["a"], ["c"]);
  expect(next.panes[0].active).toBe("b");
  // Closing c (pinned, first in display) picks a, not b.
  const other = closeTabs(singlePane(["a", "b", "c"], "c"), ["c"], ["c"]);
  expect(other.panes[0].active).toBe("a");
});

test("closeTabs leaves the active tab alone when another tab closes", () => {
  const next = closeTabs(singlePane(["a", "b", "c"], "a"), ["c"], []);
  expect(next.panes[0]).toMatchObject({ tabs: ["a", "b"], active: "a" });
});

test("closeTabs returns the same state when nothing is open to close", () => {
  const ps = singlePane(["a"], "a");
  expect(closeTabs(ps, ["zzz"], [])).toBe(ps);
});

test("closing every tab of the last pane leaves one empty pane", () => {
  const next = closeTabs(singlePane(["a", "b"], "a"), ["a", "b"], []);
  expect(next.panes).toEqual([{ id: "p1", tabs: [], active: null }]);
  expect(next.layout).toEqual({ kind: "pane", pane: "p1" });
});

test("closing every tab of one pane collapses it", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "right"); // focused p2
  const next = closeTabs(ps, ["b"], []);
  expect(ids(next)).toEqual(["p1"]);
  expect(next.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(next.focused).toBe("p1");
});

test("closePane moves kept tabs into the sibling and reports the rest as closed", () => {
  let ps = singlePane(["a", "pinned", "c"], "a");
  ps = moveTab(ps, "pinned", "p1", "right");
  ps = moveTab(ps, "c", "p2"); // p2: [pinned, c]
  const { state, closed } = closePane(ps, "p2", u => u === "pinned");
  expect(closed).toEqual(["c"]);
  expect(ids(state)).toEqual(["p1"]);
  expect(tabsOf(state, "p1")).toEqual(["a", "pinned"]);
  expect(state.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(state.focused).toBe("p1");
});

test("closePane refuses to close the last pane", () => {
  const ps = singlePane(["a"], "a");
  const result = closePane(ps, "p1", () => false);
  expect(result.state).toBe(ps);
  expect(result.closed).toEqual([]);
});

test("joinAll gathers every tab into one pane, keeping the focused pane's active tab", () => {
  let ps = singlePane(["a", "b", "c"], "a");
  ps = moveTab(ps, "b", "p1", "right"); // p2: [b], focused
  ps = moveTab(ps, "c", "p1", "bottom"); // p3: [c], focused
  ps = focus(ps, "p2");
  const next = joinAll(ps);
  expect(next.panes).toEqual([{ id: "p2", tabs: ["a", "b", "c"], active: "b" }]);
  expect(next.layout).toEqual({ kind: "pane", pane: "p2" });
  expect(next.focused).toBe("p2");
});

test("joinAll keeps the focused pane (its id), so its editor stays mounted", () => {
  let ps = singlePane(["a", "b"], "a");
  ps = moveTab(ps, "b", "p1", "right"); // p2: [b], focused
  const next = joinAll(ps);
  expect(ids(next)).toEqual(["p2"]);
  expect(next.focused).toBe("p2");
  expect(focusedPane(next).active).toBe("b");
});

test("joinAll returns the same state for a single pane", () => {
  const ps = singlePane(["a"], "a");
  expect(joinAll(ps)).toBe(ps);
});

// ── Order and identity ───────────────────────────────────────────────────────

test("paneOrder reads top-left, top-right, bottom-left, bottom-right", () => {
  expect(paneOrder(grid())).toEqual(["p1", "p3", "p2", "p4"]);
});

test("paneOrder follows the split sizes", () => {
  const ps = grid();
  const layout = ps.layout as Extract<PaneState["layout"], { kind: "split" }>;
  const [left, right] = layout.children as [any, any];
  // Make the right column lopsided: p3 only 10% tall, so p4 starts above where p2 does.
  const lopsided = { ...ps, layout: { ...layout, children: [left, { ...right, sizes: [10, 90] }] } } as PaneState;
  expect(paneOrder(lopsided)).toEqual(["p1", "p3", "p4", "p2"]);
});

test("moveTab keeps the objects of untouched panes", () => {
  let ps = singlePane(["a", "b", "c"], "a");
  ps = moveTab(ps, "b", "p1", "right");
  ps = moveTab(ps, "c", "p1", "bottom");
  const p3 = ps.panes.find(p => p.id === "p3")!;
  const next = moveTab(ps, "a", "p2");
  expect(next.panes.find(p => p.id === "p3")).toBe(p3);
});

test("retarget renames a document in its pane tabs and active", () => {
  const next = retarget(singlePane(["a", "b"], "b"), "b", "z");
  expect(next.panes[0]).toMatchObject({ tabs: ["a", "z"], active: "z" });
});

test("retarget returns the same state when the document is not open", () => {
  const ps = singlePane(["a"], "a");
  expect(retarget(ps, "x", "y")).toBe(ps);
});

test("retarget onto a document open in another pane merges them", () => {
  const ps = moveTab(singlePane(["a", "b"], "b"), "b", "p1", "right");
  const next = retarget(ps, "a", "b");
  expect(allTabs(next)).toEqual(["b"]);
  expect(ids(next)).toEqual(["p2"]);
});

test("focus returns the same state when the pane is already focused", () => {
  const ps = singlePane(["a"], "a");
  expect(focus(ps, "p1")).toBe(ps);
  expect(focus(ps, "nope")).toBe(ps);
});

test("setSizes replaces the sizes of the split at a path", () => {
  const ps = grid();
  const next = setSizes(ps, [1], [30, 70]);
  const root = next.layout as Extract<PaneState["layout"], { kind: "split" }>;
  expect(root.sizes).toEqual([50, 50]);
  expect((root.children[1] as any).sizes).toEqual([30, 70]);
  expect(root.children[0]).toBe((ps.layout as any).children[0]);
  expect((setSizes(ps, [], [20, 80]).layout as any).sizes).toEqual([20, 80]);
});

test("setSizes ignores an unchanged size or a path that is not a split", () => {
  const ps = grid();
  expect(setSizes(ps, [], [50, 50])).toBe(ps);
  expect(setSizes(ps, [0, 0], [10, 90])).toBe(ps);
  expect(setSizes(ps, [5], [10, 90])).toBe(ps);
});

// ── Repair ───────────────────────────────────────────────────────────────────

const leaf = (pane: string) => ({ kind: "pane", pane });
const row = (a: unknown, b: unknown, sizes = [50, 50]) => ({ kind: "split", direction: "row", children: [a, b], sizes });

test("normalizePanes passes a valid state through", () => {
  const value = {
    panes: [{ id: "p1", tabs: ["a"], active: "a" }, { id: "p2", tabs: ["b"], active: "b" }],
    layout: row(leaf("p1"), leaf("p2"), [30, 70]), focused: "p2",
  };
  expect(normalizePanes(value, [])).toEqual(value as PaneState);
});

test("normalizePanes drops an unknown pane from the layout", () => {
  const next = normalizePanes({
    panes: [{ id: "p1", tabs: ["a"], active: "a" }],
    layout: row(leaf("p1"), leaf("ghost")), focused: "p1",
  }, []);
  expect(next.layout).toEqual({ kind: "pane", pane: "p1" });
  expect(ids(next)).toEqual(["p1"]);
});

test("normalizePanes folds a pane missing from the layout into the first pane", () => {
  const next = normalizePanes({
    panes: [{ id: "p1", tabs: ["a"], active: "a" }, { id: "p2", tabs: ["b"], active: "b" }],
    layout: leaf("p1"), focused: "p1",
  }, []);
  expect(ids(next)).toEqual(["p1"]);
  expect(tabsOf(next, "p1")).toEqual(["a", "b"]);
});

test("normalizePanes removes empty panes but keeps one", () => {
  const next = normalizePanes({
    panes: [{ id: "p1", tabs: ["a"], active: "a" }, { id: "p2", tabs: [], active: null }],
    layout: row(leaf("p1"), leaf("p2")), focused: "p2",
  }, []);
  expect(ids(next)).toEqual(["p1"]);
  expect(next.focused).toBe("p1");
  const empty = normalizePanes({
    panes: [{ id: "p1", tabs: [], active: null }, { id: "p2", tabs: [], active: null }],
    layout: row(leaf("p1"), leaf("p2")), focused: "p1",
  }, []);
  expect(empty.panes.length).toBe(1);
  expect(empty.layout).toEqual({ kind: "pane", pane: empty.panes[0].id });
});

test("normalizePanes keeps a tab listed in two panes in the first", () => {
  const next = normalizePanes({
    panes: [{ id: "p1", tabs: ["a", "b"], active: "a" }, { id: "p2", tabs: ["b", "c"], active: "b" }],
    layout: row(leaf("p1"), leaf("p2")), focused: "p1",
  }, []);
  expect(tabsOf(next, "p1")).toEqual(["a", "b"]);
  expect(tabsOf(next, "p2")).toEqual(["c"]);
  expect(paneOf(next, "c")!.active).toBe("c");
});

test("normalizePanes repairs an active tab that is not in its pane and an unknown focus", () => {
  const next = normalizePanes({
    panes: [{ id: "p1", tabs: ["a", "b"], active: "zzz" }], layout: leaf("p1"), focused: "nope",
  }, []);
  expect(next.panes[0].active).toBe("a");
  expect(next.focused).toBe("p1");
});

test("normalizePanes caps the pane count", () => {
  const panes = ["p1", "p2", "p3", "p4", "p5"].map(id => ({ id, tabs: [id], active: id }));
  const layout = panes.slice(1).reduce<unknown>((acc, p) => row(acc, leaf(p.id)), leaf("p1"));
  const next = normalizePanes({ panes, layout, focused: "p1" }, []);
  expect(next.panes.length).toBe(MAX_PANES);
  expect(allTabs(next).sort()).toEqual(["p1", "p2", "p3", "p4", "p5"]);
});

test("normalizePanes falls back to a single pane for invalid input", () => {
  const expected = singlePane(["x", "y"], "x");
  for (const bad of [null, undefined, 3, "s", [], {}, { panes: "no", layout: {}, focused: "p1" },
    { panes: [], layout: leaf("p1"), focused: "p1" }]) {
    expect(normalizePanes(bad, ["x", "y"])).toEqual(expected);
  }
  expect(normalizePanes(null, [])).toEqual(singlePane([], null));
});

// ── Drop zones ───────────────────────────────────────────────────────────────

test("dropZoneAt picks the edge in the outer quarter, else center", () => {
  expect(dropZoneAt(5, 50, 100, 100, true)).toBe("left");
  expect(dropZoneAt(95, 50, 100, 100, true)).toBe("right");
  expect(dropZoneAt(50, 5, 100, 100, true)).toBe("top");
  expect(dropZoneAt(50, 95, 100, 100, true)).toBe("bottom");
  expect(dropZoneAt(50, 50, 100, 100, true)).toBe("center");
  expect(dropZoneAt(25, 50, 100, 100, true)).toBe("center");
});

test("dropZoneAt in a corner picks the nearer edge", () => {
  expect(dropZoneAt(5, 20, 100, 100, true)).toBe("left");
  expect(dropZoneAt(20, 5, 100, 100, true)).toBe("top");
});

test("dropZoneAt is always center when the pane can't split", () => {
  expect(dropZoneAt(5, 50, 100, 100, false)).toBe("center");
  expect(dropZoneAt(50, 95, 100, 100, false)).toBe("center");
});

test("allTabs and joinAll follow on-screen reading order, not array order", () => {
  // The left split puts p2 first on screen but last in the panes array.
  const ps = moveTab(singlePane(["a", "b"], "a"), "b", "p1", "left");
  expect(ids(ps)).toEqual(["p1", "p2"]);
  expect(allTabs(ps)).toEqual(["b", "a"]);
  expect(joinAll(ps).panes[0].tabs).toEqual(["b", "a"]);
});

test("splitPercents scales saved sizes to percentages", () => {
  expect(splitPercents([50, 50], 15)).toEqual([50, 50]);
  expect(splitPercents([30, 70], 15)).toEqual([30, 70]);
  expect(splitPercents([1, 3], 15)).toEqual([25, 75]);
});

test("splitPercents keeps each side at least the minimum", () => {
  expect(splitPercents([5, 95], 15)).toEqual([15, 85]);
  expect(splitPercents([99, 1], 15)).toEqual([85, 15]);
});

test("splitPercents falls back to an even split for unusable sizes", () => {
  expect(splitPercents([0, 0], 15)).toEqual([50, 50]);
  expect(splitPercents([Infinity, 1], 15)).toEqual([50, 50]);
});
