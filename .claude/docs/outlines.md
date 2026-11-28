# Project outlines

Owns: the project outline: its rules, the stored document and its format discipline, the draft's routes and validation, the kernels (sums, roll-ups, blockers, the preview hash), the draft's concurrency and audit, the apply, the versions, the autosave exceptions and the web half. Not here: the table list and the lock matrix (`persistence.md`), the guards (`authorization.md`), the audit catalogue (`observability.md`), the plan lock (`planning-model.md`). Each section is filled by the slice that builds it; a section that still says so is not built yet.

## Rules

- **One outline per project; the project is the root.** A breakdown tree whose leaves carry an estimate, a priority (Must, Should, Could, or none: a label with per-milestone totals) and an assignment to a milestone of an ordered list, or to "won't do". An explicit apply turns the list into the project's milestones and freezes a version.
- **A milestone's estimate is exactly the sum of its leaves,** summed in integer hundredths of a man-day. A buffer is its own leaf. Won't-do leaves are left out of every roll-up and every milestone.
- **The apply never deletes and never touches dates.** It creates new milestones unscheduled, updates the name and estimate of linked ones, and lists the project's milestones the outline does not name; a linked milestone with no leaf keeps its estimate.
- **The owner chain (the project's own owner included) or ADMIN edits and applies; every login reads.**
- **The draft is not plan state:** no plan lock and no plan revision. Only the apply is a plan write.
- **Everything a user can have mid-edit is saved.** The save refuses only a malformed document (a client bug); an unassigned leaf, a missing estimate or a clashing name is a blocker of the apply, shown in the verdict.
- **Every apply freezes a version; versions are never deleted.** A version is history: the format discipline below keeps every stored row readable.

## Storage

One migration (`V38__project_outlines.sql`; the DDL is the source, the checksum is pinned).

- **`project_outlines`:** one row per project, created by its first save and never deleted (it stays inert under a deleted project). `revision` is the outline's own counter (the compare-and-set of the PUT), `applied_revision` and `applied_version_id` (both or neither) the last apply, `node_count` and `entry_count` repeat the sizes, `updated_at` and `updated_by_user_id` decide the audit burst.
- **`outline_versions`:** the frozen history, one row per apply (`number` unique per project). It holds the document as applied, the counts, `total_md` and `wont_do_md`, and the plan revision the apply left behind.
  It carries no foreign key to a live milestone or team (only the project and the login); the draft's `(project_id, applied_version_id)` is a composite foreign key onto `(project_id, id)` of its versions, so a draft can never name another project's version. `forbid_outline_version_change()` refuses UPDATE, DELETE and TRUNCATE (V20's triggers, their own function); `OutlineMigrationTest` pins them.
- **The document** is `StoredOutline` (`planning/OutlineStored.kt`): `entries` (the list) and `nodes` as a FLAT list in document order with a `level` each, written through `canonicalJson` without nulls or defaults. The only shape rule is "the first level is 1, each is at most the previous plus 1", so a cycle or an orphan cannot be written; indent, outdent and move-with-subtree are splices of a contiguous run; decoding has no recursion; the tree is only read and written whole.
- **Estimates are stored as `estimateCenti`** (a `Long`), and a node's `wontDo` only when true.
- **Format discipline.** `STORED_OUTLINE_FORMAT` (1) names a decoder (`decodeStoredOutline`) that must keep reading every row ever written under it; the format only GROWS (a rollback to a build older than the one that wrote a row is unsupported for the outlines saved since, and the decoder says so); a shape change adds a NEW format with its own decoder, never edits an old one. `StoredOutlineFormatTest` fingerprints the serial shape and decodes one golden document per format (`server/src/test/resources/outline/format-N.json`).

## The draft

`planning/Outline*.kt`: `Outline.kt` (the wire types and the caps), `OutlineValidation.kt`, `OutlineKernels.kt`, `OutlineRows.kt` (the reads), `OutlineService.kt`, `OutlineRoutes.kt`. Tag `plan`; guards in `authorization.md`.

- **`GET /projects/{id}/outline`** answers the whole document and the verdict: `exists`, `revision`, `appliedRevision`, `can{edit, apply}`, the `entries` (each with its live milestone, its `byPriority` man-days (read-only, outside the preview hash), or `gone`), the `nodes`, the `unlisted` milestones (at most 500) and the `preview`.
  A project never saved answers `exists: false`, revision 0 and its active milestones (the first 100: the rest are `unlisted`, so the document is one a PUT accepts) as a linked list in the project view's order (scheduled by start, end, name, id, then the unscheduled by name, id), the entry keys derived from the milestone ids, no nodes.
- **`PUT /projects/{id}/outline`** replaces the whole document: `{expectedRevision, entries, nodes}` answers `{revision}`. No granular node routes: client-made keys make the PUT idempotent and the server validates the tree as a whole.
- The plan's milestones carry no per-project order, so the list's order shows on the outline page only.

## Validation

`validateOutlineSave` is pure: the route validates, the service adds the reference checks; a failure is `400`. Keys are lower-case UUID text, unique per list.
A name is 1 to 100 characters on one line, a note at most 500; at most 1,000 nodes and 100 entries; the first level is 1 and each at most the previous plus 1. Only a leaf (no deeper node follows) carries an estimate (`validateManDays`: below 1,000,000, two decimals), a priority and an assignment; an assignment is one entry key naming a list entry, or `wontDo`, never both. A linked entry names a milestone of this project and no team; a new entry has a name.
The service adds the references the database answers: a linked milestone must exist and be this project's, ACTIVE or not (a milestone deleted in the plan meanwhile marks its entry gone, it does not refuse the save), and a new entry's team must exist.

## The verdict

`OutlineKernels.plan` (pure; `OutlineKernelsTest` pins the hand-counted vectors) turns the saved draft and the project's active milestones into the `preview`: `creates`, `updates` (name and estimate from, to), `kept` (`UNCHANGED`, or `NOTHING_ASSIGNED` where no leaf is assigned and the estimate stays), the `totals` (by priority, won't do, unassigned) and the blockers:
- `OUTLINE_EMPTY`, `LEAF_UNASSIGNED`, `LEAF_WITHOUT_ESTIMATE`, `ENTRY_WITHOUT_TEAM`, `ENTRY_TEAM_GONE`, `ENTRY_MILESTONE_GONE`, `ENTRY_NAME_DUPLICATE`, `ENTRY_NAME_TAKEN` (a new or renamed entry's name held by another active milestone as it is now: two names cannot be swapped in one apply), `ENTRY_ESTIMATE_TOO_LARGE` (a sum of 1,000,000.00 or more).

- The list shows at most 200 blockers (`blockersTruncated`); `blockerCounts` are whole. `ready` means no blocker.
- `hash` is the `fingerprintOf` of everything an apply would do and every blocker (never capped), plus the id and name of each unlisted milestone: a drag changes nothing, a rename, a deletion or a new milestone does. The apply recomputes it under the lock and refuses a plan that no longer matches what the user confirmed.
- `OutlineKernels.rollUps` gives each node the sum of the leaves at or under it; it is the reference the web util is pinned against, vector for vector.

## Concurrency and audit

- **A draft save** is one short transaction with no plan lock: the project chain re-read (404), the owner guard again with the caller's person `FOR SHARE` (403), the references (400), the draft row `FOR NO KEY UPDATE`, then `expectedRevision` must EQUAL the stored revision (0 = never saved): any difference, above or below, is `409 stale-revision`. The first save is one `INSERT .. ON CONFLICT DO NOTHING`; the loser of two first saves gets the same 409. An owner removed between the inner guard and the commit lands one draft save, which is harmless: the apply is exact.
- **Audit: `outline.edited` once per editing burst** (`observability.md`), decided from the stored row: the first save, a save by another login than `updated_by_user_id`, or one more than ten minutes after `updated_at`. No in-memory state, so it holds across replicas.

## The apply

`planning/OutlineApply.kt` (the body), `OutlineApplyRoutes.kt` (the route and its audit); `OutlineService.apply` opens the write. `POST /projects/{id}/outline/apply` takes `{expectedRevision, previewHash}` (the revision the page read and the `preview.hash` the user confirmed) and answers `{revision, planRevision, version{id, number}, created[{entryKey, milestoneId}], updatedIds}`.

- **Order.** Before the lock: chain (404), `requireOwnerOrAdmin` (403), the body (400: a negative revision, a hash that is not 64 lower-case hex digits). Then ONE `withPlanWrite` (one bump, also when nothing changed; a refusal rolls back and bumps none): chain re-read (404), the guard again with the person `FOR SHARE` (403), the draft row `FOR NO KEY UPDATE` (`409 stale-revision`: the stored revision, 0 = no row, must equal `expectedRevision`), the project's active milestones read, the new entries' teams `FOR SHARE` ascending, `OutlineKernels.plan` recomputed.
  Lock order: plan lock, the caller's person, the outline row, the teams. A draft save takes no plan lock, so the two cannot wait on each other in a cycle.
- **Two more 409s,** nothing written: `urn:astrolabe:problem:stale-outline-preview` (the recomputed `hash` is not the confirmed one: a milestone was renamed, deleted or added, a team went) first, then `urn:astrolabe:problem:outline-not-ready` (any blocker; a project never saved has `OUTLINE_EMPTY`). What was confirmed is what is written, or nothing is.
- **Writes.** Creates through `insertMilestoneRow` (unscheduled, unpinned, no pool override, `schedule_revision` the new plan revision, the summed estimate, in no team order). Updates write only `name` (a pending rename) and `estimate_md` (only where a leaf is assigned) and `updated_at`: never a date, `schedule_revision`, pin, team, pool or description, and nothing is deleted. Then the version row (`number` the project's next; its totals summed from the hundredths) and the relinked draft.
  The name blockers fold with Kotlin's `lowercase()` while the unique index folds with `LOWER()`: on an exotic character they can disagree, and the `23505` that escapes is the central whole-request `409`, as in the Jira import's apply.
- **The relinked draft:** created entries get their milestone id, every pending rename and new-entry team is cleared (the list follows the plan again), `revision + 1` and `applied_revision` set to that same revision with `applied_version_id`: while the two are equal the draft is unedited since the apply. The user's `updated_by_user_id` and `updated_at` are stamped (so a save right after reads as the same burst).
- **Elsewhere in the plan.**
  - Jira: a binding is by milestone id and nothing is recreated, so every binding stays; a renamed bound milestone reads `RENAMED` on Deviations, a changed estimate raises or clears `ESTIMATE_DIFFERS`, a new milestone under a bound project shows in its `UNLINKED_IN_PLAN` line.
  - Proposals: a new milestone, a changed estimate or a rename that reorders a team flips that team's scope digest, so an open proposal is refused once with `stale-scope`; no `schedule_revision` moves, so no drag is staled.
  - Team order: no row is written and `team_order_state` is not stamped; new milestones follow the listed ones. Baselines show the new estimates as `estimateDelta`.
- **Audit** (after the commit): one `outline.applied`, then per milestone written the `milestone.created` / `milestone.updated` a hand edit emits, so the trail reads the same (`observability.md`).
- Pinned by `OutlineApplyTest`, `OutlineApplyGuardsTest` (the held-at-the-lock cases), `OutlineApplyEffectsTest`, `OutlineScaleTest` (1,000 items, 100 new milestones, loose bounds), `PlanStateTest`.

## Versions

`OutlineVersionService` (reads only) and `OutlineVersionRoutes.kt`; every read is any login's and `404` when the version's project, program or work stream is gone.

- **The stored version** (`OutlineVersionStored.kt`, the draft's `STORED_OUTLINE_FORMAT`; `StoredOutlineFormatTest` pins it, `version-format-N.json`): the draft AS APPLIED (a new entry still without its milestone, a rename still pending), per entry what the apply did (`CREATED`, `UPDATED`, `UNCHANGED`, `NOTHING_ASSIGNED`; the name and estimate before and after, the team as text, the leaves assigned and their man-days by priority in hundredths) and the milestones the list did not name (at most 500, `unlistedCount` whole). Blockers are never stored (an apply runs with none).
- **`GET /projects/{id}/outline/versions`:** the paged headers (sortable `id`, `number`, `createdAt`; default `id`), never the document. **`GET /outline-versions/{id}`:** the header, the frozen list and tree, `applied` and `unlisted`.
- **`GET /outline-versions/{id}/changes`:** that version against the project's CURRENT draft, by key (`OutlineChangeKernels`, pure). `nodes` lists only the items that differ, each with its kinds: `ADDED`, `REMOVED`, `RENAMED`, `ESTIMATE`, `PRIORITY`, `ASSIGNMENT`, `MOVED` (another parent, or another item before it among the siblings both sides have).
  `entries` lists every list entry on either side with the man-days by priority and in total then and now and its kinds (`ADDED`, `REMOVED`, `RENAMED`, `FIGURES`; empty = unchanged), so "changed only" is the page's filter. `unchanged` is true when nothing differs. A linked entry's draft name is its pending rename, else the live milestone's own.

## Autosave exceptions

The user approved three exceptions to house rules, so the editor can save by itself:
- **Edits made during a save are queued, not refused** (`web/CLAUDE.md` says a change during a write is refused out loud); nothing is lost silently either way.
- **The editor's roll-ups and its missing list are local arithmetic** (views are otherwise read, not recomputed); the preview and the apply stay the server's.
- **The draft save audits once per editing burst,** not once per save (an audit event on every mutation is the rule).

## Web

The page is `/projects/:id/outline` (`pages/ProjectOutline.tsx`, lazy, beside `projects/:id`; the Projects nav leaf owns it; `utils/outlineLinks.ts` `outlinePath`), reached by the "Outline" link in `ProjectPageHeader`. The key editor, the save loop, the apply dialog and the versions are filled by the slices that build them.

**The read-only page** (everyone, whatever `can`): `GET /projects/{id}/outline` under `["plan","outline",id]` (`api/outline.ts`, `outlineKey`); a load failure keeps the h2 and the way back (`EditPageLoadState`, a 404 says the project is gone). The h2 "Outline" has the facts line (the newest apply and "Edited since the last apply" when `revision != appliedRevision`) and three h3 sections:
- **Breakdown:** the tree, `components/OutlineTree.tsx` + `OutlineTreeRow.tsx`.
  - A `Table role="treegrid"` with every descendant role set (`rowgroup`, `row`, `columnheader`, `gridcell`) and `aria-readonly`; a row carries `aria-level`, `aria-posinset`, `aria-setsize` and, on a parent, `aria-expanded`; a parent's estimate is its dimmed sum.
  - One Tab stop through `useRovingGrid` unchanged (`r` = the place among the VISIBLE rows, `c` = `OUTLINE_COLUMNS`); the tree wraps its `onKeyDown`: on the name cell Right opens a closed parent, Left closes an open one or steps to the parent, everything else is the hook's. The disclosure button is `tabIndex={-1}` (a pointer's, the arrows are the keyboard's).
  - Folds are `hooks/useOutlineFolds.ts`: per visit, not remembered; Expand all / Collapse all; `reveal(key)` opens the ancestors of a node.
- **Milestones:** `OutlineMilestones.tsx`: per entry its team, "M 10 · S 4 · C 2" (the server's `byPriority`; `abbr`s that name themselves), the outline's total with the plan's figure beneath where they differ (or "Nothing is assigned: the estimate stays" for a `NOTHING_ASSIGNED` keep), the fixed Won't do row, the orange Not assigned note (the preview's `totals`) and, as an h4, the milestones the list does not name.
- **What's missing:** `OutlineMissing.tsx`: the preview's blockers (the server's verdict, never recomputed), one sentence per kind naming the leaf or entry, a "Show" button that focuses that row: the page opens the folds over a node (`reveal`) and hands the tree and the list ONE `OutlineFocusRequest` (`kind`, `key`, a counter so the same row can be asked twice).

**Arithmetic.** `utils/outlineTotals.ts` (hundredths, `outlineRollUps`, `outlinePriorityFigures`) is the web twin of `OutlineKernels.rollUps` / `priorityFigures`; `outlineTotals.test.ts` carries the same hand-counted vectors as `OutlineKernelsTest`, so a change on either side fails one of them. Today only the tree's parent sums use it; the editing slice reuses it for the local roll-ups (the autosave exceptions above). `utils/outlineTree.ts` derives rows (parent, leaf, sibling place) and the visible set from the flat document.

Tests: `outlineTotals.test.ts`, `outlineTree.test.ts`, `ProjectOutline.test.tsx` (`test/outline.ts` builds a document), and the route in `headingOutline.test.tsx`'s fetch table.
