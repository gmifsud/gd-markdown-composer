/**
 * Docking panes: the editor area as a tree of splits, each leaf a pane with
 * its own tabs. Pure functions over `PaneState`. Each returns the state it was
 * given when nothing changes, and keeps the objects of panes it doesn't touch,
 * so the workspace reducer can skip a re-render.
 *
 * Invariants: at most `MAX_PANES` panes, a document in at most one pane, and
 * the last remaining pane never closes (it can be empty).
 */

export type PaneId = string;

export interface Pane {
  id: PaneId;
  tabs: string[];
  active: string | null;
}

export type Layout =
  | { kind: "pane"; pane: PaneId }
  | { kind: "split"; direction: "row" | "column"; children: [Layout, Layout]; sizes: [number, number] };

export interface PaneState {
  panes: Pane[];
  layout: Layout;
  focused: PaneId;
}

export type Edge = "left" | "right" | "top" | "bottom";
export type DropZone = Edge | "center";

export const MAX_PANES = 4;

/** The share of a pane's width or height, from each side, that counts as that edge when dropping. */
const EDGE_BAND = 0.25;

export function singlePane(tabs: string[], active: string | null): PaneState {
  return { panes: [{ id: "p1", tabs, active }], layout: { kind: "pane", pane: "p1" }, focused: "p1" };
}

/** Every open document, once, pane by pane in on-screen reading order (see `paneOrder`). */
export function allTabs(ps: PaneState): string[] {
  const tabs = paneOrder(ps).flatMap(id => ps.panes.find(p => p.id === id)?.tabs ?? []);
  return tabs.filter((u, i) => tabs.indexOf(u) === i);
}

export function paneOf(ps: PaneState, uri: string): Pane | null {
  return ps.panes.find(p => p.tabs.includes(uri)) ?? null;
}

export function focusedPane(ps: PaneState): Pane {
  return ps.panes.find(p => p.id === ps.focused) ?? ps.panes[0];
}

/** Pane ids in reading order: by the top, then the left, of each pane's rectangle. */
export function paneOrder(ps: PaneState): PaneId[] {
  const rects: { id: PaneId; x: number; y: number }[] = [];
  const walk = (layout: Layout, x: number, y: number, w: number, h: number) => {
    if (layout.kind === "pane") return void rects.push({ id: layout.pane, x, y });
    const [a, b] = layout.sizes;
    const first = a + b > 0 ? a / (a + b) : 0.5;
    if (layout.direction === "row") {
      walk(layout.children[0], x, y, w * first, h);
      walk(layout.children[1], x + w * first, y, w * (1 - first), h);
    } else {
      walk(layout.children[0], x, y, w, h * first);
      walk(layout.children[1], x, y + h * first, w, h * (1 - first));
    }
  };
  walk(ps.layout, 0, 0, 1, 1);
  // Rounded so that rectangles meeting at the same edge compare equal.
  const at = (n: number) => Math.round(n * 1e6);
  return rects.sort((p, q) => at(p.y) - at(q.y) || at(p.x) - at(q.x)).map(r => r.id);
}

// ── Layout helpers ───────────────────────────────────────────────────────────

const firstLeaf = (layout: Layout): PaneId => (layout.kind === "pane" ? layout.pane : firstLeaf(layout.children[0]));

function leaves(layout: Layout): PaneId[] {
  return layout.kind === "pane" ? [layout.pane] : layout.children.flatMap(leaves);
}

function replaceLeaf(layout: Layout, id: PaneId, by: Layout): Layout {
  if (layout.kind === "pane") return layout.pane === id ? by : layout;
  const [a, b] = layout.children;
  const na = replaceLeaf(a, id, by);
  const nb = replaceLeaf(b, id, by);
  return na === a && nb === b ? layout : { ...layout, children: [na, nb] };
}

/** `layout` without the leaf `id` (its parent split becomes the sibling), and that sibling. Null if `id` isn't in a split. */
function withoutLeaf(layout: Layout, id: PaneId): { layout: Layout; sibling: Layout } | null {
  if (layout.kind === "pane") return null;
  const [a, b] = layout.children;
  if (a.kind === "pane" && a.pane === id) return { layout: b, sibling: b };
  if (b.kind === "pane" && b.pane === id) return { layout: a, sibling: a };
  const inA = withoutLeaf(a, id);
  if (inA) return { layout: { ...layout, children: [inA.layout, b] }, sibling: inA.sibling };
  const inB = withoutLeaf(b, id);
  if (inB) return { layout: { ...layout, children: [a, inB.layout] }, sibling: inB.sibling };
  return null;
}

const newPaneId = (panes: Pane[]): PaneId => {
  let n = 1;
  while (panes.some(p => p.id === `p${n}`)) n++;
  return `p${n}`;
};

const withPane = (ps: PaneState, pane: Pane): PaneState =>
  ({ ...ps, panes: ps.panes.map(p => (p.id === pane.id ? pane : p)) });

/** Removes a pane that is no longer needed. Focus moves to its sibling if it had focus. */
function dropPane(ps: PaneState, id: PaneId): PaneState {
  const rest = withoutLeaf(ps.layout, id);
  if (!rest) return ps;
  return {
    panes: ps.panes.filter(p => p.id !== id),
    layout: rest.layout,
    focused: ps.focused === id ? firstLeaf(rest.sibling) : ps.focused,
  };
}

/** The tab to show once `gone` leave `display` while `active` was shown: the next one to the right, else to the left. */
function nextActive(display: string[], active: string, gone: ReadonlySet<string>): string | null {
  const i = display.indexOf(active);
  const right = display.slice(i + 1).find(u => !gone.has(u));
  return right ?? display.slice(0, i).reverse().find(u => !gone.has(u)) ?? null;
}

// ── Changes ──────────────────────────────────────────────────────────────────

/**
 * Shows a document: in the pane that holds it, or else next to the focused
 * pane's active tab. Either way that pane gets focus and the tab is active.
 */
export function openIn(ps: PaneState, uri: string, _pinned: readonly string[]): PaneState {
  const held = paneOf(ps, uri);
  if (held) {
    if (held.id === ps.focused && held.active === uri) return ps;
    return { ...withPane(ps, held.active === uri ? held : { ...held, active: uri }), focused: held.id };
  }
  const pane = focusedPane(ps);
  const tabs = [...pane.tabs];
  const at = pane.active ? tabs.indexOf(pane.active) : -1;
  tabs.splice(at >= 0 ? at + 1 : tabs.length, 0, uri);
  return withPane(ps, { ...pane, tabs, active: uri });
}

/** Closes documents wherever they are open. A pane left empty closes too, unless it is the last. */
export function closeTabs(ps: PaneState, uris: readonly string[], pinned: readonly string[]): PaneState {
  const gone = new Set(uris);
  const emptied: PaneId[] = [];
  const panes = ps.panes.map(pane => {
    if (!pane.tabs.some(u => gone.has(u))) return pane;
    const tabs = pane.tabs.filter(u => !gone.has(u));
    let active = pane.active;
    if (active && gone.has(active)) {
      const display = [...pane.tabs.filter(u => pinned.includes(u)), ...pane.tabs.filter(u => !pinned.includes(u))];
      active = nextActive(display, active, gone);
    }
    if (!tabs.length) emptied.push(pane.id);
    return { ...pane, tabs, active };
  });
  if (panes.every((p, i) => p === ps.panes[i])) return ps;
  let next: PaneState = { ...ps, panes };
  for (const id of emptied) if (next.panes.length > 1) next = dropPane(next, id);
  return next;
}

/**
 * Moves a document to another pane, or, with `edge`, into a new pane split off
 * that edge of `target`. At `MAX_PANES` a split is refused and the tab moves
 * into `target` instead. The destination gets focus.
 */
export function moveTab(ps: PaneState, uri: string, target: PaneId, edge?: Edge): PaneState {
  const source = paneOf(ps, uri);
  const dest = ps.panes.find(p => p.id === target);
  if (!source || !dest) return ps;
  const split = edge && ps.panes.length < MAX_PANES ? edge : undefined;

  if (!split && source.id === dest.id) return ps;
  if (split && source.id === dest.id && source.tabs.length === 1) return ps;

  const remaining = source.tabs.filter(u => u !== uri);
  const left: Pane = {
    ...source,
    tabs: remaining,
    active: source.active === uri ? nextActive(source.tabs, uri, new Set([uri])) : source.active,
  };

  let next: PaneState;
  let landed: PaneId;
  if (split) {
    landed = newPaneId(ps.panes);
    const made: Pane = { id: landed, tabs: [uri], active: uri };
    const before = split === "left" || split === "top";
    const children: [Layout, Layout] = before
      ? [{ kind: "pane", pane: landed }, { kind: "pane", pane: target }]
      : [{ kind: "pane", pane: target }, { kind: "pane", pane: landed }];
    next = {
      ...ps,
      panes: [...withPane(ps, left).panes, made],
      layout: replaceLeaf(ps.layout, target, {
        kind: "split", direction: split === "left" || split === "right" ? "row" : "column", children, sizes: [50, 50],
      }),
    };
  } else {
    landed = dest.id;
    next = withPane(withPane(ps, left), { ...dest, tabs: [...dest.tabs, uri], active: uri });
  }
  if (!remaining.length) next = dropPane(next, source.id);
  return { ...next, focused: landed };
}

/**
 * Closes a pane. Documents `keep` approves move into its sibling; the rest are
 * returned as `closed` for the caller to close (they may need saving first).
 * The last pane never closes.
 */
export function closePane(
  ps: PaneState, id: PaneId, keep: (uri: string) => boolean,
): { state: PaneState; closed: string[] } {
  const pane = ps.panes.find(p => p.id === id);
  const rest = withoutLeaf(ps.layout, id);
  if (!pane || !rest) return { state: ps, closed: [] };
  const kept = pane.tabs.filter(keep);
  const closed = pane.tabs.filter(u => !keep(u));
  const to = ps.panes.find(p => p.id === firstLeaf(rest.sibling))!;
  const moved = kept.length ? withPane(ps, { ...to, tabs: [...to.tabs, ...kept], active: to.active ?? kept[0] }) : ps;
  return { state: dropPane(moved, id), closed };
}

/**
 * Every document into one pane, showing the focused pane's active tab. The
 * focused pane is the one that stays (it keeps its id), so the document it
 * shows isn't reopened.
 */
export function joinAll(ps: PaneState): PaneState {
  if (ps.panes.length === 1) return ps;
  const tabs = allTabs(ps);
  const { id, active } = focusedPane(ps);
  return { panes: [{ id, tabs, active: active ?? tabs[0] ?? null }], layout: { kind: "pane", pane: id }, focused: id };
}

export function focus(ps: PaneState, id: PaneId): PaneState {
  return ps.focused === id || !ps.panes.some(p => p.id === id) ? ps : { ...ps, focused: id };
}

/** Resizes the split reached by `path` (child indexes from the root). */
export function setSizes(ps: PaneState, path: number[], sizes: [number, number]): PaneState {
  const update = (layout: Layout, rest: number[]): Layout => {
    if (layout.kind === "pane") return layout;
    if (!rest.length) {
      return layout.sizes[0] === sizes[0] && layout.sizes[1] === sizes[1] ? layout : { ...layout, sizes };
    }
    const [i, ...tail] = rest;
    if (i !== 0 && i !== 1) return layout;
    const child = update(layout.children[i], tail);
    if (child === layout.children[i]) return layout;
    const children: [Layout, Layout] = [layout.children[0], layout.children[1]];
    children[i] = child;
    return { ...layout, children };
  };
  const layout = update(ps.layout, path);
  return layout === ps.layout ? ps : { ...ps, layout };
}

/**
 * A split's saved sizes as the percentages its panel group shows: scaled to
 * add up to 100, with each side at least `min` percent (saved sizes may come
 * from an older or damaged workspace).
 */
export function splitPercents(sizes: readonly [number, number], min: number): [number, number] {
  const [a, b] = sizes;
  const total = a + b;
  const first = total > 0 && isFinite(total) ? (a / total) * 100 : 50;
  const clamped = Math.min(100 - min, Math.max(min, first));
  return [clamped, 100 - clamped];
}

/** A moved file keeps its place. If the new address is already open, the two tabs merge. */
export function retarget(ps: PaneState, from: string, to: string): PaneState {
  const pane = paneOf(ps, from);
  if (!pane || from === to) return ps;
  const other = paneOf(ps, to);
  if (other && other.id !== pane.id) return closeTabs(ps, [from], []);
  const mapped = pane.tabs.map(u => (u === from ? to : u));
  const tabs = mapped.filter((u, i) => mapped.indexOf(u) === i);
  return withPane(ps, { ...pane, tabs, active: pane.active === from ? to : pane.active });
}

// ── Storage ──────────────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A value read from storage, as a state that satisfies the invariants:
 * unknown panes leave the layout, panes the layout lacks fold into the first,
 * a document keeps only its first pane, empty panes close, and the count is
 * capped. Anything unusable gives one pane of `fallbackTabs`.
 */
export function normalizePanes(value: unknown, fallbackTabs: string[]): PaneState {
  const fallback = () => singlePane(fallbackTabs, fallbackTabs[0] ?? null);
  if (!isRecord(value) || !Array.isArray(value.panes)) return fallback();

  const seenTabs = new Set<string>();
  const panes: Pane[] = [];
  for (const raw of value.panes) {
    if (!isRecord(raw) || typeof raw.id !== "string" || !Array.isArray(raw.tabs)) continue;
    if (panes.some(p => p.id === raw.id)) continue;
    const tabs = raw.tabs.filter((u): u is string => typeof u === "string" && !seenTabs.has(u) && !!seenTabs.add(u));
    panes.push({ id: raw.id, tabs, active: typeof raw.active === "string" && tabs.includes(raw.active) ? raw.active : tabs[0] ?? null });
  }
  if (!panes.length) return fallback();

  const inLayout = new Set<PaneId>();
  const parse = (node: unknown): Layout | null => {
    if (!isRecord(node)) return null;
    if (node.kind === "pane") {
      if (typeof node.pane !== "string" || inLayout.has(node.pane) || !panes.some(p => p.id === node.pane)) return null;
      inLayout.add(node.pane);
      return { kind: "pane", pane: node.pane };
    }
    if (node.kind !== "split" || !Array.isArray(node.children) || node.children.length !== 2) return null;
    const a = parse(node.children[0]);
    const b = parse(node.children[1]);
    if (!a || !b) return a ?? b;
    const s = node.sizes;
    const sizes: [number, number] = Array.isArray(s) && s.length === 2 && s.every(n => typeof n === "number" && n > 0 && isFinite(n))
      ? [s[0], s[1]] : [50, 50];
    return { kind: "split", direction: node.direction === "column" ? "column" : "row", children: [a, b], sizes };
  };
  const layout = parse(value.layout) ?? (inLayout.add(panes[0].id), { kind: "pane", pane: panes[0].id } as Layout);

  const placed = panes.filter(p => inLayout.has(p.id));
  const orphanTabs = panes.filter(p => !inLayout.has(p.id)).flatMap(p => p.tabs);
  const home = placed[0];
  if (orphanTabs.length) {
    home.tabs = [...home.tabs, ...orphanTabs];
    home.active ??= home.tabs[0];
  }

  let state: PaneState = {
    panes: placed,
    layout,
    focused: placed.some(p => p.id === value.focused) ? (value.focused as PaneId) : firstLeaf(layout),
  };
  for (const pane of placed) if (!pane.tabs.length && state.panes.length > 1) state = dropPane(state, pane.id);
  while (state.panes.length > MAX_PANES) {
    state = closePane(state, paneOrder(state)[state.panes.length - 1], () => true).state;
  }
  return state;
}

// ── Dragging ─────────────────────────────────────────────────────────────────

/** Where a drag at (x, y) over a pane of width × height would drop: the outer quarter is an edge, the rest the center. */
export function dropZoneAt(x: number, y: number, width: number, height: number, canSplit: boolean): DropZone {
  if (!canSplit || width <= 0 || height <= 0) return "center";
  const bands: [DropZone, number][] = [
    ["left", x / width], ["right", (width - x) / width], ["top", y / height], ["bottom", (height - y) / height],
  ];
  const [zone, depth] = bands.reduce((best, band) => (band[1] < best[1] ? band : best));
  return depth < EDGE_BAND ? zone : "center";
}
