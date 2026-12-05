/**
 * Registry of editors with unsaved changes, so edits can be flushed when the
 * user presses Ctrl/Cmd+S (focused pane only), hides or reloads the page, or closes the desktop
 * window (electron/main.cjs calls window.__flushPendingSaves before closing).
 */

export interface PendingSaveSource {
  /** The tab URI of the document it saves, so one document can be flushed wherever it is shown. */
  uri?: string;
  isDirty(): boolean;
  /** True while a "changed on disk" conflict pauses autosave; its Overwrite decision belongs to the pane showing it. */
  isPaused(): boolean;
  /** Saves now (queued behind any save in progress). Resolves `false` on failure. */
  flush(): Promise<boolean>;
  /**
   * Synchronously starts a keepalive request that survives page unload.
   * Returns `false` when the edits are too large for one.
   */
  flushOnUnload(): boolean;
}

const sources = new Set<PendingSaveSource>();

export function registerPendingSave(source: PendingSaveSource): () => void {
  sources.add(source);
  return () => {
    sources.delete(source);
  };
}

export function hasPendingSaves(): boolean {
  for (const source of Array.from(sources)) {
    if (source.isDirty()) return true;
  }
  return false;
}

/**
 * Flushes every dirty editor. Resolves `true` when all of them saved.
 * `skipPaused` leaves out editors whose autosave a conflict has paused (Save All).
 */
export async function flushAllPendingSaves(options: { skipPaused?: boolean } = {}): Promise<boolean> {
  const results = await Promise.all(
    Array.from(sources).map(source => (
      source.isDirty() && !(options.skipPaused && source.isPaused()) ? source.flush() : Promise.resolve(true)
    )),
  );
  return results.every(Boolean);
}

/**
 * Saves one document's edits, in whichever pane its editor is (focused or
 * not), and resolves when they and any save already on its way have landed:
 * `true` when all of them saved, or when no editor holds the document.
 * A document paused by a conflict resolves `false` (its editor shows why).
 */
export async function flushPendingSave(uri: string): Promise<boolean> {
  const results = await Promise.all(
    Array.from(sources).filter(source => source.uri === uri).map(source => source.flush()),
  );
  return results.every(Boolean);
}

let focusedSave:(() => Promise<boolean>) | null = null;

/** Registers (or clears, with `null`) the save for the focused pane's document. */
export function setFocusedSave(save: (() => Promise<boolean>) | null) {
  focusedSave = save;
}

/** Clears the focused save, but only when it is still `save`: another pane may have registered its own meanwhile. */
export function clearFocusedSave(save: () => Promise<boolean>) {
  if (focusedSave === save) focusedSave = null;
}

/** Saves the focused pane's document; resolves `true` when there is none. */
export function saveFocused(): Promise<boolean> {
  return focusedSave ? focusedSave() : Promise.resolve(true);
}

/** Starts keepalive saves for every dirty editor. Returns `false` if any edits could not be sent. */
function flushAllOnUnload(): boolean {
  let allSent = true;
  for (const source of Array.from(sources)) {
    if (!source.flushOnUnload()) allSent = false;
  }
  return allSent;
}

declare global {
  interface Window {
    __flushPendingSaves?: () => Promise<void>;
  }
}

const isElectron = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

let installed = false;

/** Installs the page-level hooks once: Ctrl/Cmd+S, visibility/unload flushes and the Electron close hook. */
export function installPendingSaveHooks() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.__flushPendingSaves = async () => {
    await flushAllPendingSaves();
  };

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
      // Never show the browser's "Save page as" dialog.
      e.preventDefault();
      void saveFocused();
    }
  });

  // Hiding the page (switching browser tab, minimising, closing the tab) is
  // the last reliable moment to start a request. Edits too large for a
  // keepalive request get a normal save, which completes if the page stays.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && !flushAllOnUnload()) {
      void flushAllPendingSaves();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (!hasPendingSaves() || flushAllOnUnload()) return;
    // Some edits are too large for a keepalive request: start a normal save
    // (it finishes if the user stays) and ask before leaving.
    void flushAllPendingSaves();
    // In Electron, preventing unload cancels it silently with no prompt, and
    // window close is already flushed by the main process, so skip it there.
    if (!isElectron) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}
