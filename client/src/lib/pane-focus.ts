import type { PaneId } from "@/lib/panes";

/**
 * Moving the caret with the focused pane. When an action (Focus Pane N, a
 * split, moving a tab, joining, closing a pane, opening a document another
 * pane holds) focuses another pane while the caret is in a pane, the caret
 * follows, so typing goes to the pane you're looking at. Focus outside every
 * pane (the explorer, a dialog, the palette's input) is left where it is,
 * except by Focus Pane N, which asks to go to that pane.
 *
 * A pane only learns that it became focused after the render, and by then the
 * element that had DOM focus may be gone (a split moves the editor away). So
 * actions that can remove it note where DOM focus was beforehand.
 */

/** Where DOM focus is: inside a pane, elsewhere in the app, or nowhere (the body; e.g. its element was removed). */
export type FocusPlace = { pane: PaneId } | "outside" | "none";

interface ElementLike {
  closest(selector: string): { getAttribute(name: string): string | null } | null;
}

/** Where `active` (document.activeElement) is. Panes mark their root with `data-pane-id`. */
export function focusPlaceOf(active: ElementLike | null, body: unknown): FocusPlace {
  if (!active || active === body) return "none";
  const pane = active.closest("[data-pane-id]")?.getAttribute("data-pane-id");
  return pane ? { pane } : "outside";
}

/** A note left by an action: the pane DOM focus was in when it started (null: not in a pane). */
export interface PaneFocusRequest {
  from: PaneId | null;
  at: number;
  /** Focus Pane N: the user asked to go to the pane, so the caret goes there even from outside the panes. */
  explicit?: boolean;
}

/** Requests older than this were left by an action that changed nothing; they no longer apply. */
const REQUEST_TTL_MS = 1000;

let request: PaneFocusRequest | null = null;

/** Called by an action that may focus another pane, before it runs. `explicit` for Focus Pane N. */
export function requestPaneFocus(place: FocusPlace, now = Date.now(), explicit = false) {
  request = { from: typeof place === "object" ? place.pane : null, at: now, ...(explicit ? { explicit } : {}) };
}

/** The pending request, once; null when there is none or it is stale. */
export function takePaneFocusRequest(now = Date.now()): PaneFocusRequest | null {
  const taken = request;
  request = null;
  return taken && now - taken.at <= REQUEST_TTL_MS ? taken : null;
}

/**
 * Whether pane `pane`, which an action has just focused, should take DOM focus.
 * - Already inside it: no.
 * - Inside another pane: yes.
 * - Outside every pane: only for an explicit request (Focus Pane N).
 * - Nowhere: for an explicit request, or if the action started with focus in
 *   a pane (its element went away).
 */
export function shouldTakeDomFocus(pane: PaneId, place: FocusPlace, request: PaneFocusRequest | null): boolean {
  if (typeof place === "object") return place.pane !== pane;
  if (request?.explicit) return true;
  if (place === "outside") return false;
  return request?.from != null;
}
