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

Filled by the slice that builds it: the plan write and its lock order, the three 409s, what it touches in the plan, the relink of the draft and the audit lines.

## Versions

Filled by the slice that builds them: the list, the one version, the changes against the draft.

## Autosave exceptions

The user approved three exceptions to house rules, so the editor can save by itself:
- **Edits made during a save are queued, not refused** (`web/CLAUDE.md` says a change during a write is refused out loud); nothing is lost silently either way.
- **The editor's roll-ups and its missing list are local arithmetic** (views are otherwise read, not recomputed); the preview and the apply stay the server's.
- **The draft save audits once per editing burst,** not once per save (an audit event on every mutation is the rule).

## Web

Filled by the web slices: the read-only page, the keyboard editor and the save loop, the apply dialog and the versions.
