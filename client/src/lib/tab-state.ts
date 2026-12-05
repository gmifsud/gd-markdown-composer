import type { SavedEditor } from "@/components/editor/cm/editor-state";
import type { EditorMode } from "@/lib/workspace";

/**
 * What each open tab remembers while another tab is shown, so switching back
 * returns to the same place. The layout is part of the workspace (saved across
 * restarts); the editor's own state lives here, for this session.
 */

// ── Layout per tab (kept in the workspace state) ─────────────────────────────

/** Edit / split / preview by tab URI. Helpers return the same object when nothing changes. */
export type TabModes = Readonly<Record<string, EditorMode>>;

const MODES: readonly string[] = ["edit", "split", "preview"] satisfies EditorMode[];

export function withTabMode(modes: TabModes, uri: string, mode: EditorMode): TabModes {
  return modes[uri] === mode ? modes : { ...modes, [uri]: mode };
}

export function moveTabMode(modes: TabModes, from: string, to: string): TabModes {
  if (from === to || !(from in modes)) return modes;
  const { [from]: mode, ...rest } = modes;
  return { ...rest, [to]: mode };
}

export function keepTabModes(modes: TabModes, openTabs: readonly string[]): TabModes {
  const open = new Set(openTabs);
  const entries = Object.entries(modes);
  const kept = entries.filter(([uri]) => open.has(uri));
  return kept.length === entries.length ? modes : Object.fromEntries(kept);
}

/** Layouts read from storage: anything malformed, or for a tab that isn't open, is dropped. */
export function normalizeTabModes(value: unknown, openTabs: readonly string[]): TabModes {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const valid = Object.entries(value).filter(([, mode]) => MODES.includes(mode as string));
  return keepTabModes(Object.fromEntries(valid) as TabModes, openTabs);
}

// ── Editor state per tab (this session) ──────────────────────────────────────

export interface TabState {
  /** The source editor's text state (undo history, selection) and scroll, once it has been shown. */
  current: SavedEditor | null;
  /** How far down the preview was scrolled, in pixels. */
  previewScroll: number;
  /** Edits not yet saved when the tab was left (see `resumeUnsaved`). */
  unsaved: UnsavedEdits | null;
}

/** A document's text and title. */
export interface Snapshot {
  content: string;
  title: string;
}

/**
 * Edits that weren't saved when their tab was left: autosave was paused by a
 * conflict, or the save failed. Kept so they aren't lost with the editor.
 */
export interface UnsavedEdits {
  edits: Snapshot;
  /** The last version known to be saved, which the edits were made on. */
  base: Snapshot;
  /** Autosave was paused because the file changed elsewhere. */
  conflict: boolean;
}

const same = (a: Snapshot, b: Snapshot) => a.content === b.content && a.title === b.title;

/**
 * What to show when a tab with unsaved edits is shown again, given the
 * version just loaded. The edits come back. If the document changed elsewhere
 * in the meantime (or already had), autosave stays paused, so the edits never
 * silently replace someone else's changes. Null when there is nothing to bring
 * back, including when the edits were saved after all.
 */
export function resumeUnsaved(
  unsaved: UnsavedEdits | null, loaded: Snapshot,
): { edits: Snapshot; conflict: boolean } | null {
  if (!unsaved || same(unsaved.edits, loaded)) return null;
  return { edits: unsaved.edits, conflict: unsaved.conflict || !same(unsaved.base, loaded) };
}

/**
 * What an editor that is going away leaves with its tab, and whether it saves
 * first. Edits not yet confirmed saved are left (a save on its way may still
 * fail) until a save confirms them. Edits paused by a conflict are left and
 * not saved: they come back, still paused, when the document is shown again.
 * `save` is also true for a save that is still on its way, so the next editor
 * for the document waits for it (lib/editor-handoff.ts).
 */
export function editsToLeave({ latest, saved, conflict, saving, editable }: {
  /** The editor's text and title now. */
  latest: Snapshot;
  /** The last version confirmed saved. */
  saved: Snapshot;
  /** Autosave is paused by a conflict. */
  conflict: boolean;
  /** A save is on its way. */
  saving: boolean;
  /** False when the editor is read-only or its document no longer exists. */
  editable: boolean;
}): { unsaved: UnsavedEdits | null; save: boolean } {
  const unsaved = editable && !same(latest, saved) ? { edits: { ...latest }, base: saved, conflict } : null;
  return { unsaved, save: !conflict && (unsaved !== null || saving) };
}

const states = new Map<string, TabState>();

/**
 * The state of a tab. Editors hold on to the object, so a tab that moves to a
 * new address keeps receiving its editor's last save, and one that was closed
 * no longer affects a tab opened later at the same address.
 */
export function tabState(uri: string): TabState {
  let state = states.get(uri);
  if (!state) states.set(uri, (state = { current: null, previewScroll: 0, unsaved: null }));
  return state;
}

export function moveTabState(from: string, to: string) {
  const state = states.get(from);
  if (!state || from === to) return;
  states.delete(from);
  states.set(to, state);
}

/** Forgets every tab that isn't open any more. */
export function keepTabStates(openTabs: readonly string[]) {
  const open = new Set(openTabs);
  Array.from(states.keys()).forEach(uri => { if (!open.has(uri)) states.delete(uri); });
}

// ── Focus on switching ───────────────────────────────────────────────────────

// Opening a tab puts the caret back in its editor. Closing one doesn't, even
// though the next tab is shown: pressing Delete again on the tab strip must
// not delete text.
let focusRequest: string | null = null;

export function requestEditorFocus(uri: string) {
  focusRequest = uri;
}

export function cancelEditorFocus() {
  focusRequest = null;
}

/** Whether `uri` was just switched to; true once per request. */
export function takeEditorFocus(uri: string): boolean {
  if (focusRequest !== uri) return false;
  focusRequest = null;
  return true;
}

/** Back to a fresh session (tests). */
export function resetTabStates() {
  states.clear();
  focusRequest = null;
}
