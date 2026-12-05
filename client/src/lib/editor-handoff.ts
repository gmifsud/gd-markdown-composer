/**
 * Hand-off of a document from one editor to the next.
 *
 * When a document's editor moves to a new place on screen (a tab dragged to
 * another pane, a pane closed or joined, a file moved on disk, the window
 * crossing the mobile breakpoint), React unmounts the old editor and mounts
 * the new one in the same commit, and it renders the new one first. The new
 * editor would read the tab's state (lib/tab-state.ts) before the old one's
 * cleanup has left its unsaved edits there, and a file editor would load the
 * file before the old one's last save has reached it.
 *
 * So an editor holds its document while it is mounted, and lets go only once
 * its edits are left with the tab and any save it started has settled (or
 * after RELEASE_TIMEOUT_MS, so a request that hangs can't keep the document
 * from showing). ActiveEditor (pane-layout.tsx) shows a placeholder while the
 * document is held and mounts the editor when it is released.
 *
 * Documents are keyed by their tab state object, not their URI: a tab
 * retargeted to a new address (moveTabState) keeps the same object.
 */

/** How long a new editor waits for the previous one's last save before showing the document anyway. */
export const RELEASE_TIMEOUT_MS = 2500;

/**
 * Lets go of a hold: at once, or when `settled` settles (resolved or
 * rejected), or after `timeoutMs`, whichever comes first. Only the first call counts.
 */
export type Release = (settled?: PromiseLike<unknown> | null, timeoutMs?: number) => void;

const holds = new Map<object, number>();
const listeners = new Set<() => void>();

/** Holds `key` until the returned function releases it. Several holds on one key all have to let go. */
export function holdDocument(key: object): Release {
  holds.set(key, (holds.get(key) ?? 0) + 1);
  let released = false;
  const letGo = () => {
    if (released) return;
    released = true;
    const left = (holds.get(key) ?? 1) - 1;
    if (left > 0) holds.set(key, left);
    else holds.delete(key);
    Array.from(listeners).forEach(listener => listener());
  };
  let called = false;
  return (settled, timeoutMs = RELEASE_TIMEOUT_MS) => {
    if (called) return;
    called = true;
    if (!settled) return letGo();
    const timer = setTimeout(letGo, timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      letGo();
    };
    settled.then(finish, finish);
  };
}

/** Whether an editor still holds `key`. */
export function isDocumentHeld(key: object): boolean {
  return holds.has(key);
}

/** Calls `listener` after any hold is released (for useSyncExternalStore). */
export function subscribeHandoff(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
