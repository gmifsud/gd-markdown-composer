# Docking panes: design

*2026-12-04. This is item 2 of the features that follow the command palette. Item 1 (tab state) and item 3 (language tools) are done. Calls marked **(call)** were made by Claude and not discussed with the user; they can be overridden.*

## Intent

Show up to four documents at once by docking tabs to the left, right, top or bottom of the editor area.

**Why:** the user reads one document while working in another. Typical pairs are a spec next to its implementation, or two notes being compared. Their eyes move between the two, so both have to stay fully usable at the same time. Today only one document is visible, and switching tabs back and forth is the friction.

## Decided with the user

- **Approach A, "split anywhere".** Dropping a tab on the left, right, top or bottom edge of a pane splits *that* pane in that direction. Any arrangement is allowed, for example two columns, two rows, a 2×2 grid, or one tall pane beside two stacked ones.
- **At most 4 panes.**
- **A document is open in at most one pane.** Opening a document that is already shown in another pane focuses that pane instead of opening a second copy. Only tabs can be dragged between panes; dragging a tab moves it.
- **Proposed by Claude and not contradicted:**
  - Each pane has its own tab strip, and a tab lives in exactly one pane.
  - Documents opened from the explorer, Quick Open or search go to the focused pane.
  - Closing a pane's last tab closes the pane.
  - The layout is saved across restarts.
  - Mobile stays single-pane.
  - Scrolling is not synced between panes.

## Goals

1. **Panes.** There are 1 to 4 panes. Each pane has:
   - its own tab strip;
   - its own active tab;
   - for each tab, the same per-tab memory that exists today (`lib/tab-state.ts`): layout (edit/split/preview), cursor, selection, scroll, undo and unsaved edits.
2. **Docking by drag.**
   - Dragging a tab over a pane shows five drop zones: left, right, top, bottom (the outer 25% of the pane) and centre. Dropping on an edge splits that pane in that direction and moves the tab into the new pane. Dropping in the centre, or on another pane's tab strip, moves the tab into that pane.
   - With 4 panes, only the centre and tab-strip drops are offered.
   - Dragging the last tab out of a pane closes that pane.
3. **The focused pane.**
   - One pane is focused, shown by a visible accent (for example its active tab's top bar, or a thin outline).
   - Clicking or focusing anything inside a pane focuses it.
   - Everything that today acts on "the" document acts on the focused pane:
     - the Outline panel;
     - Ctrl+F / Ctrl+H / F3 find;
     - palette commands such as Go to Line and Go to Heading;
     - Format and Sort Keys;
     - Save and Ctrl+S (see Saving);
     - Reveal Active File;
     - the address bar, which shows the focused pane's active tab.
4. **Opening documents.**
   - Explorer clicks, Quick Open, search results, recents, new documents, desktop "Open with", back/forward and deep links all open into the focused pane.
   - If the document is already open in another pane, that pane is focused and shows it instead.
   - A jump to a line or heading (Outline, search, Go to Line) scrolls the pane that holds the document.
5. **Resizing.**
   - The splitters between panes can be dragged, and double-clicking one resets it to 50/50.
   - Panes have a minimum size, so none disappears.
   - Each split's sizes are saved with the layout.
6. **Keyboard and palette (call).**
   - **Shortcuts:** Ctrl/Cmd+1…4 focus pane 1–4, numbered in reading order: left to right, then top to bottom. Ctrl/Cmd+\\ splits right.
   - **New palette commands (category "View"):**
     - Split Right and Split Down: move the active tab into a new pane.
     - Move Tab to Next Pane.
     - Focus Pane 1–4.
     - Close Pane.
     - Join All Panes: move every tab back into one pane.
7. **Persistence.**
   - The layout tree, each pane's tabs and active tab, the split sizes and which pane is focused are saved with the workspace (`mdc.workspace.v1`).
   - A saved workspace from before this change becomes one pane holding its open tabs.
8. **Single-pane behaviour is unchanged.** With one pane, everything looks and works as it does today, with two deliberate exceptions:
   - Ctrl+S saves the open document; Save All does the rest (see Saving).
   - The app reopens on the last document (see Start-up).

## Non-goals (this round)

- The same document in two panes, or two views of one document.
- More than 4 panes.
- Synced scrolling, side-by-side diff, or linked selection between panes.
- Floating or undocked panes, and separate desktop windows.
- Dragging a whole pane, or swapping panes (move tabs instead).
- Reordering tabs within a strip (still open as roadmap T1.2).
- Dropping explorer files or files from the operating system onto panes. Only tabs are dragged in this round.
- Panes on mobile (under 768 px): the app shows the focused pane's active document as it does today.

## Anti-goals

- **No lost edits.** Moving a tab between panes, closing a pane or rejoining panes must never lose unsaved edits. Edits that are paused by a conflict must survive a move, as they now survive a tab switch.
- **No shortcut acts on a pane you aren't looking at.** For example, Ctrl+F must never open find in the unfocused pane, and Ctrl+Z must never undo in it.
- **No slower typing.** Typing in one pane must not re-render the other panes' editors or previews.
- **No regressions with one pane.** Every check that passes today with one pane must still pass, apart from the two deliberate changes in Goal 8.

## Constraints

- **Stack:** React 18, CodeMirror 6, `react-resizable-panels` (already installed and used for the edit/preview split), wouter (URL routing) and the workspace reducer in `client/src/lib/workspace.tsx`. No new dependencies are needed.
- **Today's code assumes exactly one editor.** Each of these must become per-pane, or follow the focused pane:

  | Where | Today | With panes |
  |---|---|---|
  | `pages/home.tsx` | Mounts one `ActiveEditor` keyed by the URL's tab. | Mounts one editor per pane, each keyed by that pane's active tab. |
  | `lib/workspace.tsx` | `openTabs`; the active tab is read from the URL. | Panes own their tabs (see Data model). The URL mirrors the focused pane. |
  | `lib/active-editor.ts` | A single published editor, and a single reveal handler. | The published editor is the focused pane's. Reveal handlers are kept per document, so a jump reaches the pane holding it. |
  | `editor/editor.tsx` | Window-level Ctrl+F / Ctrl+H / F3 listener. | Acts only when its pane is focused. |
  | `lib/commands.ts` (editor commands) | Each editor registers the same ids; the last one wins. | Only the focused pane's editor has its commands registered. |
  | `editor/find.tsx` | Preview find highlights are painted page-wide. | Only the focused pane's find bar paints, and changing focus clears the paint. |
  | `lib/tab-state.ts` | Focus is requested for "the" tab being switched to. | The request also names the pane, and the pane takes focus. |
  | `layout/tab-bar.tsx` | One strip. | One strip per pane. Pins, folder colours, hidden groups and context menus work per strip. |

- **Saving stays per editor.** `useAutosave` and `pending-saves.ts` already cope with several mounted editors. What changes is only what Ctrl+S covers (see Saving).
- **Line endings, autosave and conflict handling are unchanged.**

## Approaches considered

| | Approach | Trade-off | Outcome |
|---|---|---|---|
| A | **Split anywhere:** a layout tree of splits, built from nested resizable panel groups, with drop zones on each pane's edges. | Any arrangement up to 4 panes; it reuses the installed panel library and today's tab bar. It needs layout-tree code, which is small and pure. | **Picked.** It matches "dock left/right/top/bottom" literally and can grow later. |
| B | **Fixed layouts:** 1, 2 side by side, 2 stacked, 3, or 2×2. | Simpler model, but no arrangements outside the presets, and a drop lands in a slot rather than where it was dropped. | Rejected. |
| C | **A docking library** (for example dockview). | Full docking at once, but a large dependency with its own tabs. Pins, folder colours and hidden groups would need rebuilding inside it, and capping it at 4 panes fights the library. | Rejected. |

## Design

### Data model (in the workspace)

```ts
type PaneId = string;
interface Pane { id: PaneId; tabs: string[]; active: string | null }
type Layout =
  | { kind: "pane"; pane: PaneId }
  | { kind: "split"; direction: "row" | "column"; children: [Layout, Layout]; sizes: [number, number] };
// In WorkspaceState: panes: Pane[]; layout: Layout; focusedPane: PaneId
```

- **Splits are binary.** Splitting a pane replaces its leaf with a split whose children are the old pane and the new one, in the order the drop edge implies. Closing a pane replaces its parent split with the sibling. With at most 4 panes, the tree is never more than 3 levels deep.
- **`openTabs` becomes derived (call):** it is the union of every pane's tabs, in pane order. It stays available so recents, pruning of deleted documents, Quick Open and the tab context menus keep working unchanged.
- **Pins stay one global list (call).** A pinned tab shows first in whichever pane holds it.
- **Per-tab memory needs no change.** Layout, cursor, undo and unsaved edits are already kept by document address (`tabModes`, `tab-state.ts`). A tab that moves between panes keeps all of it, because its address doesn't change.
- **All of this is pure functions with unit tests (call):**
  - split, close, move tab, and focus next/previous;
  - finding the pane that holds a document;
  - the 4-pane cap;
  - migrating an old saved workspace;
  - normalising a damaged saved layout (unknown panes, empty panes, a tab listed in two panes: keep the first).

### Focus and the URL

- **The saved workspace is the source of truth.** Each pane's `active` tab and `focusedPane` are kept in the workspace. The URL mirrors the focused pane's active tab.
- **Navigating to a document** goes to the pane that already holds it, and focuses that pane. If no pane holds it, it opens in the focused pane. This covers a link, back/forward, a deep link and `open(uri)`.
- **Browser history (call):**
  - Opening a document adds a history entry, as today.
  - Focusing another pane only *replaces* the current entry. A click into another pane is not a navigation, so Back doesn't bounce between panes.
  - Split, move-tab and join also replace the entry.
  - Back and forward therefore move between documents you opened, and focus whichever pane holds each one. They never recreate closed panes.
- **Start-up and "/" (call):**
  - When the app starts at "/" (the desktop app always does), every pane shows its saved active tab, including the focused one, and the URL is updated to match.
  - With one pane, this changes today's start-up: the app reopens on the last document instead of the empty state. This is deliberate. A blank focused pane next to restored ones would look broken.
  - Code that navigates to "/" after deleting the active document (`tab-bar.tsx`, `documents-panel.tsx`, `sidebar.tsx`) means "this pane shows its next tab, or the empty state". It goes through the workspace close action instead of navigating to "/" directly.

### Saving (call)

- **Ctrl+S, and Save in the palette,** save only the focused pane's document. This follows the anti-goal that no shortcut acts on a pane you aren't looking at. It also means a conflict's "Overwrite?" prompt can only appear for the document you're looking at.
- **Save All** stays in the palette and on the toolbar's Save button, which becomes "Save All" (its title currently says "Save all (Ctrl+S)"). It saves every pane but skips documents paused by a conflict; their "Overwrite?" decision stays with the pane that shows them.
- **Hiding the page, unloading it and closing the desktop window** still flush every editor, as today.

### Closing

- **Closing a pane:**
  - It is the same as closing all its tabs: each editor flushes its edits on unmount, as it does on a tab close today.
  - The neighbouring pane takes the space, and focus moves to the sibling.
- **Pinned and hidden tabs (call).** Close Pane moves the pane's pinned tabs, and tabs hidden by explorer groups, into the sibling pane instead of closing them. Pins are never lost, and nothing you can't see is closed.
- **Close All, Close Others, Close Tabs to the Right and Close Tabs in "folder" (call):** from the context menu or the palette, these act on the focused pane only, with today's rules (pinned and hidden tabs are spared).
- **Empty panes:**
  - A pane that loses its last tab closes.
  - A pane left holding only pinned or hidden tabs stays open.
  - The last remaining pane never closes; it shows the empty state.

### Rendering

- `home.tsx` renders the layout tree:
  - each split is a resizable panel group;
  - each leaf is a pane made of its tab strip and the editor for its active tab.
- Only each pane's active document is mounted, as today. Hidden tabs keep their state through `tab-state.ts`.

## Testing

- **Unit tests (`bun test`)** for every pure layout function above, including:
  - the cap at 4;
  - closing the middle pane of three;
  - moving a pane's last tab;
  - migrating an old workspace;
  - repairing a damaged saved layout.
- **In the app:**
  - spec on the left and code on the right, editing both;
  - a 2×2 grid, then closing panes back to one;
  - Ctrl+F and Ctrl+Z each act only in the focused pane;
  - the Outline follows focus;
  - a search result opens in the pane that already holds the file;
  - the layout survives a restart;
  - an unsaved conflicted edit survives being moved to another pane;
  - Ctrl+S in one pane doesn't save, or prompt for, another;
  - closing a pane moves its pinned tabs to the sibling;
  - Back doesn't bounce between panes after clicking between them;
  - the app reopens with every pane's last document showing;
  - one-pane behaviour is unchanged, apart from reopening on the last document;
  - mobile shows one document.

## Left to the builder

- How the drop zones and the focus accent look.
- Exact splitter styling, as long as it matches the existing editor/preview splitter.
- The minimum pane size.
- How pane numbers appear, if they appear at all.
- Wording of the new commands, within the category "View".
