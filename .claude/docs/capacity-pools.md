# Capacity pools

Owns: the 2.0 capacity pools: the global registry, a capacity period's split between pools, a project's pool and a milestone's override, per-pool load, placement against a pool, what a baseline freezes, the imports and the web half. Not here: the table list and the lock matrix (`persistence.md`), the guards (`authorization.md`), the audit catalogue (`observability.md`), the kernels' general contract (`planning-model.md`, `scheduling.md`). Each section is filled by the slice that builds it; a section that still says so is not built yet.

## Rules

- **One global, ADMIN-curated list of pools.** A team's capacity is split per capacity period by whole percents that total exactly 100; an absent pool is 0 %. Overload is per pool, with no borrowing between pools; the team total is still shown.
- **A project names one pool (required in storage and in every response); a milestone may override it.** The effective pool of a milestone is its override, else its project's, derived at read time and never stored.
- **Exactly one ACTIVE pool is the default.** It serves an omitted `poolId`, the Jira import's created projects and a team's first Flow period; it is never deleted.
- **Registry and split writes are not plan state:** no plan lock, no revision. A project's pool and a milestone's override are plan fields: one write, one bump.
- **With one pool every figure and screen is as before 2.0.** Pool detail appears only where two or more pools are in play.

## Storage

Two migrations (`V36__capacity_pools.sql`, `V37__baseline_capacity_pools.sql`; the DDL is the source, the checksums are pinned).

- **`capacity_pools`:** `id`, `name` (1-100), `description` (at most 500, nullable), `is_default`, `created_at`, `updated_at`, `marked_as_deleted`. `uq_capacity_pools_name_active` over `LOWER(name)` of the active rows, `uq_capacity_pools_default_active` (at most one active default), `ck_capacity_pools_default_active` (the default is never deleted). V36 seeds one pool, "General", as the default.
- **Three SQL functions**, the first non-trigger functions of the schema: `default_capacity_pool_id()` and `default_capacity_split()` (STABLE: the default's id, and `{"<default id>": 100}`), `capacity_split_total(jsonb)` (IMMUTABLE: the sum of the percents when the value is an object whose every key is a positive integer written plainly and whose every value is an integer 1..100, else -1). Bodies name `public.capacity_pools` and `pg_catalog` objects only, so they work under the empty `search_path` of a `pg_restore`.
- **Columns.** `projects.pool_id` INTEGER NOT NULL (FK, no `ON DELETE`, `DEFAULT default_capacity_pool_id()`); `milestones.pool_id` INTEGER NULL (FK; NULL = inherits the project's, no backfill); `team_capacity_periods.pool_split` JSONB NOT NULL (`DEFAULT default_capacity_split()`, `ck_team_capacity_periods_pool_split` = `capacity_split_total(pool_split) = 100`). A split is `{"<pool id>": <percent>}` with only positive shares stored; its keys are no foreign keys, so the service checks them under the pool row locks.
- **What V36 leaves behind**, for a database that held V35 data: one active default pool "General"; EVERY `projects` row, soft-deleted ones too, with `pool_id` = General's id (read by subselect, never the literal 1); EVERY `team_capacity_periods` row, soft-deleted periods and the periods of soft-deleted teams too, with `pool_split` = `{"<General's id>": 100}`; every `milestones.pool_id` NULL; the frozen baseline tables untouched.
  `CapacityPoolMigrationTest` pins each of these on a scratch database.
- **V37 (additive, frozen tables):** `baseline_capacity_periods.pool_split` (JSONB), `baseline_milestones.pool_id` and `baseline_projects.pool_id` (INTEGER), all NULL, no FK. NULL = the baseline was taken before 2.0 = "not captured", never "General". `ADD COLUMN` fires no row trigger, so the frozen tables stay frozen.
- **The SQL defaults stay on purpose, as a fallback only:** a build that does not know the columns (a rollback past V36, the raw `INSERT`s of the tests, `CrossTeamSampleFixture`) still inserts a project and a period. The writers of 2.0 pass the pool or the split explicitly, under the default pool's row lock ("The registry"). The Exposed columns (`Projects.poolId`, `Milestones.poolId`, `CapacityPeriods.poolSplit`) have no Kotlin default.
- **Why one JSONB column and not a child table:** every load consumer (the team view, team load, Home, both proposals, the check, baselines, the Flow import) reads the split with the period; a child table would add a statement or a row-multiplying join to each, a second frozen table with triggers, and a deferred trigger for the sum. The cost, no FK from a share to its pool, is covered by `requireActivePools` and the delete's usage count.

## The registry

`GET /api/v1/capacity-pools` (`{items}`, any login, by name case-insensitively then id, at most 20 active pools: no paging), `POST` (ADMIN, `201` + `Location` + the pool, never the default), `GET`/`PUT`/`DELETE /{id}` (read any login; writes ADMIN, `requireAdmin` before the body and the id; `PUT` is a full replace of name and description, `204`), `PUT /{id}/default` (ADMIN, `204`, idempotent).
Files: `teams/CapacityPool.kt` (DTOs, validation, the problem types), `CapacityPoolService.kt`, `CapacityPoolRoutes.kt`; the guards: `authorization.md` "Capacity pools"; the audit lines `capacity_pool.created/updated/default_changed/deleted`: `observability.md`.

- **The 409s**, each its own RFC 7807 type (listed in the spec's `ProblemDetail.type`): `capacity-pool-name-taken` (a case-insensitive name clash among active pools, create and rename, mapped centrally from `uq_capacity_pools_name_active`), `capacity-pool-limit` (the 21st active pool), `capacity-pool-in-use` (a delete while an active project, an active milestone override or a positive share of an active period names the pool; the `detail` counts the three), `capacity-pool-default` (a delete of the default).
- **The default.** `PUT /{id}/default` moves the flag in ONE transaction, in two statements (clear, then set: the partial unique index is checked per row). A pool that already is the default changes nothing and audits nothing, and a PUT with the stored values writes and audits nothing. Deleting the default is refused, which also keeps the last pool.
- **Lock protocol** (`persistence.md` "Capacity pools"). Every registry write first locks every ACTIVE pool row, ascending id, `FOR NO KEY UPDATE` (`lockRegistry`), then counts and writes with plain reads: the cap is counted after the lock, so two creates racing for the last place leave one winner.
  Every write that names a pool calls `requireActivePools(ids, includeDefault)` inside its own transaction, which takes the rows `FOR SHARE` in one statement, ascending id, and answers `400 "Unknown or deleted pool ids: N"` for an unknown or inactive id.
  The two conflict: a delete waits for a writer that named the pool and then counts its row (409); a writer that meets a delete in flight waits and then reads the pool as gone (400). **The deadlock rule:** a registry writer waits on nothing but pool rows, so a transaction names ALL its pools (its ids and the default) in ONE call.
- **The default is never taken from the SQL `DEFAULT`.** That takes only the foreign key's `KEY SHARE` (which the registry lock does not conflict with), and a split has no foreign key, so a move of the default plus a delete could count 0 and a write commit on a deleted pool. A project create, the Flow import's created periods, a period create and the Jira import's created projects call `lockedDefaultPoolId()` (`requireActivePools` with `includeDefault`; one more try if a concurrent move dropped the row) and pass the id, or `singlePoolSplit(id)`, to the insert.
  `CapacityPoolDefaultPathTest` holds the lock open and shows the move and the delete waiting.
- **Usage** is the delete's count: `planning/PoolUsage.kt`'s `capacityPoolPlanUsage(poolId)` (ACTIVE projects and ACTIVE milestone overrides, plain reads in the caller's transaction) plus the ACTIVE periods whose stored split gives the pool a share above zero (decoded in Kotlin). A soft-deleted row never counts, past periods do.
- **`effectivePool(override, projectPool)`** (`planning/PoolUsage.kt`) is the ONE derivation of a milestone's pool. An override equal to the project's pool stays as given.
- **Pinned by:** `CapacityPoolTest` (CRUD, 403 before 400 and 404, both delete 409s, the cap and its race, the default's moves, both lock races, the audit lines), `CapacityPoolMigrationTest`, `MigrationChecksumTest`; the fixture is `TestPools` (`test-fixtures.md`).

## The split

Filled by the slice that builds the period split (the `pools` member of a capacity period, `PUT /capacity-periods/{id}/pool-split`).

## Project and milestone pools

`poolId` is optional on every request and the guard is the plan field's own (the project owner chain, ADMIN; `can.edit`, no new flag), 403 before 400 (`requireOwner` before `receive`).

- **Project:** `ProjectCreateRequest`, `ProjectUpdateRequest` and `ProjectDetailsRequest` carry `poolId?`. A create's omitted or null = the default pool (ONE `requireActivePools(listOfNotNull(poolId), includeDefault = true)`); a PUT's omitted or null KEEPS the stored pool (the `teams.colour` precedent). `poolId` (required) is on `ProjectResponse`, `ProjectListItem`, `PlanProject`, `RoadmapProject` and the project view's `project`.
- **Milestone:** `MilestoneCreateRequest` and `MilestoneUpdateRequest` carry `poolId?`; the PUT is a full replace, so omitted or null CLEARS the override (inherits). `MilestoneResponse`, `MilestoneListItem`, `ProjectMilestone` and `TeamMilestone` carry `poolId` (the override, nullable) and `effectivePoolId` (required), derived only through `effectivePool(override, projectPool)`; the lists and the views join the project's pool, no new statement. An override equal to the project's pool is kept as given.
- **One write, one bump** under `withPlanWrite`; a refused write (unknown or deleted pool: `400 "Unknown or deleted pool ids: N"`, after the team's own check) writes and bumps nothing. A pool change is in the documents, so the views' ETags move (a RENAME of a pool moves none).
- **Audit:** `project.pool_changed` and `milestone.pool_changed`, one line per change (`observability.md`); `project.created` and `milestone.created` carry the pool.
- **The team view row** (`TeamMilestoneRow.view`) carries `effectivePoolId` for the per-pool load slice. The Jira import's created projects take the default (`insertProjectRow`), its milestones inherit (no override); no request, preview or `expected` member changed.
- **Pinned by:** `PlanPoolTest` (every case above, the views, the validator), `PlanStateTest` (the bumps), `JiraImportApplyTest` (the default and the inheritance).

## Load

Filled by the slice that builds the per-pool load on the wire (the `WeekLoad` members, per-pool overload in the team view, team load and Home).

## Placement

Filled by the slice that makes the proposals place against a pool's capacity.

## Baselines

Filled by the slice that makes a baseline freeze and compare the split and the pools.

## Imports

Filled by the slices that make the Flow capacity import inherit a split and the Jira import use the default pool.

## Web

**The page** (`/capacity-pools`, `web-internals.md` "Capacity pools"): everyone reads the registry, ADMIN writes (New pool, Edit, Make default, Delete); the name is plain text, the default carries a gray badge. The shared pieces for the other web slices: `api/capacityPools.ts`, `hooks/usePools.ts` (`["capacity-pools","list"]`: `byId`, `defaultId`, `multiple`), `components/PoolName.tsx`, `components/PoolSelect.tsx`. A dialog shows its pool fields only while `multiple` is true; the e2e rule: only `capacity-pools.spec.ts` writes pools.

The rest is filled by the later web slices (the pool on the editors and the Gantt columns, the split in the capacity editor, the load strip and the proposals, the baseline section, the Prioritization filter).
