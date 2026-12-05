import { useCallback, useEffect, useReducer, useRef } from "react";
import { encodedSize, DocumentNotFoundError, KEEPALIVE_BODY_LIMIT } from "@/hooks/use-documents";
import { FsConflictError, FsNotFoundError } from "@/lib/fs-api";
import { registerPendingSave } from "@/lib/pending-saves";
import { holdDocument } from "@/lib/editor-handoff";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { editsToLeave, type UnsavedEdits } from "@/lib/tab-state";

export interface Snapshot {
  content: string;
  title: string;
}

export interface SaveOptions {
  keepalive: boolean;
  /** Write even if the target changed since it was loaded (after the user chose Overwrite). */
  force: boolean;
}

/** Persists a snapshot. Throw FsConflictError on a conflicting external change. */
export type Saver = (snapshot: Snapshot, options: SaveOptions) => Promise<void>;

const sameSnapshot = (a: Snapshot, b: Snapshot) => a.content === b.content && a.title === b.title;

export type SaveStatus = "saved" | "dirty" | "saving" | "conflict";

interface AutosaveOptions {
  delay?: number;
  /** Read-only documents never save. */
  enabled?: boolean;
  /** Start paused, as after a conflict (edits brought back to a document that changed meanwhile). */
  initialConflict?: boolean;
  /**
   * Where edits still unsaved when the editor goes away are left, so they can
   * be brought back: the tab's state. The editor also holds it while mounted
   * (lib/editor-handoff.ts), so the next editor for the document waits for
   * this one's edits to be left there and saved.
   */
  keep?: { unsaved: UnsavedEdits | null };
  /** The document's tab URI, so it can be flushed on its own (before moving its file). */
  uri?: string;
}

/**
 * Auto-saves a document after `delay` ms without edits, and flushes
 * immediately on unmount (switching documents), Ctrl/Cmd+S, page hide/unload
 * and desktop window close. Saves run one at a time, in order, so an older
 * save never lands after a newer one. If the target changed elsewhere,
 * auto-save pauses and a toast offers to overwrite.
 *
 * Mount one instance per document (key the component by the document).
 */
export function useAutosave(current: Snapshot, initial: Snapshot, save: Saver, options: AutosaveOptions = {}) {
  const { delay = 1000, enabled = true, initialConflict = false, keep, uri } = options;
  const { toast } = useToast();
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const latest = useRef(current);
  latest.current = current;
  const saveRef = useRef(save);
  saveRef.current = save;
  // Last snapshot confirmed saved, and the one currently being sent.
  const saved = useRef(initial);
  const inFlight = useRef<Snapshot | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const gone = useRef(false);
  const conflict = useRef(initialConflict);

  const isDirty = useCallback(
    () => enabled && !gone.current && !sameSnapshot(latest.current, inFlight.current ?? saved.current),
    [enabled],
  );

  // `flush` is defined below; the conflict toast needs to call it.
  const flushRef = useRef<(force?: boolean) => Promise<boolean>>(async () => true);
  const showConflictRef = useRef(() => {});
  showConflictRef.current = () => toast({
    title: "File changed on disk",
    description: "It was modified outside the editor. Your edits are not saved yet.",
    variant: "destructive",
    action: (
      <ToastAction altText="Overwrite the file with your edits" onClick={() => void flushRef.current(true)}>
        Overwrite
      </ToastAction>
    ),
  });

  const send = useCallback((snapshot: Snapshot, keepalive: boolean, force: boolean): Promise<boolean> => {
    inFlight.current = snapshot;
    rerender();
    return saveRef.current(snapshot, { keepalive, force })
      .then(() => {
        saved.current = snapshot;
        conflict.current = false;
        return true;
      })
      .catch(err => {
        if (err instanceof DocumentNotFoundError || err instanceof FsNotFoundError) {
          // Deleted elsewhere (or just now): nothing left to save to.
          gone.current = true;
          toast({ description: "This document no longer exists, so edits aren't being saved.", variant: "destructive" });
          return true;
        }
        if (err instanceof FsConflictError) {
          conflict.current = true;
          showConflictRef.current();
          return false;
        }
        toast({ title: "Error", description: "Failed to save", variant: "destructive" });
        return false;
      })
      .finally(() => {
        if (inFlight.current === snapshot) inFlight.current = null;
        rerender();
      });
  }, [toast]);

  /** Queued save of the latest edits. */
  const flush = useCallback((force = false): Promise<boolean> => {
    // While paused by a conflict, saving replaces the other changes: only after
    // the user confirms (Overwrite), never from Save or Ctrl+S alone.
    if (conflict.current && !force) {
      if (isDirty()) showConflictRef.current();
      return Promise.resolve(false);
    }
    const run = queue.current.then(() => (isDirty() ? send({ ...latest.current }, false, force) : true));
    queue.current = run.catch(() => undefined);
    return run;
  }, [isDirty, send]);
  flushRef.current = flush;

  /**
   * Starts a keepalive save synchronously, for page hide/unload. Returns false
   * when the edits are too large for a keepalive request.
   */
  const flushOnUnload = useCallback((): boolean => {
    if (!isDirty() || conflict.current) return true;
    const snapshot = { ...latest.current };
    if (encodedSize(JSON.stringify(snapshot)) > KEEPALIVE_BODY_LIMIT) return false;
    void send(snapshot, true, false);
    return true;
  }, [isDirty, send]);

  // Debounced auto-save (paused while there is an unresolved conflict).
  useEffect(() => {
    if (!isDirty() || conflict.current) return;
    const timer = setTimeout(() => void flush(), delay);
    return () => clearTimeout(timer);
  }, [current.content, current.title, delay, flush, isDirty]);

  // The effect below lives as long as the editor; it reads these at the time.
  const live = useRef({ enabled, isDirty, flush, flushOnUnload });
  live.current = { enabled, isDirty, flush, flushOnUnload };

  // While mounted: hold the document (see lib/editor-handoff.ts) and take part
  // in page-level flushes (Save All, page hide/unload, window close, moving
  // the file). On unmount (another tab shown, or the document shown elsewhere):
  // leave unsaved edits with the tab, save them, and only then let the next
  // editor for the document mount.
  useEffect(() => {
    const release = keep ? holdDocument(keep) : () => {};
    const unregister = registerPendingSave({
      uri,
      isDirty: () => live.current.isDirty(),
      isPaused: () => conflict.current,
      flush: () => live.current.flush(),
      flushOnUnload: () => live.current.flushOnUnload(),
    });
    return () => {
      // Edits not yet confirmed saved stay with the tab until the save below
      // succeeds; edits paused by a conflict stay and aren't saved (see editsToLeave).
      const { unsaved: left, save } = editsToLeave({
        latest: latest.current,
        saved: saved.current,
        conflict: conflict.current,
        saving: inFlight.current !== null,
        editable: live.current.enabled && !gone.current,
      });
      if (keep) keep.unsaved = left;
      if (!save) {
        // Nothing to wait for: the next editor for the document can mount straight away.
        unregister();
        release();
        return;
      }
      // Still registered until the save lands, so moving the file or closing
      // the window waits for it too.
      const settled = live.current.flush().then(ok => {
        // A document deleted (or a file moved) meanwhile keeps its edits with the tab.
        if (ok && !gone.current && keep && keep.unsaved === left) keep.unsaved = null;
      }).finally(unregister);
      release(settled);
    };
    // Once per mount: `keep` and `uri` belong to the document the editor is keyed by.
  }, [keep, uri]);

  const status: SaveStatus = inFlight.current
    ? "saving"
    : conflict.current && isDirty() ? "conflict" : isDirty() ? "dirty" : "saved";
  return { status, flush };
}
