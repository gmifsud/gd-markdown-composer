import { useSyncExternalStore } from "react";
import type { FileKind } from "@shared/fs";

/**
 * Shared state of the editor that is currently shown: its live (possibly
 * unsaved) text for the Outline panel, and "jump to" requests from the
 * Outline and search results.
 */

export interface ActiveEditorInfo {
  /** Tab URI (db:<id> or file:<path>). */
  uri: string;
  fileType: FileKind;
  title: string;
  content: string;
}

export interface RevealTarget {
  /** 0-based line in the source. */
  line: number;
  /** Text to select on that line (a search match). */
  query?: string;
  /** A heading to scroll the preview to: its text and which occurrence of that text. */
  heading?: { text: string; occurrence: number };
}

type RevealHandler = (target: RevealTarget) => void;

let active: ActiveEditorInfo | null = null;
const listeners = new Set<() => void>();
// One handler per document, so a jump reaches that document's editor in whichever pane shows it.
const handlers = new Map<string, RevealHandler>();
const pending = new Map<string, RevealTarget>();

function emit() {
  listeners.forEach(l => l());
}

export function publishActiveEditor(info: ActiveEditorInfo) {
  active = info;
  emit();
}

export function clearActiveEditor(uri: string) {
  if (active?.uri === uri) {
    active = null;
    emit();
  }
}

/** The active editor at call time, for event handlers that shouldn't subscribe. */
export function getActiveEditor(): ActiveEditorInfo | null {
  return active;
}

export function useActiveEditor() {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => active,
  );
}

/** The mounted editor registers how to scroll/select; returns an unregister function. */
export function registerRevealHandler(uri: string, reveal: RevealHandler) {
  handlers.set(uri, reveal);
  const queued = pending.get(uri);
  if (queued) {
    pending.delete(uri);
    // Let the editor finish mounting before scrolling (a timer also runs in background windows).
    setTimeout(() => reveal(queued), 30);
  }
  return () => {
    // Only our own registration: a later one for the same document stays.
    if (handlers.get(uri) === reveal) handlers.delete(uri);
  };
}

/** Jumps to a place in a document; if it isn't open yet, it happens when its editor mounts. */
export function requestReveal(uri: string, target: RevealTarget) {
  const reveal = handlers.get(uri);
  if (reveal) reveal(target);
  else pending.set(uri, target);
}

// One per document, like the reveal handlers: puts the caret in that document's
// source editor, wherever it is shown. Returns false when no source is shown.
const focusers = new Map<string, () => boolean>();

/** The mounted editor registers how to take focus; returns an unregister function. */
export function registerEditorFocus(uri: string, focus: () => boolean) {
  focusers.set(uri, focus);
  return () => {
    if (focusers.get(uri) === focus) focusers.delete(uri);
  };
}

/**
 * Puts the caret in `uri`'s editor: "focused", "no-source" when its editor
 * shows no source (preview only), or "not-mounted" when no editor shows it yet.
 */
export function focusEditor(uri: string): "focused" | "no-source" | "not-mounted" {
  const focus = focusers.get(uri);
  if (!focus) return "not-mounted";
  return focus() ? "focused" : "no-source";
}
