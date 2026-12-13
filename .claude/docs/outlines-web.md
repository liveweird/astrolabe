# Project outlines in the web app

The web side of the project outline (`outlines.md`): the page and its treegrid, the editor and its keys, the autosave loop, the apply dialog and the versions. Read the Rules and the section of what you touch; the rules of the outline, the stored document, the routes, the verdict, the apply and the versions stay in `outlines.md`, page mechanics in `web-internals.md`.

## Rules

- **The server's verdict is the only verdict.** The preview, the blockers and the apply come from the server; the editor's roll-ups and missing list are local arithmetic for an unsaved draft (the approved autosave exceptions, `outlines.md` "Autosave exceptions"), pinned to the server's kernel by the same hand-counted vectors.
- **Every command is a pure edit** of the flat document (`utils/outlineEdit.ts`); keys, toolbar, row menu and (later) drag call the same functions and the same `commit`.
- **Only the owner chain edits** (`can.edit`) and applies (`can.apply`); a reader keeps the read-only page and the versions.
- **The draft saves itself; the apply flushes first** and refuses while it is not clean. Tests wait on `data-save-state`, never on time.
- **Every identifier is `outline…` or `ProjectOutline…`** (the heading-outline fetch table lists the routes), every string is in `locales/{en,pl}/outline.json`, files stay under 400 lines.

## Web

The page is `/projects/:id/outline` (`pages/ProjectOutline.tsx`, lazy, beside `projects/:id`; the Projects nav leaf owns it; `utils/outlineLinks.ts` `outlinePath`), reached by the "Outline" link in `ProjectPageHeader`. The editor and the save loop are the next two sections; the apply dialog and the versions are its subsections.

**The read-only page** (everyone, whatever `can`): `GET /projects/{id}/outline` under `["plan","outline",id]` (`api/outline.ts`, `outlineKey`); a load failure keeps the h2 and the way back (`RecordLoadState`, kind `outline`: a 404 says the project is gone). The h2 "Outline" has the facts line (the newest apply and "Edited since the last apply" when `revision != appliedRevision`) and four h3 sections (the fourth, Versions, is "The versions"):
- **Breakdown:** the tree, `components/OutlineTree.tsx` + `OutlineTreeRow.tsx`.
  - A `Table role="treegrid"` with every descendant role set (`rowgroup`, `row`, `columnheader`, `gridcell`) and `aria-readonly`; a row carries `aria-level`, `aria-posinset`, `aria-setsize` and, on a parent, `aria-expanded`; a parent's estimate is its dimmed sum.
  - One Tab stop through `useRovingGrid` unchanged (`r` = the place among the VISIBLE rows, `c` = `OUTLINE_COLUMNS`); the tree wraps its `onKeyDown`: on the name cell Right opens a closed parent, Left closes an open one or steps to the parent, everything else is the hook's. The disclosure button is `tabIndex={-1}` (a pointer's, the arrows are the keyboard's).
  - Folds are `hooks/useOutlineFolds.ts`: per visit, not remembered; Expand all / Collapse all; `reveal(key)` opens the ancestors of a node.
- **Milestones:** `OutlineMilestones.tsx`: per entry its team, "M 10 · S 4 · C 2" (`OutlineFigures.tsx`, the server's `byPriority`; `abbr`s that name themselves), the outline's total with the plan's figure beneath where they differ (or "Nothing is assigned: the estimate stays" for a `NOTHING_ASSIGNED` keep), the fixed Won't do row, the orange Not assigned note (the preview's `totals`) and, as an h4, the milestones the list does not name.
- **What's missing:** `OutlineMissing.tsx`: the preview's blockers (the server's verdict, never recomputed; `utils/outlineBlockers.ts` words them, the apply dialog uses the same sentences), one sentence per kind naming the leaf or entry, a "Show" button that focuses that row: the page opens the folds over a node (`reveal`) and hands the tree and the list ONE `OutlineFocusRequest` (`kind`, `key`, a counter so the same row can be asked twice).

**Arithmetic.** `utils/outlineTotals.ts` (hundredths, `outlineRollUps`, `outlinePriorityFigures`) is the web twin of `OutlineKernels.rollUps` / `priorityFigures`; `outlineTotals.test.ts` carries the same hand-counted vectors as `OutlineKernelsTest`, so a change on either side fails one of them. The editor reuses it for the local roll-ups (`utils/outlineLocal.ts`, the autosave exceptions). `utils/outlineTree.ts` derives rows (parent, leaf, sibling place) and the visible set from the flat document.

### The apply dialog

"Apply to the plan…" (`OutlineApply.tsx`, in the header, only for `can.apply`, always enabled) opens `OutlineApplyModal.tsx`: Mantine's modal (`role="dialog"`, `aria-modal`, title, focus trap, Escape, the focus back to the opener; it moves to the lead sentence when a state settles). `hooks/useOutlineApply.ts` runs it:
- `flush()` first; a draft that is not clean is not previewed ("could not be saved", "Try again"). Then a fresh read of the outline whose `preview` is shown (`OutlineApplyPreview.tsx`): creates, updates from to, kept, the milestones left as they are, Won't do and the fixed sentences (dates never change, nothing is deleted, Jira links stay). Blockers replace Confirm.
- **Layout.** The buttons are ONE sticky footer (`dialogFooter`), so a long preview scrolls under them and Apply is never below the fold; a figure never breaks (`noBreak`: "6 man-days"); below 36em a preview row stacks (`previewRow`: the name takes the first line, its figures sit under it).
- Confirm posts the `{expectedRevision, previewHash}` shown. Each of the three 409s (`outlineApplyConflict`) reloads the preview in place under a notice, nothing written. On success it names version N with a link, takes the relinked draft (`reload`) and refreshes `["jira"]`, `["plan"]`, `["roadmap"]`.

### The versions

`OutlineVersions.tsx` (a paged table, newest first, everyone) links each to `pages/OutlineVersion.tsx` (`projects/:id/outline/versions/:versionId`, lazy; another project's version is not found): what the apply did per milestone (`OutlineVersionMilestones.tsx`: see below), the frozen tree in the same read-only `OutlineTree`, and "Changes since" (`OutlineVersionChanges.tsx`: the differing items by kind, the entries then and now, "Changed only" on by default).

A version's milestone names link to their milestone by id (one since deleted lands on the project page's quiet "no longer in this project" notice: `useMilestoneArrival`). Its teams stay TEXT: the version freezes names, not ids, and a name looked up now can be another team after a rename. The facts line's figures never break (`NoBreak`).

Tests: `outlineTotals.test.ts`, `outlineTree.test.ts`, `ProjectOutline.test.tsx` and `.apply.test.tsx`, `OutlineVersion.test.tsx`, `OutlineVersions.test.tsx` (`test/outline.ts` builds a document, `test/outlinePage.tsx` a page over a fake server, `test/outlineVersion.ts` a version), and the routes in `headingOutline.test.tsx`'s fetch table.

## The editor

Only the owner chain edits (`can.edit`); a reader keeps the read-only page: no toolbar, no menu column, no fields, `aria-readonly` on the grid. Every command is a PURE edit of the document (`utils/outlineEdit.ts`: nodes in, nodes out, `null` when it does not apply), run by `hooks/useOutlineEditor.ts` (tree) and `useOutlineEntries.ts` (list); the keys, the toolbar and the row menu call the same functions.

### The keys

`utils/outlineKeys.ts` maps them (`OUTLINE_KEY_HELP` is the popover, `OutlineKeyHelp.tsx`: capped at the room the viewport leaves it by the popover's `size` middleware and scrolling inside, a focusable stop).

| Keys | Effect |
|---|---|
| Arrows, Home, End, Ctrl+Home, Ctrl+End | the roving stop (`useRovingGrid`, unchanged); Tab leaves the grid |
| Left, Right on the name | close or open a parent; Left on a closed parent or a leaf goes to the parent |
| Enter, F2, or typing | edit the cell (typing starts the text, AltGr and Option letters included; a priority letter on the priority cell is a priority) |
| M, S, C or K, W, O, - on the priority cell | Must, Should, Could, none (K, W, O are the Polish initials; both sets work in both languages) |
| Ctrl+Enter, Ctrl+Shift+Enter | a new item below (after the subtree), a new sub-item (last child) |
| Alt+Shift+Right, Left | indent under the node above, outdent (to the end of the old parent's children) |
| Alt+Shift+Up, Down | move among the siblings with the subtree |
| Delete | delete (a confirmation when it has sub-items) |
| Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y | undo, redo (100 steps, Cmd works too) |
| While editing | Enter commits, Escape cancels, Tab and Shift+Tab commit and move to the next or previous editable cell; the grid hears nothing |

- **Editing a cell.** Name and estimate are text inputs, priority and milestone native selects (`OutlineCellEditors.tsx`); a lost focus commits, an estimate that is no number (`utils/outlineEstimate.ts`: a comma is a point and so is a point, two decimals, under 1,000,000; the editor opens on the estimate in the language's separator, Polish "7,5") stays open and `aria-invalid` on Enter and Tab, and is DROPPED when the focus leaves (the old value stays).
  Names are cleaned like the server's `sanitizeSingleLine` (`cleanOutlineName`: C0, DEL and C1 controls become spaces, a name of only invisible characters is empty, cut at 100 UTF-16 units without splitting a pair), so autosave never sends a name the server refuses.
- **A new item** is made as "New item" (a valid name, so autosave never sends an empty one) with its name in edit and selected; Enter then opens the next sibling (the rename and the addition are two history steps), an empty name deletes the row and ends the run, Escape takes the addition back (`undo`) and returns the focus.
- **The shape.** A leaf that gains its first sub-item hands it its estimate, priority and assignment; an indent that makes a leaf a parent clears them (announced, undoable); a parent has none, its estimate cell is the dimmed sum. The first child also takes the leaf's note; the parent keeps its name only.
- **Focus follows the node by key**: one `OutlineFocusRequest` (`kind`, `key`, `c`, `edit`, a counter) the tree obeys after the render, folds opened over the node first; a request with `edit` leaves the focus to the editor that opens.
  A menu item that opens an editor, deletes a row or removes an entry waits for the menu to finish closing (`hooks/useAfterMenuClose.ts`, `RowActionsMenu`'s `onClosed`), because Mantine's focus return to the kebab would blur the editor (committing it) or land on a removed row; the delete confirmation does the same through `ConfirmActionModal`'s `onClosed`.
  After an undo or redo that removes the focused row, a delete of the last row ("Add item", `data-outline-add`), a removed entry (its neighbour, else the new-milestone field, `data-outline-new-entry`) and "Add to the list" (the new entry's row) the focus goes to the nearest sensible control.
- **Announcements.** The page's ONE polite status region (`VisuallyHidden role="status"`) says what a command did (adds, moves with the place "item 2 of 3", indents with the level, deletes, undo, redo, a refusal) and the save state's changes.
- **The row menu** (`OutlineRowMenu.tsx`, the kebab is the row's last roving stop): add below or inside, rename, indent, outdent, move, "Assign all below to…" (a Right-arrow submenu: the entries, Won't do, Not assigned), delete. **The toolbar** acts on the row the focus last sat in; its buttons are disabled where the pure edit answers `null`.
- **Announcements** are the commands' words, "Saved." only for a save that came back (not for an undo to the saved document, not within a second of a command's own words), "Not saved, trying again" once per run of retries, and the two stops (`stale`, `failed`).
- **The list** (`OutlineEntryRow.tsx`, `OutlineAddEntry.tsx`, `OutlineUnlisted.tsx`): a name field per entry (a linked one's is a pending rename, typing the plan's own name clears it), a team select on NEW entries only, a menu (move up, down, remove: the leaves assigned to it become unassigned), Alt+Shift+Up/Down on the row, "Add milestone" (name, team) and "Add to the list" for each unlisted milestone (linked, its own name and team). At most 100 entries, each milestone once.
- **Seams.** Apply (the dialog) reads `useOutlineDraft`'s `flush` and `reload`; a drag drops through the same pure edit (`moveTo`) and `commit` ("Drag").

### Drag

A pointer drags a row with its subtree by the grip at the left of its name (`OutlineRowHandle.tsx`: a `tabIndex={-1}` button "Drag “X” with everything below it", `data-outline-handle`; none for a reader). The keys and the row menu stay the keyboard path (no dnd-kit keyboard sensor); list entries have no drag.
- `OutlineDndContext.tsx` (`@dnd-kit/core`, `PointerSensor` at 5 px, no sortable items): the gap is read from the OTHER visible rows' midpoints against the live pointer, the level from `delta.x` in indent steps (`utils/outlineDrag.ts` `projectDrop`): at most one deeper than the row above, at least the row below's level. A collapsed row above takes the drop after its subtree, or as its last child. The held run is no gap, so a drop never lands in itself; a pointer outside the scrolling region drops nothing.
- The drop is `moveTo(doc, key, parentKey, index)` (`outlineEdit.ts`) through `editor.drop`, the keys' `apply`: validation, undo and autosave unchanged. A leaf that gains its first child loses its estimate, priority and assignment (`lostFrom`, the indent's rule; said in the preview and at the drop). `outlineMoveTo.test.ts` sweeps every node, parent and index.
- Held rows draw at half strength (`data-held`); a fixed line `[data-outline-drop]` (`data-drop-level`, `-parent`, `-index`) marks the gap at the projected level. Words go through `editor.say` (pick-up, each new place, drop, outside, unchanged, cancel); dnd-kit's own live region (6.3.1 cannot omit it) stays empty.

## The save loop

`utils/outlineDraftStore.ts` (no React) holds the local document, the undo history and the save; `hooks/useOutlineDraft.ts` wraps it (`useSyncExternalStore`) over the page's query.
- **Debounce:** a save starts 1 s after the last change and at most 5 s after the first unsaved one. **Single flight, queued edits:** a change during a save is not refused; the newest document goes next, at the revision the save answered.
- **State** (`data-save-state` on the toolbar, what tests and e2e wait on, never time): `saved`, `pending`, `saving`, `retrying`, `stale`, `failed`. Going back to the saved document by undo ends the burst (the next edit waits a fresh debounce).
- **`409` = `stale`:** the loop stops, the local document stays, an orange note offers "Reload the outline" (`reload` refetches and takes the server's document, the history starts over). **`400`, `403`, `404` = `failed`:** said in words, not retried as it stands; a new edit or an undo leaves `failed` and tries again, and the notice offers "Reload the outline" too. **Anything else = `retrying`:** "Not saved: trying again", pauses of 2, 5, then 15 s.
- **Leaving:** unmount saves at once, and the store lives on in a module registry (`kept` in `useOutlineDraft.ts`) retrying with the same pauses until clean or refused; a page that opens the same project meanwhile takes that store over, unsaved edits and all. Still lost: an in-app navigation while the draft is `stale` or `failed` (the loop is stopped), and a tab closed before the request is out.
  A hidden tab saves at once, best effort (the browser may drop the request); `beforeunload` asks (`preventDefault` and `returnValue`) only while unsaved; `flush()` (the apply's) saves until clean and answers whether it is.
- **After a clean save** the query is invalidated (the server's verdict is read back); a newer revision read while clean (another tab saved) is adopted, never over unsaved edits (the next save says `stale`).
- **The view.** While edits are unsaved or saved but not read back, the page shows `utils/outlineLocal.ts`: the local list and tree with their sums, the missing list (local kinds recomputed; a deleted team and the name clashes stay the server's last verdict for the entries that remain) and the unlisted milestones. Otherwise it shows the server's document as it is.
  The local blockers are listed in the editor's own order (empty, leaves, entries), not the server's, and the server-only kinds are the last verdict until the refetch, so a name clash can show a moment late; the apply preview is never local.
- Keys are `crypto.randomUUID`, or `getRandomValues` where there is none (`utils/uuid.ts`).
