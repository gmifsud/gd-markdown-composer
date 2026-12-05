import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode,
  type RefObject,
} from "react";
import type { ImperativePanelGroupHandle } from "react-resizable-panels";
import { FileText, Loader2, Plus } from "lucide-react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { TabBar } from "@/components/layout/tab-bar";
import { PaneContext, type PaneInfo } from "@/components/layout/pane-context";
import { DocumentEditor, EditorLoading, FileEditor } from "@/components/editor/editor-loaders";
import { useCreateDocument } from "@/hooks/use-documents";
import {
  MAX_PANES, dropZoneAt, focusedPane, paneOrder, splitPercents, type DropZone, type Layout, type Pane, type PaneId,
  type PaneState,
} from "@/lib/panes";
import { dbUri, parseUri, useWorkspace, useWorkspaceActions } from "@/lib/workspace";
import { commandRegistry, type Command } from "@/lib/commands";
import { focusEditor } from "@/lib/active-editor";
import { requestEditorFocus, tabState } from "@/lib/tab-state";
import { isDocumentHeld, subscribeHandoff } from "@/lib/editor-handoff";
import { focusPlaceOf, requestPaneFocus, shouldTakeDomFocus, takePaneFocusRequest } from "@/lib/pane-focus";
import { TAB_DRAG_TYPE, dropTab, endTabDrag, isTabDrag, paneShortcut, useTabDragging } from "@/lib/pane-input";

/** The smallest a pane can be made, in percent of its split. */
const MIN_PANE_SIZE = 15;

/**
 * Whether to wait before mounting the document's editor: another editor for
 * it (in another pane, or at the tab's old address) still holds it. Only the
 * first mount waits: once this editor is shown it holds the document itself,
 * so later checks would find its own hold.
 */
function useWaitForHandoff(key: object | null): boolean {
  const shown = useRef(false);
  const wait = useSyncExternalStore(subscribeHandoff, () => !shown.current && key !== null && isDocumentHeld(key));
  // Set at commit, before the editor's own hold (a passive effect) is taken.
  useLayoutEffect(() => {
    if (!wait) shown.current = true;
  }, [wait]);
  return wait;
}

/**
 * The editor for a tab. Keyed by tab so each document gets fresh editor
 * state, and switching tabs unmounts the previous editor, which flushes its
 * unsaved edits.
 *
 * When the document's editor moves (another pane, a pane closed or joined,
 * a file moved on disk, the mobile layout), the old editor is still mounted
 * while this one first renders. Until it has left its unsaved edits with the
 * tab and saved them, a placeholder shows instead, and the editor mounts once
 * the old one lets go (lib/editor-handoff.ts). Then it reads those edits, and
 * a file is read after the last save reached it. With nothing unsaved, the
 * old editor lets go in the same commit that removed it.
 */
export function ActiveEditor({ uri }: { uri: string }) {
  const ref = parseUri(uri);
  const wait = useWaitForHandoff(ref ? tabState(uri) : null);
  if (!ref) return <EmptyState />;
  if (wait) return <EditorLoading label="Opening..." />;
  return ref.kind === "db"
    ? <DocumentEditor key={uri} id={ref.id} />
    : <FileEditor key={uri} uri={uri} path={ref.path} />;
}

export function EmptyState() {
  const createMutation = useCreateDocument();
  const { open } = useWorkspaceActions();

  const handleCreate = () => {
    createMutation.mutate({}, {
      onSuccess: (newDoc) => open(dbUri(newDoc.id))
    });
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center bg-gray-50/30">
      <div className="w-20 h-20 bg-white shadow-sm shadow-black/5 rounded-[1.5rem] flex items-center justify-center border border-gray-100 mb-6 text-gray-300">
        <FileText className="w-8 h-8" strokeWidth={1.5} />
      </div>
      <h2 className="text-2xl font-bold mb-2 text-gray-900 tracking-tight">No Document Selected</h2>
      <p className="text-gray-500 text-[15px] mb-8 max-w-[320px] text-center leading-relaxed">
        Open a file from the explorer, pick a document, or create a new one.
      </p>
      <Button
        onClick={handleCreate}
        disabled={createMutation.isPending}
        className="rounded-full px-8 h-12 shadow-md hover:shadow-lg transition-all text-[14px] font-semibold"
      >
        {createMutation.isPending ? (
          <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Creating...</>
        ) : (
          <><Plus className="w-4 h-4 mr-2" /> Create New Document</>
        )}
      </Button>
    </div>
  );
}

/** Where DOM focus is now (see pane-focus.ts). */
const domFocusPlace = () => focusPlaceOf(document.activeElement, document.body);

/**
 * Puts the caret in a pane that an action focused: in its editor, or, when
 * that shows no source or is still loading, on its active tab (a loading
 * editor then takes focus from the tab when it mounts).
 */
function takeCaret(root: HTMLElement | null, uri: string | null) {
  const result = uri ? focusEditor(uri) : "not-mounted";
  if (result === "focused") return;
  root?.querySelector<HTMLElement>('[role="tab"][data-active="true"]')?.focus({ preventScroll: true });
  if (uri && result === "not-mounted") requestEditorFocus(uri);
}

/**
 * One pane: its tab strip and the editor for its active tab. Memoised on
 * `pane` (the pane model keeps untouched panes' objects) and `focused`, so
 * a change in one pane doesn't re-render the others.
 */
export const PaneView = memo(function PaneView({ pane, focused }: { pane: Pane; focused: boolean }) {
  const { focusPane } = useWorkspaceActions();
  const root = useRef<HTMLDivElement>(null);
  // One object per pane and focus state: a fresh value would re-render every editor below.
  const info = useMemo<PaneInfo>(() => ({ paneId: pane.id, focused }), [pane.id, focused]);
  // Focus follows the pointer and the caret: a click, or anything (a reveal,
  // Tab) putting focus inside this pane, makes it the focused pane.
  const takenByUser = useRef(false);
  const take = () => {
    if (focused) return;
    takenByUser.current = true;
    focusPane(pane.id);
  };

  // And the caret follows focus: when an action focuses this pane while the
  // caret is in another one, the caret moves here (see pane-focus.ts). Runs
  // after the palette has given focus back, as it runs its actions after that.
  useEffect(() => {
    if (!focused) return;
    const byUser = takenByUser.current;
    takenByUser.current = false;
    const request = takePaneFocusRequest();
    if (byUser || !shouldTakeDomFocus(pane.id, domFocusPlace(), request)) return;
    takeCaret(root.current, pane.active);
    // Only when this pane becomes focused, with its active tab at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);

  return (
    <PaneContext.Provider value={info}>
      <div
        ref={root}
        className="flex-1 flex flex-col min-w-0 min-h-0 h-full"
        onPointerDownCapture={take}
        onFocusCapture={take}
        data-pane-id={pane.id}
        data-testid={`pane-${pane.id}`}
      >
        <TabBar paneId={pane.id} />
        <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col">
          {pane.active ? <ActiveEditor key={pane.active} uri={pane.active} /> : <EmptyState />}
          <DropOverlay paneId={pane.id} />
        </div>
      </div>
    </PaneContext.Provider>
  );
});

/** The part of the pane each drop zone highlights. */
const ZONE_CLASS: Record<DropZone, string> = {
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
  center: "inset-0",
};

/**
 * Over a pane's editor while a tab is dragged: shows where the tab would go
 * (an edge splits the pane, the centre moves the tab into it) and takes the
 * drop. It exists, and takes pointer events, only during a tab drag.
 */
function DropOverlay({ paneId }: { paneId: PaneId }) {
  const dragging = useTabDragging();
  const { state } = useWorkspace();
  const { moveTab } = useWorkspaceActions();
  const [zone, setZone] = useState<DropZone | null>(null);
  useEffect(() => { if (!dragging) setZone(null); }, [dragging]);
  if (!dragging) return null;

  const zoneAt = (e: DragEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const canSplit = state.paneState.panes.length < MAX_PANES;
    return dropZoneAt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, canSplit);
  };

  return (
    <div
      className="absolute inset-0 z-40"
      onDragOver={(e) => {
        if (!isTabDrag(e.dataTransfer.types)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const next = zoneAt(e);
        if (next !== zone) setZone(next);
      }}
      // The highlight below takes no pointer events, so this only fires on really leaving.
      onDragLeave={() => setZone(null)}
      onDrop={(e) => {
        const uri = e.dataTransfer.getData(TAB_DRAG_TYPE);
        if (!uri) return;
        e.preventDefault();
        const at = zoneAt(e);
        setZone(null);
        endTabDrag();
        dropTab(state.paneState, moveTab, uri, paneId, at === "center" ? undefined : at);
      }}
      data-testid={`pane-drop-${paneId}`}
    >
      {zone && (
        <div
          className={`pointer-events-none absolute rounded-sm border-2 border-[#007fd4]/60 bg-[#007fd4]/15 ${ZONE_CLASS[zone]}`}
          aria-hidden
          data-testid={`pane-drop-zone-${zone}`}
        />
      )}
    </div>
  );
}

/** Keys that resize a focused splitter (see react-resizable-panels' window splitter behaviour). */
const RESIZE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter"]);

/**
 * Two parts of the layout side by side (`row`) or stacked (`column`). The
 * sizes are saved when a drag ends, never while dragging.
 */
function SplitView({ layout, path, first, second }: {
  layout: Extract<Layout, { kind: "split" }>;
  path: number[];
  first: ReactNode;
  second: ReactNode;
}) {
  const { setSplitSizes } = useWorkspaceActions();
  const group = useRef<ImperativePanelGroupHandle>(null);
  const [a, b] = splitPercents(layout.sizes, MIN_PANE_SIZE);
  const id = `pane-split-${path.join(".") || "root"}`;

  // Sizes changed in the workspace rather than by dragging (a reset, a
  // reused split): the group follows. After a drag they already match.
  useEffect(() => {
    const current = group.current?.getLayout();
    if (current?.length === 2 && Math.abs(current[0] - a) > 0.5) group.current?.setLayout([a, b]);
  }, [a, b]);

  const save = () => {
    const sizes = group.current?.getLayout();
    if (sizes?.length !== 2) return;
    const round = (n: number) => Math.round(n * 100) / 100;
    setSplitSizes(path, [round(sizes[0]), round(sizes[1])]);
  };

  return (
    <ResizablePanelGroup
      ref={group}
      id={id}
      direction={layout.direction === "row" ? "horizontal" : "vertical"}
      className="flex-1 min-h-0 min-w-0"
    >
      <ResizablePanel id={`${id}-0`} order={1} defaultSize={a} minSize={MIN_PANE_SIZE} className="flex flex-col min-h-0 min-w-0">
        {first}
      </ResizablePanel>
      <ResizableHandle
        withHandle
        className="w-1.5 data-[panel-group-direction=vertical]:h-1.5 bg-gray-100 hover:bg-[#007fd4]/50 data-[resize-handle-state=drag]:bg-[#007fd4]/70 transition-colors"
        onDragging={(dragging) => { if (!dragging) save(); }}
        onKeyUp={(e) => { if (RESIZE_KEYS.has(e.key)) save(); }}
        onDoubleClick={() => {
          group.current?.setLayout([50, 50]);
          setSplitSizes(path, [50, 50]);
        }}
        title="Drag to resize · double-click to reset"
        data-testid="pane-split-handle"
      />
      <ResizablePanel id={`${id}-1`} order={2} defaultSize={b} minSize={MIN_PANE_SIZE} className="flex flex-col min-h-0 min-w-0">
        {second}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

/**
 * The layout tree as resizable panel groups whose leaves are empty slots, one
 * per pane. The panes themselves are not inside it (see PaneLayout): this tree
 * changes shape when panes split, close or join, and React remounts whatever
 * moves to a new parent.
 */
function renderSlots(layout: Layout, path: number[]): ReactNode {
  if (layout.kind === "split") {
    return (
      <SplitView
        key={`split-${layout.direction}`}
        layout={layout}
        path={path}
        first={renderSlots(layout.children[0], [...path, 0])}
        second={renderSlots(layout.children[1], [...path, 1])}
      />
    );
  }
  return <div key={layout.pane} className="flex-1 min-w-0 min-h-0 h-full" data-pane-slot={layout.pane} />;
}

/**
 * Lays each pane's frame exactly over its slot, after every layout change
 * and whenever a slot or the editor area changes size (a splitter dragged,
 * the window or sidebar resized). Runs before paint, so panes never show out
 * of place.
 */
function usePanePlacement(host: RefObject<HTMLDivElement>, paneState: PaneState) {
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const place = () => {
      const box = root.getBoundingClientRect();
      root.querySelectorAll<HTMLElement>(":scope > [data-pane-frame]").forEach(frame => {
        const slot = root.querySelector<HTMLElement>(`[data-pane-slot="${CSS.escape(frame.dataset.paneFrame ?? "")}"]`);
        if (!slot) {
          frame.style.display = "none";
          return;
        }
        const rect = slot.getBoundingClientRect();
        frame.style.display = "";
        frame.style.left = `${rect.left - box.left}px`;
        frame.style.top = `${rect.top - box.top}px`;
        frame.style.width = `${rect.width}px`;
        frame.style.height = `${rect.height}px`;
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    root.querySelectorAll("[data-pane-slot]").forEach(slot => observer.observe(slot));
    return () => observer.disconnect();
  }, [host, paneState]);
}

/**
 * The View commands and their shortcuts: split, move a tab on, focus pane
 * 1–4, close a pane, join them all. Registered once; each `when` reads the
 * current panes. Actions that focus another pane note where DOM focus is
 * first, so the caret can follow (see pane-focus.ts). The palette swallows
 * the shortcuts while it is open (swallowedInPalette).
 */
function usePaneCommands(paneState: PaneState) {
  const actions = useWorkspaceActions();
  const live = useRef(paneState);
  live.current = paneState;

  useEffect(() => {
    const canSplit = () => {
      const ps = live.current;
      const pane = focusedPane(ps);
      // A split moves the active tab out, so the pane needs another one to keep.
      return ps.panes.length < MAX_PANES && !!pane.active && pane.tabs.length > 1;
    };
    const several = () => live.current.panes.length > 1;
    const caretFollows = () => requestPaneFocus(domFocusPlace());
    // Focus Pane N asks to go to that pane: the caret goes there even from the explorer.
    const focusAt = (index: number) => {
      const ps = live.current;
      const id = paneOrder(ps)[index];
      if (!id) return;
      if (id !== ps.focused) {
        requestPaneFocus(domFocusPlace(), Date.now(), true);
        actions.focusPaneAt(index);
        return;
      }
      // Already the focused pane, so its effect won't run: move the caret here directly.
      const pane = ps.panes.find(p => p.id === id);
      if (pane && shouldTakeDomFocus(id, domFocusPlace(), { from: null, at: Date.now(), explicit: true })) {
        takeCaret(document.querySelector<HTMLElement>(`[data-pane-id="${id}"]`), pane.active);
      }
    };
    const splitRight = () => { caretFollows(); actions.split("right"); };

    const commands: Command[] = [
      { id: "view.splitRight", title: "Split Right", category: "View", keys: "Mod+\\", when: canSplit, run: splitRight },
      {
        id: "view.splitDown", title: "Split Down", category: "View", when: canSplit,
        run: () => { caretFollows(); actions.split("down"); },
      },
      {
        id: "view.moveTabNext", title: "Move Tab to Next Pane", category: "View",
        when: () => several() && !!focusedPane(live.current).active,
        run: () => { caretFollows(); actions.moveTabToNextPane(); },
      },
      ...[1, 2, 3, 4].map((n): Command => ({
        id: `view.focusPane${n}`, title: `Focus Pane ${n}`, category: "View", keys: `Mod+${n}`,
        when: () => n <= live.current.panes.length,
        run: () => focusAt(n - 1),
      })),
      {
        id: "view.closePane", title: "Close Pane", category: "View", when: several,
        // The pane that takes over gets the caret, as after a join.
        run: () => { caretFollows(); actions.closePane(live.current.focused); },
      },
      {
        id: "view.joinPanes", title: "Join All Panes", category: "View", when: several,
        run: () => { caretFollows(); actions.joinPanes(); },
      },
    ];
    const unregister = commandRegistry.register(commands);

    const onKey = (e: KeyboardEvent) => {
      const shortcut = paneShortcut(e);
      if (!shortcut) return;
      if (shortcut.kind === "focus") {
        if (shortcut.index >= live.current.panes.length) return;
        e.preventDefault();
        focusAt(shortcut.index);
      } else if (canSplit()) {
        e.preventDefault();
        splitRight();
      }
    };
    window.addEventListener("keydown", onKey);
    // A drag that ends without reaching a drop zone (Esc, dropped elsewhere) hides the overlays.
    window.addEventListener("dragend", endTabDrag);
    window.addEventListener("drop", endTabDrag);
    return () => {
      unregister();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragend", endTabDrag);
      window.removeEventListener("drop", endTabDrag);
    };
  }, [actions]);
}

/**
 * The editor area: every pane, laid out by the workspace's split tree.
 *
 * Each pane is rendered once, in a flat list keyed by pane id, in a frame laid
 * over the slot its layout leaf provides (usePanePlacement). So a pane keeps
 * its editor, find bar, scroll and diagrams when the layout around it changes
 * shape: splitting, closing or joining other panes never remounts it. The
 * list is in id order, not layout order, so no frame's DOM node ever moves
 * (moving one would reload its iframes and lose its scroll).
 *
 * With one pane, the frame covers the whole area and there is no accent: the
 * screen is exactly as before panes.
 */
export function PaneLayout() {
  const { state } = useWorkspace();
  const paneState = state.paneState;
  usePaneCommands(paneState);
  const host = useRef<HTMLDivElement>(null);
  usePanePlacement(host, paneState);
  // Only the panes change these, so other workspace changes re-render nothing here.
  const slots = useMemo(() => renderSlots(paneState.layout, []), [paneState.layout]);
  const frames = useMemo(() => {
    const focused = focusedPane(paneState).id;
    const several = paneState.panes.length > 1;
    const byId = [...paneState.panes].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
    return byId.map(pane => (
      // Fills the area until usePanePlacement puts it over its slot (before paint).
      <div key={pane.id} className="absolute inset-0 flex flex-col min-w-0 min-h-0" data-pane-frame={pane.id}>
        <PaneView pane={pane} focused={pane.id === focused} />
        {several && pane.id === focused && (
          <div className="pointer-events-none absolute inset-0 z-20 border border-[#007fd4]" aria-hidden data-testid="pane-focus-outline" />
        )}
      </div>
    ));
  }, [paneState]);
  return (
    // data-pane-host: while a pane splitter is dragged, index.css makes the
    // frames ignore the pointer, so an HTML preview can't swallow the drag.
    <div ref={host} className="relative flex-1 flex flex-col min-w-0 min-h-0 h-full" data-pane-host>
      {slots}
      {frames}
    </div>
  );
}
