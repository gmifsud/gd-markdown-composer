import {
  createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode,
} from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { isInside, useFsStatus } from "@/lib/fs-api";
import { normalizeRecent, pruneRecent, pushRecent, retargetRecent } from "@/lib/recent";
import { createDebouncedSave } from "@/lib/debounced-save";
import {
  cancelEditorFocus, keepTabModes, keepTabStates, moveTabMode, moveTabState, normalizeTabModes, requestEditorFocus,
  withTabMode, type TabModes,
} from "@/lib/tab-state";
import {
  allTabs, closePane, closeTabs, focus, focusedPane, joinAll, moveTab, normalizePanes, openIn, paneOrder,
  retarget as retargetPane, setSizes, singlePane, type Edge, type PaneId, type PaneState,
} from "@/lib/panes";

/**
 * Workspace state: open folders, panes and their tabs, pins, explorer
 * expansion and sidebar layout. Saved to localStorage. The panes are the
 * source of truth for what is shown; the URL (/d/:id for database documents,
 * /f?path=… for files) mirrors the focused pane's active tab, so back/forward
 * and deep links keep working (see WorkspaceProvider).
 */

// ── Tab URIs ─────────────────────────────────────────────────────────────────

export type TabRef = { kind: "db"; id: number } | { kind: "file"; path: string };

export const dbUri = (id: number) => `db:${id}`;
export const fileUri = (path: string) => `file:${path}`;

export function parseUri(uri: string): TabRef | null {
  if (uri.startsWith("db:")) {
    const id = Number(uri.slice(3));
    return Number.isInteger(id) ? { kind: "db", id } : null;
  }
  if (uri.startsWith("file:")) return { kind: "file", path: uri.slice(5) };
  return null;
}

/** A usable tab address: a positive document id, or a file with a path. */
function isTabUri(uri: string) {
  const ref = parseUri(uri);
  return !!ref && (ref.kind === "db" ? ref.id > 0 : ref.path !== "");
}

export function hrefFor(uri: string): string {
  const ref = parseUri(uri);
  if (!ref) return "/";
  return ref.kind === "db" ? `/d/${ref.id}` : `/f?path=${encodeURIComponent(ref.path)}`;
}

/** The document the URL shows. The workspace follows it when it changes from outside (links, back/forward). */
export function useActiveUri(): string | null {
  const [isDoc, docParams] = useRoute("/d/:id");
  const [isFile] = useRoute("/f");
  const search = useSearch();
  if (isDoc && docParams?.id && /^\d+$/.test(docParams.id)) return dbUri(Number(docParams.id));
  if (isFile) {
    const path = new URLSearchParams(search).get("path");
    return path ? fileUri(path) : null;
  }
  return null;
}

// ── State ────────────────────────────────────────────────────────────────────

export type SidebarPanel = "explorer" | "documents" | "outline";
/** Editor layout: source only, source and preview side by side, or preview only. */
export type EditorMode = "edit" | "split" | "preview";
/** Explorer order inside each folder (folders always come before files). */
export type ExplorerSort = "name" | "modified";

/**
 * A named section of the explorer. A folder belongs to at most one group;
 * workspace roots in a group move out of the ungrouped list, and folders
 * inside a root show up as extra entries.
 */
export interface FolderGroup {
  id: string;
  name: string;
  folders: string[];
  /** Hide tabs of files inside this group's folders from the tab bar. */
  hidden: boolean;
  collapsed: boolean;
}

export interface WorkspaceState {
  folders: string[];
  groups: FolderGroup[];
  /** The panes, their tabs and active tabs, the split layout and the focused pane (see lib/panes.ts). */
  paneState: PaneState;
  /** Every open tab, pane by pane: always `allTabs(paneState)` (set together by `withPanes`). */
  openTabs: string[];
  pinned: string[];
  /** Recently opened tab URIs, most recent first (capped; see lib/recent.ts). */
  recent: string[];
  expanded: string[];
  sidebar: { visible: boolean; width: number; panel: SidebarPanel };
  /** Each open tab's layout (see lib/tab-state.ts). */
  tabModes: TabModes;
  /** Layout of newly opened tabs: the last one chosen. */
  editorMode: EditorMode;
  /** The same for diagram files, remembered separately (they usually want the diagram only). */
  diagramMode: EditorMode;
  /** autoReveal: the explorer follows the active tab (unfolds to and highlights its file). */
  explorer: { sort: ExplorerSort; showDates: boolean; autoReveal: boolean };
  /** Front matter shown expanded (in the preview) and visible in the source. */
  frontMatterOpen: boolean;
  /** Tighter line spacing and margins in the preview and source. */
  compact: boolean;
  /** Let rendered markdown use the whole pane instead of a readable ~80-character column. */
  previewFullWidth: boolean;
}

export const SIDEBAR_MIN_WIDTH = 160;
export const SIDEBAR_MAX_WIDTH = 640;
export const SIDEBAR_DEFAULT_WIDTH = 260;

const STORAGE_KEY = "mdc.workspace.v1";
const PERSIST_DELAY_MS = 400;

const initialState: WorkspaceState = {
  folders: [],
  groups: [],
  paneState: singlePane([], null),
  openTabs: [],
  pinned: [],
  recent: [],
  expanded: [],
  sidebar: { visible: true, width: SIDEBAR_DEFAULT_WIDTH, panel: "explorer" },
  tabModes: {},
  editorMode: "split",
  diagramMode: "preview",
  explorer: { sort: "name", showDates: true, autoReveal: false },
  previewFullWidth: false,
  frontMatterOpen: false,
  compact: false,
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A saved workspace (the JSON stored under `mdc.workspace.v1`) as a usable
 * state. One saved before panes, with only `openTabs`, becomes one pane
 * holding those tabs and showing the most recently opened of them.
 */
export function parseStoredWorkspace(json: string | null): WorkspaceState {
  if (!json) return initialState;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isRecord(parsed)) return initialState;
    const saved = parsed as Partial<WorkspaceState>;
    const recent = normalizeRecent(saved.recent, isTabUri);
    const legacyTabs = Array.isArray(saved.openTabs) ? saved.openTabs.filter((u): u is string => typeof u === "string") : [];
    const legacy = singlePane(legacyTabs, recent.find(u => legacyTabs.includes(u)) ?? legacyTabs[0] ?? null);
    const paneState = normalizePanes(parsed.paneState ?? legacy, legacyTabs);
    const openTabs = allTabs(paneState);
    return {
      ...initialState,
      ...saved,
      paneState,
      openTabs,
      recent,
      tabModes: normalizeTabModes(saved.tabModes, openTabs),
      sidebar: { ...initialState.sidebar, ...saved.sidebar },
      explorer: { ...initialState.explorer, ...saved.explorer },
    };
  } catch {
    return initialState;
  }
}

function loadState(): WorkspaceState {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return parseStoredWorkspace(stored);
    // First run after the open-tabs change: keep previously pinned documents open.
    const pinnedIds: number[] = JSON.parse(localStorage.getItem("pinnedTabIds") ?? "[]");
    const pinned = pinnedIds.map(dbUri);
    return withPanes({ ...initialState, pinned }, singlePane(pinned, pinned[0] ?? null));
  } catch {
    return initialState;
  }
}

/** The state with new panes, and `openTabs` to match. The same state if the panes didn't change. */
function withPanes(state: WorkspaceState, paneState: PaneState): WorkspaceState {
  return paneState === state.paneState ? state : { ...state, paneState, openTabs: allTabs(paneState) };
}

/** The document the focused pane shows: what the editor, the Outline and the URL follow. */
export const focusedUri = (state: WorkspaceState): string | null => focusedPane(state.paneState).active;

/** A tab of a file inside an explorer group whose tabs are hidden. */
function isHiddenTab(state: WorkspaceState, uri: string, caseInsensitive: boolean) {
  const ref = parseUri(uri);
  return ref?.kind === "file" && !!groupOf(state.groups, ref.path, caseInsensitive)?.hidden;
}

export type WorkspaceAction =
  | { type: "open"; uri: string }
  | { type: "close"; uris: string[] }
  | { type: "forgetRecent"; uri: string }
  | { type: "retarget"; from: string; to: string }
  | { type: "togglePin"; uri: string }
  | { type: "addFolders"; paths: string[] }
  | { type: "removeFolder"; path: string }
  | { type: "setExpanded"; path: string; expanded: boolean }
  | { type: "expandMany"; paths: string[] }
  | { type: "sidebar"; patch: Partial<WorkspaceState["sidebar"]> }
  | { type: "pruneDb"; existingIds: number[] }
  | { type: "tabMode"; uri: string; mode: EditorMode; diagram: boolean }
  | { type: "adoptTabMode"; uri: string; mode: EditorMode }
  | { type: "previewFullWidth"; value: boolean }
  | { type: "explorer"; patch: Partial<WorkspaceState["explorer"]> }
  | { type: "frontMatterOpen"; value: boolean }
  | { type: "compact"; value: boolean }
  | { type: "createGroup"; id: string; name: string; folder?: string }
  | { type: "updateGroup"; id: string; patch: Partial<Pick<FolderGroup, "name" | "hidden" | "collapsed">> }
  | { type: "deleteGroup"; id: string }
  | { type: "moveGroup"; id: string; delta: -1 | 1 }
  | { type: "setFolderGroup"; path: string; groupId: string | null }
  | { type: "focusPane"; id: PaneId }
  | { type: "moveTab"; uri: string; target: PaneId; edge?: Edge }
  | { type: "split"; direction: "right" | "down" }
  | { type: "moveTabToNextPane" }
  /** `caseInsensitive`: how file paths compare, to tell which tabs explorer groups hide. */
  | { type: "closePane"; id: PaneId; caseInsensitive: boolean }
  | { type: "joinPanes" }
  | { type: "setSplitSizes"; path: number[]; sizes: [number, number] };

const clampWidth = (w: number) => Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, w)));

/** Removes `path` from every group, then adds it to `groupId` (null: ungrouped). */
function assignFolder(groups: FolderGroup[], path: string, groupId: string | null): FolderGroup[] {
  // Already there: keep its position.
  if (groupId && groups.find(g => g.id === groupId)?.folders.includes(path)) return groups;
  return groups.map(g => {
    const folders = g.folders.filter(f => f !== path);
    if (g.id === groupId) folders.push(path);
    return folders.length === g.folders.length && g.id !== groupId ? g : { ...g, folders };
  });
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "open": {
      // The pane holding it shows it and takes focus; otherwise it opens in the focused pane.
      // Opening an already-open tab still makes it the most recent.
      const recent = pushRecent(state.recent, action.uri);
      const next = withPanes(state, openIn(state.paneState, action.uri, state.pinned));
      return recent === state.recent ? next : { ...next, recent };
    }
    case "forgetRecent": {
      const recent = pruneRecent(state.recent, u => u !== action.uri);
      return recent === state.recent ? state : { ...state, recent };
    }
    case "close": {
      const closing = new Set(action.uris);
      const next = withPanes(state, closeTabs(state.paneState, action.uris, state.pinned));
      return {
        ...next,
        pinned: state.pinned.filter(u => !closing.has(u)),
        tabModes: keepTabModes(state.tabModes, next.openTabs),
      };
    }
    case "retarget": {
      // A moved file keeps its tab position and pin; if the target is already open, the tabs merge.
      const swap = (list: string[]) => {
        if (!list.includes(action.from)) return list;
        const mapped = list.map(u => (u === action.from ? action.to : u));
        return mapped.filter((u, i) => mapped.indexOf(u) === i);
      };
      const next = withPanes(state, retargetPane(state.paneState, action.from, action.to));
      const pinned = swap(state.pinned);
      const recent = retargetRecent(state.recent, action.from, action.to);
      return next === state && pinned === state.pinned && recent === state.recent
        ? state
        : { ...next, pinned, recent, tabModes: moveTabMode(state.tabModes, action.from, action.to) };
    }
    case "togglePin": {
      const pinned = state.pinned.includes(action.uri)
        ? state.pinned.filter(u => u !== action.uri)
        : [...state.pinned, action.uri];
      // Pinning a document that isn't open adds it to the focused pane, without showing it.
      let paneState = state.paneState;
      if (!state.openTabs.includes(action.uri)) {
        const pane = focusedPane(paneState);
        paneState = { ...paneState, panes: paneState.panes.map(p => (p === pane ? { ...p, tabs: [...p.tabs, action.uri] } : p)) };
      }
      return { ...withPanes(state, paneState), pinned };
    }
    case "addFolders": {
      const added = action.paths.filter(p => !state.folders.includes(p));
      if (added.length === 0) return state;
      return { ...state, folders: [...state.folders, ...added], expanded: [...state.expanded, ...added] };
    }
    case "removeFolder":
      return {
        ...state,
        folders: state.folders.filter(f => f !== action.path),
        groups: assignFolder(state.groups, action.path, null),
      };
    case "createGroup": {
      const group: FolderGroup = { id: action.id, name: action.name, folders: [], hidden: false, collapsed: false };
      const groups = [...state.groups, group];
      return { ...state, groups: action.folder ? assignFolder(groups, action.folder, action.id) : groups };
    }
    case "updateGroup":
      return { ...state, groups: state.groups.map(g => (g.id === action.id ? { ...g, ...action.patch } : g)) };
    case "deleteGroup":
      return { ...state, groups: state.groups.filter(g => g.id !== action.id) };
    case "moveGroup": {
      const from = state.groups.findIndex(g => g.id === action.id);
      const to = from + action.delta;
      if (from < 0 || to < 0 || to >= state.groups.length) return state;
      const groups = [...state.groups];
      [groups[from], groups[to]] = [groups[to], groups[from]];
      return { ...state, groups };
    }
    case "setFolderGroup":
      return { ...state, groups: assignFolder(state.groups, action.path, action.groupId) };
    case "expandMany": {
      const missing = action.paths.filter(p => !state.expanded.includes(p));
      return missing.length ? { ...state, expanded: [...state.expanded, ...missing] } : state;
    }
    case "setExpanded": {
      const has = state.expanded.includes(action.path);
      if (has === action.expanded) return state;
      return {
        ...state,
        expanded: action.expanded ? [...state.expanded, action.path] : state.expanded.filter(p => p !== action.path),
      };
    }
    case "sidebar": {
      const sidebar = { ...state.sidebar, ...action.patch };
      sidebar.width = clampWidth(sidebar.width);
      return { ...state, sidebar };
    }
    case "frontMatterOpen":
      return { ...state, frontMatterOpen: action.value };
    case "compact":
      return { ...state, compact: action.value };
    case "explorer":
      return { ...state, explorer: { ...state.explorer, ...action.patch } };
    case "previewFullWidth":
      return { ...state, previewFullWidth: action.value };
    case "tabMode": {
      const tabModes = withTabMode(state.tabModes, action.uri, action.mode);
      return action.diagram
        ? { ...state, tabModes, diagramMode: action.mode }
        : { ...state, tabModes, editorMode: action.mode };
    }
    case "adoptTabMode":
      // Only the first time a tab is shown: from then on it has a layout of its own.
      return action.uri in state.tabModes
        ? state
        : { ...state, tabModes: withTabMode(state.tabModes, action.uri, action.mode) };
    case "pruneDb": {
      const existing = new Set(action.existingIds.map(dbUri));
      const keep = (u: string) => !u.startsWith("db:") || existing.has(u);
      const recent = pruneRecent(state.recent, keep);
      if (state.openTabs.every(keep) && state.pinned.every(keep) && recent === state.recent) return state;
      const next = withPanes(state, closeTabs(state.paneState, state.openTabs.filter(u => !keep(u)), state.pinned));
      return {
        ...next, pinned: state.pinned.filter(keep), recent, tabModes: keepTabModes(state.tabModes, next.openTabs),
      };
    }
    case "focusPane":
      return withPanes(state, focus(state.paneState, action.id));
    case "moveTab":
      return withPanes(state, moveTab(state.paneState, action.uri, action.target, action.edge));
    case "split": {
      // The focused pane's active tab moves into a new pane on that side.
      const { id, active } = focusedPane(state.paneState);
      if (!active) return state;
      return withPanes(state, moveTab(state.paneState, active, id, action.direction === "right" ? "right" : "bottom"));
    }
    case "moveTabToNextPane": {
      const { id, active } = focusedPane(state.paneState);
      const order = paneOrder(state.paneState);
      if (!active || order.length < 2) return state;
      const target = order[(order.indexOf(id) + 1) % order.length];
      return withPanes(state, moveTab(state.paneState, active, target));
    }
    case "closePane": {
      // Pinned tabs, and tabs hidden by explorer groups, move to the sibling pane; the rest close.
      const keep = (u: string) => state.pinned.includes(u) || isHiddenTab(state, u, action.caseInsensitive);
      const { state: paneState } = closePane(state.paneState, action.id, keep);
      const next = withPanes(state, paneState);
      return next === state ? state : { ...next, tabModes: keepTabModes(state.tabModes, next.openTabs) };
    }
    case "joinPanes":
      return withPanes(state, joinAll(state.paneState));
    case "setSplitSizes":
      return withPanes(state, setSizes(state.paneState, action.path, action.sizes));
  }
}

// ── Provider and hooks ───────────────────────────────────────────────────────

interface WorkspaceContextValue {
  state: WorkspaceState;
  /** The focused pane's active tab: the document the editor shows. */
  activeUri: string | null;
  dispatch: (action: WorkspaceAction) => void;
}

export type WorkspaceActions = ReturnType<typeof createActions>;

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
// Actions live in their own context with a stable value, so components that
// only act on the workspace don't re-render on every workspace change.
const WorkspaceActionsContext = createContext<WorkspaceActions | null>(null);

const newGroupId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * The workspace as actions and the URL effect see it, at event time.
 *
 * `state` is every dispatched action applied in order the moment it is
 * dispatched, and it is never taken from a render. A render can show an older
 * state: when a promise callback (a delete's onSuccess, a finished file move)
 * dispatches and navigates, wouter's location renders first, at a higher
 * priority than the reducer update. Copying that render's state back would
 * undo actions that already ran.
 *
 * `urlUri` is the document the address bar shows. Actions set it when they
 * navigate. A render sets it only when the URL it saw moved since the last
 * render (a navigation from outside), so a render can't undo an action's
 * navigation either.
 */
export interface LiveWorkspace {
  state: WorkspaceState;
  urlUri: string | null;
  /** Applies an action to `state`. The caller dispatches it to React as well. */
  apply(action: WorkspaceAction): WorkspaceState;
  /** A render saw `urlUri` in the address bar. */
  rendered(urlUri: string | null): void;
}

export function createLiveWorkspace(state: WorkspaceState, urlUri: string | null): LiveWorkspace {
  let lastRenderedUrl = urlUri;
  const live: LiveWorkspace = {
    state,
    urlUri,
    apply(action) {
      live.state = workspaceReducer(live.state, action);
      return live.state;
    },
    rendered(url) {
      if (url === lastRenderedUrl) return;
      lastRenderedUrl = url;
      live.urlUri = url;
    },
  };
  return live;
}

/** What the URL effect does: nothing, open the URL's document, or show the focused document in the URL. */
export type UrlSync = { kind: "none" } | { kind: "open"; uri: string } | { kind: "show"; uri: string | null };

/**
 * The URL effect's decision. `state` is the live state, `urlUri` the URL the
 * render saw, and `urlChanged` whether that URL moved since the effect last ran.
 * - The URL changed to a document the focused pane doesn't show (a link,
 *   back/forward, a deep link): open it.
 * - Otherwise, if they differ ("/" at start-up, or the state moved on without
 *   an action): point the URL at the focused pane's document, replacing the entry.
 */
export function urlSync(state: WorkspaceState, urlUri: string | null, urlChanged: boolean): UrlSync {
  const focused = focusedUri(state);
  if (urlUri === focused) return { kind: "none" };
  if (urlChanged && urlUri) return { kind: "open", uri: urlUri };
  return { kind: "show", uri: focused };
}

/** What the actions read and update at event time. */
interface Live extends LiveWorkspace {
  /** How file paths compare on the server (for hidden explorer groups). */
  caseInsensitive: boolean;
  navigate(to: string, options?: { replace?: boolean }): void;
}

/**
 * `current` is read when an action runs (event time), never during render,
 * so the actions object can stay the same for the provider's lifetime.
 *
 * `dispatch` applies each action to `current.state` as it is dispatched (see
 * LiveWorkspace), so several actions in one event build on each other. Each
 * action navigates to match its result in the same event, so the URL effect
 * in the provider finds nothing to do. Opening a document pushes a history
 * entry; everything else replaces it.
 */
function createActions(dispatch: (action: WorkspaceAction) => void, current: Live) {
  /** Dispatches `action` and returns the live state after it. */
  const run = (action: WorkspaceAction) => {
    dispatch(action);
    return current.state;
  };
  /** Points the URL at `uri` ("/" for none), unless it already shows it. */
  const go = (uri: string | null, replace: boolean) => {
    if (uri === current.urlUri) return;
    current.navigate(uri ? hrefFor(uri) : "/", { replace });
    current.urlUri = uri;
  };
  /**
   * A change that isn't a navigation: when it changes the focused pane's
   * document, the URL follows without adding a history entry. Otherwise the
   * URL is left alone, so a navigation still on its way isn't undone.
   */
  const change = (action: WorkspaceAction) => {
    const before = focusedUri(current.state);
    const after = focusedUri(run(action));
    if (after !== before) go(after, true);
  };

  return {
    /** Shows a document: in the pane that holds it, else in the focused pane. */
    open(uri: string) {
      // Switching to a tab puts the caret back in its editor.
      if (uri === focusedUri(current.state)) cancelEditorFocus();
      else requestEditorFocus(uri);
      run({ type: "open", uri });
      go(uri, false);
    },
    /** Closes tabs wherever they are; a pane whose active tab closes shows its nearest neighbour. */
    close(uris: string[]) {
      if (uris.length === 0) return;
      cancelEditorFocus();
      change({ type: "close", uris });
    },
    /** A file moved on disk: its tab (and pin) follow it, and the editor reopens it at the new path. */
    retarget(from: string, to: string) {
      moveTabState(from, to);
      // Moves finish asynchronously; `current` holds the state as it is now, not when the move began.
      change({ type: "retarget", from, to });
    },
    togglePin: (uri: string) => change({ type: "togglePin", uri }),
    /** Focuses a pane; the URL then shows its active tab. */
    focusPane: (id: PaneId) => change({ type: "focusPane", id }),
    /** Focuses the pane at `index` in reading order (left to right, then top to bottom). */
    focusPaneAt(index: number) {
      const id = paneOrder(current.state.paneState)[index];
      if (id) change({ type: "focusPane", id });
    },
    /** Moves a tab into another pane, or with `edge` into a new pane split off that side of it. */
    moveTab: (uri: string, target: PaneId, edge?: Edge) => change({ type: "moveTab", uri, target, edge }),
    /** Moves the focused pane's active tab into a new pane to its right or below it. */
    split: (direction: "right" | "down") => change({ type: "split", direction }),
    moveTabToNextPane: () => change({ type: "moveTabToNextPane" }),
    /** Closes a pane. Its pinned tabs, and tabs hidden by explorer groups, move to the sibling pane. */
    closePane(id: PaneId) {
      cancelEditorFocus();
      change({ type: "closePane", id, caseInsensitive: current.caseInsensitive });
    },
    /** Every tab back into one pane. */
    joinPanes: () => change({ type: "joinPanes" }),
    setSplitSizes: (path: number[], sizes: [number, number]) => change({ type: "setSplitSizes", path, sizes }),
    /** Drops a uri from the recently opened list (its file or document is gone). */
    forgetRecent: (uri: string) => dispatch({ type: "forgetRecent", uri }),
    addFolders: (paths: string[]) => dispatch({ type: "addFolders", paths }),
    removeFolder: (path: string) => dispatch({ type: "removeFolder", path }),
    setExpanded: (path: string, expanded: boolean) => dispatch({ type: "setExpanded", path, expanded }),
    expandMany: (paths: string[]) => dispatch({ type: "expandMany", paths }),
    setSidebar: (patch: Partial<WorkspaceState["sidebar"]>) => dispatch({ type: "sidebar", patch }),
    pruneDb: (existingIds: number[]) => change({ type: "pruneDb", existingIds }),
    /** Changes one tab's layout; it also becomes the layout of newly opened tabs (diagrams keep their own). */
    setTabMode: (uri: string, mode: EditorMode, diagram: boolean) => dispatch({ type: "tabMode", uri, mode, diagram }),
    /** Gives a tab shown for the first time its own layout, so later choices in other tabs don't change it. */
    adoptTabMode: (uri: string, mode: EditorMode) => dispatch({ type: "adoptTabMode", uri, mode }),
    setPreviewFullWidth: (value: boolean) => dispatch({ type: "previewFullWidth", value }),
    setExplorer: (patch: Partial<WorkspaceState["explorer"]>) => dispatch({ type: "explorer", patch }),
    setFrontMatterOpen: (value: boolean) => dispatch({ type: "frontMatterOpen", value }),
    setCompact: (value: boolean) => dispatch({ type: "compact", value }),
    /** Creates a group (optionally moving `folder` into it); returns its id. */
    createGroup(name: string, folder?: string) {
      const id = newGroupId();
      dispatch({ type: "createGroup", id, name, folder });
      return id;
    },
    renameGroup: (id: string, name: string) => dispatch({ type: "updateGroup", id, patch: { name } }),
    setGroupHidden: (id: string, hidden: boolean) => dispatch({ type: "updateGroup", id, patch: { hidden } }),
    setGroupCollapsed: (id: string, collapsed: boolean) => dispatch({ type: "updateGroup", id, patch: { collapsed } }),
    /** Deletes the group; its folders stay in the workspace, ungrouped. */
    deleteGroup: (id: string) => dispatch({ type: "deleteGroup", id }),
    moveGroup: (id: string, delta: -1 | 1) => dispatch({ type: "moveGroup", id, delta }),
    /** Moves a folder into a group, or out of every group with null. */
    setFolderGroup: (path: string, groupId: string | null) => dispatch({ type: "setFolderGroup", path, groupId }),
  };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workspaceReducer, undefined, loadState);
  const urlUri = useActiveUri();
  const activeUri = focusedUri(state);
  const [, setLocation] = useLocation();
  const { data: fsStatus } = useFsStatus();

  // The live workspace (see LiveWorkspace). Its state is never copied from a
  // render; every dispatch, here or in the actions, goes through `apply`.
  const [current] = useState<Live>(() =>
    Object.assign(createLiveWorkspace(state, urlUri), { caseInsensitive: true, navigate: setLocation }));
  current.rendered(urlUri);
  current.caseInsensitive = fsStatus?.caseInsensitive ?? true;
  current.navigate = setLocation;
  const liveDispatch = useCallback((action: WorkspaceAction) => {
    current.apply(action);
    dispatch(action);
  }, [current]);

  // Saved after a short quiet period rather than on every change (each tab
  // switch updates `recent`), and at once when the page is hidden or closed.
  const persist = useMemo(() => createDebouncedSave(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current.state));
    } catch {
      // Storage unavailable: the workspace still works for this session.
    }
  }, PERSIST_DELAY_MS), [current]);
  useEffect(() => persist.schedule(), [state, persist]);
  useEffect(() => {
    const flushIfHidden = () => { if (document.visibilityState === "hidden") persist.flush(); };
    window.addEventListener("pagehide", persist.flush);
    window.addEventListener("beforeunload", persist.flush);
    document.addEventListener("visibilitychange", flushIfHidden);
    return () => {
      window.removeEventListener("pagehide", persist.flush);
      window.removeEventListener("beforeunload", persist.flush);
      document.removeEventListener("visibilitychange", flushIfHidden);
      persist.flush();
    };
  }, [persist]);

  const actions = useMemo(() => createActions(liveDispatch, current), [liveDispatch, current]);

  // The URL mirrors the focused pane's active tab. Actions keep the two in
  // step themselves; this covers navigations from outside and start-up (see
  // `urlSync`). It reads the live state, so a render that shows an older
  // state can't make it reopen a document an action has just closed.
  const seenUrl = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const urlChanged = seenUrl.current !== urlUri;
    seenUrl.current = urlUri;
    const sync = urlSync(current.state, urlUri, urlChanged);
    if (sync.kind === "open") liveDispatch({ type: "open", uri: sync.uri });
    else if (sync.kind === "show") {
      current.navigate(sync.uri ? hrefFor(sync.uri) : "/", { replace: true });
      current.urlUri = sync.uri;
    }
  }, [urlUri, activeUri, current, liveDispatch]);

  // Closed tabs forget their editor state.
  useEffect(() => keepTabStates(state.openTabs), [state.openTabs]);

  const value = useMemo(() => ({ state, activeUri, dispatch: liveDispatch }), [state, activeUri, liveDispatch]);
  return (
    <WorkspaceActionsContext.Provider value={actions}>
      <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
    </WorkspaceActionsContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}

/** Workspace actions; the returned object never changes, so using it doesn't cause re-renders. */
export function useWorkspaceActions() {
  const ctx = useContext(WorkspaceActionsContext);
  if (!ctx) throw new Error("useWorkspaceActions must be used inside WorkspaceProvider");
  return ctx;
}

// ── Groups ───────────────────────────────────────────────────────────────────

/**
 * The group a path belongs to: the group holding the innermost folder that
 * contains it (longest-prefix match, so a nested folder's group wins over
 * its parent's).
 */
export function groupOf(groups: FolderGroup[], path: string, caseInsensitive: boolean): FolderGroup | null {
  let best: { group: FolderGroup; length: number } | null = null;
  for (const group of groups) {
    for (const folder of group.folders) {
      if (isInside(path, folder, caseInsensitive) && (!best || folder.length > best.length)) {
        best = { group, length: folder.length };
      }
    }
  }
  return best?.group ?? null;
}

// ── Folder colours (tab hints and explorer roots) ────────────────────────────

const FOLDER_COLOURS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"];

export function folderColour(index: number) {
  return FOLDER_COLOURS[index % FOLDER_COLOURS.length];
}
