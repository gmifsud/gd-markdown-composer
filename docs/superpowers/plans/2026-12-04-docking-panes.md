# Docking Panes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Up to four documents visible at once. You dock a tab to any pane's edge to split that pane, each pane has its own tabs, and one focused pane is what find, the Outline, the palette and Ctrl+S act on.

**Architecture:**
- **Pure layout logic** goes in `lib/panes.ts`, fully unit-tested. It holds a binary layout tree of splits whose leaves are panes, plus every operation on it.
- **The workspace reducer** owns that pane state and derives `openTabs` and the focused document (`activeUri`) from it. The URL becomes a mirror of the focused pane, not the source of truth.
- **The UI** renders the tree with the installed `react-resizable-panels`. Each pane gets a pane context, and editors use it to act only when their pane is focused.

**Tech Stack:** React 18, TypeScript 5.6, Bun (`bun test`), `react-resizable-panels` 2.1.9, wouter, CodeMirror 6.

**Spec:** [docs/superpowers/specs/2026-12-04-docking-panes-design.md](../specs/2026-12-04-docking-panes-design.md)

## Global Constraints

- **Pane rules:**
  - At most **4** panes (`MAX_PANES = 4`).
  - A document is in **at most one** pane.
  - The last remaining pane never closes.
- **No new dependencies.** Reuse `react-resizable-panels` and `client/src/components/ui/resizable.tsx`.
- **Mobile** (below 768 px, `useIsMobile`) shows only the focused pane's active document, laid out as today.
- **Browser history:**
  - Opening a document **pushes** a history entry.
  - Focusing a pane, splitting, moving a tab, joining and closing **replace** it.
  - At "/" on start-up, show the focused pane's saved active tab and replace the URL to match.
- **Saving:**
  - Ctrl+S and the palette's Save save **only the focused pane's** document.
  - "Save All" (toolbar button and palette) saves every editor but **skips editors paused by a conflict**.
  - Hide, unload and window close still flush everything.
- **Close Pane** moves pinned tabs, and tabs hidden by explorer groups, to the sibling pane.
- **Bulk closes act on the focused pane only:** Close All, Close Others, Close to the Right and Close Tabs in "folder".
- **New palette commands (category "View"):**
  - Split Right
  - Split Down
  - Move Tab to Next Pane
  - Focus Pane 1–4
  - Close Pane
  - Join All Panes
- **Shortcuts:** Ctrl/Cmd+1…4 focus panes, Ctrl/Cmd+\\ splits right. In the web build the browser may keep Ctrl+1…4 for itself; the palette commands cover that case.
- **Gates:** `bun test client/src script` and `bun run check` pass after every task.
- **Git:** the user commits and pushes in GitKraken. The executor never commits or pushes, and never stages `.serena/`.

## Review Focus

1. **Moving or closing a pane that holds a document with unsaved or conflicted edits.**
   - Expected: the edits survive, because the remount reads `tab-state` `unsaved`.
   - Covered by: in-app check in Task 6.
   - Pure part: Task 1 `moveTab` keeps the URI unchanged, so per-tab state still applies.
2. **Typing in one pane re-renders the other panes' editors or previews.**
   - Expected: no.
   - Task 1 test: operations return the *same* `Pane` objects for panes they didn't touch, so a memoised `PaneView` skips them. Task 5 memoises `PaneView` on its pane object.
3. **Dragging a splitter floods the workspace with updates and saves.**
   - Expected: sizes are stored once, when the drag ends.
   - Covered by: Task 5 step and in-app check.
4. **Back or Forward to a document whose pane was closed.**
   - Expected: it opens in the focused pane; no pane is recreated.
   - Covered by: Task 2 test `"navigating to a document in no pane opens it in the focused pane"`.
5. **A saved layout that refers to documents deleted meanwhile, or that is damaged.**
   - Expected: those tabs go, empty panes collapse, and the app starts with at least one pane.
   - Covered by: Task 1 `normalizePanes` tests and Task 2 `pruneDb` test.

---

### Task 1: Pane model (pure)

**Files:**
- Create: `client/src/lib/panes.ts`
- Test: `client/src/lib/panes.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PaneId = string;
  export interface Pane { id: PaneId; tabs: string[]; active: string | null }
  export type Layout =
    | { kind: "pane"; pane: PaneId }
    | { kind: "split"; direction: "row" | "column"; children: [Layout, Layout]; sizes: [number, number] };
  export interface PaneState { panes: Pane[]; layout: Layout; focused: PaneId }
  export type Edge = "left" | "right" | "top" | "bottom";
  export type DropZone = Edge | "center";
  export const MAX_PANES = 4;

  export function singlePane(tabs: string[], active: string | null): PaneState;         // id "p1"
  export function allTabs(ps: PaneState): string[];                                      // pane order, no duplicates
  export function paneOf(ps: PaneState, uri: string): Pane | null;
  export function focusedPane(ps: PaneState): Pane;
  export function paneOrder(ps: PaneState): PaneId[];                                    // reading order by geometry
  export function openIn(ps: PaneState, uri: string, pinned: readonly string[]): PaneState;
  export function closeTabs(ps: PaneState, uris: readonly string[], pinned: readonly string[]): PaneState;
  export function moveTab(ps: PaneState, uri: string, target: PaneId, edge?: Edge): PaneState;
  export function closePane(ps: PaneState, id: PaneId, keep: (uri: string) => boolean): { state: PaneState; closed: string[] };
  export function joinAll(ps: PaneState): PaneState;
  export function focus(ps: PaneState, id: PaneId): PaneState;
  export function setSizes(ps: PaneState, path: number[], sizes: [number, number]): PaneState; // path: child indexes from the root
  export function retarget(ps: PaneState, from: string, to: string): PaneState;
  export function normalizePanes(value: unknown, fallbackTabs: string[]): PaneState;
  export function dropZoneAt(x: number, y: number, width: number, height: number, canSplit: boolean): DropZone;
  ```
- **Rules the tests pin:**
  - A new pane's id is `p` + the smallest unused number.
  - A split puts the new pane on the dropped edge and gives each side 50/50 sizes. left/right splits are `"row"` (new pane first for left); top/bottom splits are `"column"`.
  - An emptied pane collapses: its parent split is replaced by the sibling. Focus moves to the sibling if the closed pane was focused.
  - `openIn`: if the document is in a pane, that pane is focused and the document becomes its active tab. Otherwise it is inserted after the focused pane's active tab and becomes active.
  - `closeTabs` picks each pane's new active tab like today's `close`: the next tab to the right in display order (pinned first), otherwise to the left.
  - `dropZoneAt`: the outer 25% on each side is that edge, and the rest is `"center"`. If both an edge band and a top/bottom band apply, the nearer edge wins. With `canSplit` false, the answer is always `"center"`.
  - `paneOrder` sorts panes by the top, then the left, of their rectangle in the unit square, computed from the split sizes.

- [ ] **Step 1: Write the failing tests** in `panes.test.ts`:
  - **Splitting and opening:**
    - `singlePane(["a","b"], "b")` → one pane `p1`, layout `{kind:"pane",pane:"p1"}`, focused `p1`.
    - `moveTab(ps, "b", "p1", "right")` → panes `p1:[a]` and `p2:[b]`, a row split `[p1,p2]` with sizes `[50,50]`, and focus on `p2`.
    - `"left"` gives `[p2,p1]`; `"bottom"` gives a column `[p1,p2]`.
    - The 5th pane is refused: with 4 panes, `moveTab(…, edge)` acts like a centre drop (the tab moves into the target pane).
    - `openIn` on a document held by another pane focuses that pane and doesn't add a copy (`allTabs` has no duplicates).
  - **Moving and closing:**
    - Moving a pane's last tab to another pane removes the pane and collapses the tree.
    - Dropping a pane's only tab on its own edge does nothing; the state comes back unchanged (`toBe`).
    - `closeTabs` on the focused pane's active tab picks the right-hand neighbour; closing every tab of the last pane leaves one empty pane.
    - `closePane(ps, "p2", u => u === "pinned")` moves `"pinned"` into the sibling and returns the other tabs in `closed`.
    - `joinAll` gives one pane with every tab in pane order; the active tab is the focused pane's active tab.
  - **Order and identity:**
    - `paneOrder` for a row `[column[A,B], column[C,D]]` → `[A, C, B, D]` (top-left, top-right, bottom-left, bottom-right).
    - Identity: after `moveTab` between `p1` and `p2` in a 3-pane state, `p3` is the same object (`toBe`).
    - `retarget` renames a document's address in its pane, and in `active`.
  - **Repair:** `normalizePanes` repairs:
    - an unknown pane in the layout;
    - a pane missing from the layout (its tabs go to the first pane);
    - empty panes;
    - a tab listed in two panes (kept in the first);
    - invalid input → `singlePane(fallbackTabs, fallbackTabs[0] ?? null)`.
  - **Drop zones:**
    - `dropZoneAt(5,50,100,100,true) === "left"`, `(50,95,…) === "bottom"`, `(50,50,…) === "center"`.
    - `dropZoneAt(5,50,100,100,false) === "center"`.

- [ ] **Step 2: Run them.** Run: `bun test client/src/lib/panes.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement `panes.ts`.** Each function returns the input object when nothing changes, and keeps the objects of untouched panes.

- [ ] **Step 4: Run the tests, then the gates.** Expected: all pass, and tsc exits 0.

---

### Task 2: Workspace owns the panes; the URL mirrors the focused pane

**Files:**
- Modify: `client/src/lib/workspace.tsx`
- Modify: `client/src/components/layout/documents-panel.tsx:29-38`
- Modify: `client/src/components/layout/sidebar.tsx:27-36`
- Modify: `client/src/components/layout/tab-bar.tsx`: only the `deleteDocument` function, which sets the location to "/"
- Test: `client/src/lib/workspace.test.ts`

**Interfaces:**
- Consumes: Task 1 (all exports).
- Produces:
  - **State:**
    - `WorkspaceState.paneState: PaneState`.
    - `openTabs` is still present, and is always `allTabs(paneState)`. One helper sets both.
    - `useWorkspace().activeUri` is the **focused pane's active tab**, not the URL.
  - **New actions in `useWorkspaceActions()`:**
    - `focusPane(id: PaneId): void`
    - `focusPaneAt(index: number): void`, numbered in `paneOrder`
    - `moveTab(uri: string, target: PaneId, edge?: Edge): void`
    - `split(direction: "right" | "down"): void`, which moves the active tab into a new pane on that side
    - `moveTabToNextPane(): void`
    - `closePane(id: PaneId): void`
    - `joinPanes(): void`
    - `setSplitSizes(path: number[], sizes: [number, number]): void`
  - **Changed actions:** `open` and `close` now go through `openIn` and `closeTabs`, and navigate with push or replace as Global Constraints say. `close` replaces the URL with the new focused document, or "/".
  - **Exports for tests:** `workspaceReducer` and `parseStoredWorkspace(json: string | null): WorkspaceState`.

- [ ] **Step 1: Write the failing tests** in `workspace.test.ts`, against `workspaceReducer` and `parseStoredWorkspace`:
  - A saved workspace from before this change, `{"openTabs":["db:1","db:2"]}`, loads as one pane holding both.
  - `open` of a document already in pane `p2` focuses `p2`.
  - **Navigating to a document in no pane opens it in the focused pane** (Review Focus 4).
  - `pruneDb` removes deleted documents from their panes and collapses a pane left empty (Review Focus 5).
  - `close` keeps `openTabs` equal to `allTabs(paneState)`.
  - `retarget` follows the move inside its pane.

- [ ] **Step 2: Run them.** Run: `bun test client/src/lib/workspace.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **Reducer cases:** `open`, `close`, `retarget`, `togglePin` (adds to the focused pane), `pruneDb`, and the new pane cases, all through Task 1's functions.
  - **Loading and persistence:** `loadState` uses `parseStoredWorkspace`, which calls `normalizePanes`. The pane state is persisted with the workspace.
  - **Replace the URL-sync effect.** When the URL's document (`useActiveUri()`) differs from the focused active tab:
    - a document in the URL → dispatch `open` without navigating;
    - "/" with a focused active tab → navigate to it with `{ replace: true }`.
  - **Actions:** the actions that change focus navigate as Global Constraints say. `keepTabStates` receives `openTabs`.
  - **Deleting a document:** in `documents-panel`, `sidebar` and the tab bar's `deleteDocument`, drop the `setLocation("/")` before `close([uri])`. `close` now handles where to go. `sidebar.tsx` also calls `close([dbUri(id)])`.

- [ ] **Step 4: Run the tests and the gates.** Expected: all pass, tsc exits 0. With one pane the app behaves as before, apart from start-up reopening the last document.

---

### Task 3: Saving: Ctrl+S saves the focused pane, Save All skips conflicts

**Files:**
- Modify: `client/src/lib/pending-saves.ts`
- Modify: `client/src/hooks/use-autosave.tsx` (expose whether a conflict has paused it)
- Modify: `client/src/components/layout/app-toolbar.tsx` (Save button text and title; the `file.saveAll` command)
- Test: `client/src/lib/pending-saves.test.ts`

**Interfaces:**
- Produces:
  - `PendingSaveSource` gains `isPaused(): boolean`: true while a conflict pauses autosave.
  - `flushAllPendingSaves(options?: { skipPaused?: boolean }): Promise<boolean>`.
  - `setFocusedSave(save: (() => Promise<boolean>) | null): void`.
  - `saveFocused(): Promise<boolean>`: runs the focused save, or resolves `true` when there is none.
  - The Ctrl/Cmd+S listener calls `saveFocused()` only, and still always calls `preventDefault()`.

- [ ] **Step 1: Write the failing tests**, with fake sources registered through `registerPendingSave`:
  - `flushAllPendingSaves({ skipPaused: true })` flushes a dirty source and doesn't call `flush` on a dirty source whose `isPaused()` is true.
  - Without options, it flushes both. Unload uses this.
  - After `setFocusedSave(fn)`, calling the exported `saveFocused()` calls `fn` once. After `setFocusedSave(null)`, it does nothing.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.**
  - The keydown handler calls `saveFocused()`.
  - The toolbar button reads "Save All", with the title "Save all open documents"; it and `file.saveAll` call `flushAllPendingSaves({ skipPaused: true })`.
  - `useAutosave` passes `isPaused: () => conflict.current`.

- [ ] **Step 4: Run the tests and the gates.** Expected: all pass.

---

### Task 4: Editors know their pane

**Files:**
- Create: `client/src/components/layout/pane-context.ts`
- Modify: `client/src/lib/active-editor.ts` (one reveal handler per document)
- Modify: `client/src/components/editor/editor.tsx`
- Test: `client/src/lib/active-editor.test.ts`

**Interfaces:**
- Consumes: Task 3 `setFocusedSave`.
- Produces:
  - `PaneContext`, and `usePane(): { paneId: PaneId; focused: boolean }`. The default `{ paneId: "p1", focused: true }` keeps code outside panes (mobile) working as today.
  - `registerRevealHandler(uri, fn)` now keeps a handler per document. `requestReveal(uri, target)` reaches that document's mounted editor in any pane, or queues the request as today.

- [ ] **Step 1: Write the failing tests:**
  - Two handlers for `"db:1"` and `"db:2"`; `requestReveal("db:2", …)` calls only the second one.
  - Unregistering `"db:1"` leaves `"db:2"` working.
  - A request for an unmounted document runs when its handler registers.

- [ ] **Step 2: Run them.** Expected: FAIL. With the single-handler implementation, the first handler is lost.

- [ ] **Step 3: Implement the editor side.** In `editor.tsx`, read `const { focused } = usePane()` and gate these on it:
  - `publishActiveEditor` runs only while focused, and the editor clears its own publication when it loses focus.
  - The window keydown handler (Ctrl+F / Ctrl+H / F3) returns early unless focused. Read it through a ref.
  - `useRegisterCommands(focused ? commands : [], [source.uri, focused])`.
  - On losing focus, close the find bar and call `clearPreviewPaint()`.
  - While focused, `setFocusedSave(() => flush())`, and clear it on blur or unmount.

- [ ] **Step 4: Run the tests and the gates.** Expected: all pass, and one-pane behaviour is unchanged.

---

### Task 5: Pane layout, focus and per-pane tab strips

**Files:**
- Create: `client/src/components/layout/pane-layout.tsx` (`PaneLayout`, `PaneView`)
- Modify: `client/src/pages/home.tsx` (desktop renders `<PaneLayout />`; mobile renders the focused pane's active document as today)
- Modify: `client/src/components/layout/tab-bar.tsx` (`TabBar({ paneId }: { paneId: PaneId })`)

**Interfaces:**
- Consumes: Task 2 actions, Task 4 `PaneContext`.
- **Rendering rules:**
  - **Splits:**
    - Each split is a `ResizablePanelGroup` (`row` → `"horizontal"`, `column` → `"vertical"`) with `minSize` 15.
    - Each split's handle matches the existing editor/preview splitter, and double-clicking resets it to 50/50.
    - Sizes are saved through `setSplitSizes` **when the drag ends**: on the handle's `onDragging(false)`, read the group's `getLayout()` (Review Focus 3).
  - **`PaneView`:**
    - It is `React.memo`, keyed by pane id, with props `{ pane: Pane; focused: boolean }` (Review Focus 2).
    - It renders `<TabBar paneId>` and the `ActiveEditor` for `pane.active`, inside a `PaneContext.Provider`.
    - Pointer-down or focus inside it calls `focusPane`.
    - With more than one pane, the focused pane shows a 1 px `#007fd4` outline.
  - **`TabBar`:**
    - It lists `pane.tabs` (pinned first), and marks `pane.active` as active.
    - The context menu's bulk closes and the hidden-tabs chip use this pane's tabs.
    - The `tabs.*` and `go.revealActive` commands register only when the pane is focused.

- [ ] **Step 1: Implement**, following the rules above.

- [ ] **Step 2: Run the gates.** Expected: tsc exits 0, and all tests pass.

- [ ] **Step 3: Check in the app** (dev server `dev`):
  - Opening documents with one pane looks exactly as before.
  - Use the browser console to split, or use Task 6's commands once they exist.
  - The Outline follows the focused pane.
  - Ctrl+F opens find only in the focused pane.

---

### Task 6: Docking by drag, pane commands and shortcuts

**Files:**
- Modify: `client/src/components/layout/tab-bar.tsx` (drag source; drop onto a strip)
- Modify: `client/src/components/layout/pane-layout.tsx` (drop-zone overlay; commands; shortcuts)
- Modify: `docs/editor-gap-analysis.md` (progress note)

**Interfaces:**
- Consumes: Task 1 `dropZoneAt`, `MAX_PANES`; Task 2 actions.
- **Drag and drop:**
  - Tabs are `draggable`, with the data type `"application/x-mdc-tab"` and the tab's URI as the value.
  - While such a drag is over a pane, an overlay shows the zone `dropZoneAt` returns, with `canSplit = panes.length < MAX_PANES`.
  - A drop calls `moveTab(uri, pane.id, zone === "center" ? undefined : zone)`.
  - Dropping on a tab strip calls `moveTab(uri, pane.id)`.
- **Commands (category "View"):** registered once in `PaneLayout`. Each `when` follows the pane count.

  | Id | Title |
  |---|---|
  | `view.splitRight` | Split Right |
  | `view.splitDown` | Split Down |
  | `view.moveTabNext` | Move Tab to Next Pane |
  | `view.focusPane1` … `view.focusPane4` | Focus Pane 1 … Focus Pane 4 |
  | `view.closePane` | Close Pane |
  | `view.joinPanes` | Join All Panes |

- **Shortcuts:** `Mod+1`…`Mod+4` and `Mod+\`, in the same window listener, which ignores `defaultPrevented` events.

- [ ] **Step 1: Implement**, following the rules above.

- [ ] **Step 2: Run the gates.** Expected: all pass.

- [ ] **Step 3: Check the spec's list in the app:**
  - Spec left and code right, editing both.
  - A 2×2 grid, then closing panes back to one.
  - Ctrl+F and Ctrl+Z act only in the focused pane.
  - The Outline follows focus.
  - A search result opens in the pane that already holds the file.
  - The layout survives a reload.
  - A conflicted unsaved edit survives being moved to another pane (Review Focus 1).
  - Ctrl+S in one pane doesn't save, or prompt for, another.
  - Close Pane moves pinned tabs to the sibling.
  - Back doesn't bounce between panes after clicking between them.
  - Reload reopens every pane's last document.
  - Mobile width shows one document.

- [ ] **Step 4: Add a progress note** to `docs/editor-gap-analysis.md`: docking panes are done; reordering within a strip is still open (T1.2).
