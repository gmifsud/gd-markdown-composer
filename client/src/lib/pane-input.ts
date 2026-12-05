import { useSyncExternalStore } from "react";
import { focusPlaceOf, requestPaneFocus } from "@/lib/pane-focus";
import { moveTab, type Edge, type PaneId, type PaneState } from "@/lib/panes";
import { requestEditorFocus } from "@/lib/tab-state";

/**
 * Pointer and keyboard input for docking panes: dragging a tab onto a pane,
 * and the pane shortcuts. The layout itself is in `panes.ts`.
 */

// ── Dragging tabs ────────────────────────────────────────────────────────────

/** The drag data type of a tab; its value is the tab's URI. */
export const TAB_DRAG_TYPE = "application/x-mdc-tab";

/** Whether a drag carries a tab (and not, say, an explorer row or files from the OS). */
export function isTabDrag(types: ArrayLike<string> | null | undefined): boolean {
  return !!types && Array.from(types).includes(TAB_DRAG_TYPE);
}

// While a tab is being dragged, every pane shows its drop overlay. Only then
// does the overlay take pointer events, so it never swallows anything else.
let tabDragging = false;
const dragListeners = new Set<() => void>();

export function setTabDragging(value: boolean) {
  if (tabDragging === value) return;
  tabDragging = value;
  dragListeners.forEach(l => l());
}

export function isTabDragging(): boolean {
  return tabDragging;
}

export function useTabDragging(): boolean {
  return useSyncExternalStore(
    (listener) => { dragListeners.add(listener); return () => { dragListeners.delete(listener); }; },
    () => tabDragging,
  );
}

// ── Shortcuts ────────────────────────────────────────────────────────────────

export interface ShortcutKey {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

export type PaneShortcut = { kind: "focus"; index: number } | { kind: "splitRight" };

/**
 * Mod+1…Mod+4 focus pane 1–4 (`index` 0–3, reading order) and Mod+\ splits
 * right. Keys someone else already handled are left alone. The physical key
 * counts as well as the character, so layouts whose number row doesn't type
 * digits without Shift (AZERTY) still work.
 */
export function paneShortcut(e: ShortcutKey): PaneShortcut | null {
  if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return null;
  const digit = /^Digit([1-4])$/.exec(e.code ?? "")?.[1] ?? (/^[1-4]$/.test(e.key) ? e.key : null);
  if (digit) return { kind: "focus", index: Number(digit) - 1 };
  if (e.code === "Backslash" || e.key === "\\") return { kind: "splitRight" };
  return null;
}

// ── Starting and ending a tab drag ───────────────────────────────────────────

let showTimer: ReturnType<typeof setTimeout> | null = null;

/** A tab starts being dragged: its URI travels as `TAB_DRAG_TYPE`, and the panes show their drop zones. */
export function beginTabDrag(data: DataTransfer, uri: string) {
  data.setData(TAB_DRAG_TYPE, uri);
  data.effectAllowed = "move";
  // Changing the page during dragstart can cancel the drag in Chromium, so the overlays appear just after.
  if (showTimer) clearTimeout(showTimer);
  showTimer = setTimeout(() => {
    showTimer = null;
    setTabDragging(true);
  }, 0);
}

/** The tab drag ended: dropped or cancelled. */
export function endTabDrag() {
  if (showTimer) clearTimeout(showTimer);
  showTimer = null;
  setTabDragging(false);
}

/**
 * Drops `uri` on pane `target`: into it, or with `edge` into a new pane split
 * off that side. A drop that changes nothing does nothing. The caret follows
 * the tab (see pane-focus.ts).
 */
export function dropTab(
  ps: PaneState, move: (uri: string, target: PaneId, edge?: Edge) => void, uri: string, target: PaneId, edge?: Edge,
) {
  if (moveTab(ps, uri, target, edge) === ps) return;
  requestPaneFocus(focusPlaceOf(document.activeElement, document.body));
  requestEditorFocus(uri);
  move(uri, target, edge);
}
