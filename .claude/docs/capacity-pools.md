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
- **The default is never taken from the SQL `DEFAULT`.** That takes only the foreign key's `KEY SHARE` (which the registry lock does not conflict with), and a split has no foreign key, so a move of the default plus a delete could count 0 and a write commit on a deleted pool. A project create and the Jira import's created projects call `lockedDefaultPoolId()` (`requireActivePools` with `includeDefault`; one more try if a concurrent move dropped the row) and pass the id to the insert;
  a period create and the Flow import's creates name the default in the same one call as the pools they inherit ("The split", "Imports").
  `CapacityPoolDefaultPathTest` holds the lock open and shows the move and the delete waiting.
- **Usage** is the delete's count: `planning/PoolUsage.kt`'s `capacityPoolPlanUsage(poolId)` (ACTIVE projects and ACTIVE milestone overrides, plain reads in the caller's transaction) plus the ACTIVE periods whose stored split gives the pool a share above zero (decoded in Kotlin). A soft-deleted row never counts, past periods do.
- **`effectivePool(override, projectPool)`** (`planning/PoolUsage.kt`) is the ONE derivation of a milestone's pool. An override equal to the project's pool stays as given.
- **Pinned by:** `CapacityPoolTest` (CRUD, 403 before 400 and 404, both delete 409s, the cap and its race, the default's moves, both lock races, the audit lines), `CapacityPoolMigrationTest`, `MigrationChecksumTest`; the fixture is `TestPools` (`test-fixtures.md`).

## The split

A capacity period carries its split, `team_capacity_periods.pool_split`. Files: `teams/CapacityPoolSplit.kt` (wire types, validator, codec), `TeamCapacitySplit.kt` (the inherit rule, the split-only write), the period files of `teams/` (`planning-model.md` "Team capacity periods").

- **Wire.** `CapacityPeriodRequest.pools?` = `[{poolId, percent}]`; `CapacityPeriodResponse.pools` is always present (the team view's periods too): the pools with a share, by pool id, each `{poolId, percent, mdPerWeek}` where `mdPerWeek` is the server's `round2(period mdPerWeek x percent / 100)` (`HALF_UP` at `MAN_DAY_SCALE`; 10.01 at 50/50 reads 5.01 and 5.01, so the figures may not add up to the total).
- **Rules** (`validatePoolSplit` in the route, `requireValidPoolSplit` again in the service; the CHECK of V36 is the backstop, never the answer): at most 20 entries, no pool twice, each percent a whole number 1..100, the sum exactly 100 (so never empty): `400`. A pool left out has 0 %. That every pool is ACTIVE is `requireActivePools`' `400 "Unknown or deleted pool ids: N"`, under the pool row locks, after the guard. Stored by `encodePoolSplit` (canonical JSON, only positive shares).
- **A POST without `pools`** stores the split in force just before `effectiveFrom` (the latest ACTIVE period of the team starting strictly before it, `splitBefore`; its percents at the NEW figure), else 100 % to the default. **A PUT without `pools` keeps** the stored split; one with it replaces it. A PUT is still a takeover of a Flow period.
- **`PUT /capacity-periods/{id}/pool-split` `{pools, applyToLater?}`** (`TeamCapacitySplitStore`): the team's manager or ADMIN, read-before-guard (404, 403, then the body), re-guarded under the team row lock; then `requireActivePools`, then `pool_split` and `updated_at` of the period, with `applyToLater` of every later ACTIVE period of the team too, in one transaction.
  **`source` and the sprint are never touched**, so a Flow period stays Flow's and the import keeps updating it. A period already holding the split is not written; none changed = `204` that writes and audits nothing. No plan lock, no revision, no connector listener (no figure a connector compares moves).
- **Audit** (`observability.md`): `team.capacity_split_changed` one line per period written; `pools` on `team.capacity_period_created`, `poolsFrom`/`poolsTo` on `..._updated`; a split is audited as `id:percent` pairs by pool id (`1:75,2:25`).
- **Pinned by:** `TeamCapacityTest` (inherit, keep, 400s, the CHECK), `TeamCapacityPoolSplitTest` (guards, a Flow period stays Flow, `applyToLater`, no-op, the delete's usage), `PlanStateTest` (no bump); helpers `CapacitySplitSupport.kt` (`test-fixtures.md`).

## Project and milestone pools

`poolId` is optional on every request and the guard is the plan field's own (the project owner chain, ADMIN; `can.edit`, no new flag), 403 before 400 (`requireOwner` before `receive`).

- **Project:** `ProjectCreateRequest`, `ProjectUpdateRequest` and `ProjectDetailsRequest` carry `poolId?`. A create's omitted or null = the default pool (ONE `requireActivePools(listOfNotNull(poolId), includeDefault = true)`); a PUT's omitted or null KEEPS the stored pool (the `teams.colour` precedent). `poolId` (required) is on `ProjectResponse`, `ProjectListItem`, `PlanProject`, `RoadmapProject` and the project view's `project`.
- **Milestone:** `MilestoneCreateRequest` and `MilestoneUpdateRequest` carry `poolId?`; the PUT is a full replace, so omitted or null CLEARS the override (inherits). `MilestoneResponse`, `MilestoneListItem`, `ProjectMilestone` and `TeamMilestone` carry `poolId` (the override, nullable) and `effectivePoolId` (required), derived only through `effectivePool(override, projectPool)`; the lists and the views join the project's pool, no new statement. An override equal to the project's pool is kept as given.
- **One write, one bump** under `withPlanWrite`; a refused write (unknown or deleted pool: `400 "Unknown or deleted pool ids: N"`, after the team's own check) writes and bumps nothing. A pool change is in the documents, so the views' ETags move (a RENAME of a pool moves none).
- **Audit:** `project.pool_changed` and `milestone.pool_changed`, one line per change (`observability.md`); `project.created` and `milestone.created` carry the pool.
- **The team view row** (`TeamMilestoneRow.view`) carries `effectivePoolId` for the per-pool load slice. The Jira import's created projects take the default (`insertProjectRow`), its milestones inherit (no override); no request, preview or `expected` member changed.
- **Pinned by:** `PlanPoolTest` (every case above, the views, the validator), `PlanStateTest` (the bumps), `JiraImportApplyTest` (the default and the inheritance).

## Load

Files: `planning/PoolLoadKernels.kt` (`PoolWeekLoad`, the capacity), `LoadKernels.kt` (`weeklyLoad`, `WeekLoad.pools` / `warnsOverload`), `TeamView.kt` (the wire), `TeamLoadRows.kt`, `ScheduleScope.kt`. Overload is per pool, with no borrowing; the team total is still shown and still judged on its own.

- **The kernel types carry ids only, without defaults** (so the compiler lists every consumer): `LoadItem.poolId` (the milestone's EFFECTIVE pool), `CapacityPeriod.split` (`Map<UInt, Int>`, decoded from `pool_split` by `TeamViewRows.toKernelPeriod`), `TeamScheduleItem.poolId`. A frozen baseline period carries an empty split until the baselines slice reads V37's column; Flow's deviation kernel compares the total only and carries none.
- **`WeekLoad.pools`** is `PoolWeekLoad{poolId, load, capacity, overloaded, overloadMd}` for the pools IN PLAY in the week, by id: a positive share in the period in force on some working day, or a non-zero exact share of load. A pool's `load` is its items' exact fractions summed and rounded once; its `capacity` is the sum over the working days of `mdPerWeek x percent / 100 / 5` (each term exact at scale 6, rounded once), null exactly when the total's is; a pool with load and no share in force reads `0.00` and is over (the "on hold" rule). The total's members are unchanged.
- **Independent verdicts.** The total and each pool are judged on their own rounded capacities, so at a rounding edge the pools may add up to MORE than the total (10.01 a week at 50/50: 5.01 + 5.01), a total may read over by 0.01 while no pool is, and the reverse (`PoolLoadKernelsTest` pins both). **A pool's capacity is never the period response's rounded per-pool `mdPerWeek`**: in a holiday week 10.01 at 50/50 is 8.01 in total, 4.00 per pool by the kernel, whereas the rounded 5.01 x 4/5 would say 4.01. 7.25 at 33/33/34 is 2.39, 2.39 and 2.47 in a full week and in the period's own figures.
- **One expression counts a week over:** `WeekLoad.warnsOverload = overloaded || pools.any { overloaded }`, behind `TeamLoadKernels.totals` and its rows (the Teams table's `overloadedWeeks`) and Home's team rows and plan counts. A team page counts the same (`overloaded || poolOverloaded`).
- **On the wire** (`WeekLoadView`, three optional members, `@EncodeDefault(NEVER)`, so a week without pools has no bytes for them): `poolId` when exactly ONE pool is in play (the week's own figures are that pool's); `pools[{poolId, load, capacity, overloaded, overloadMd?}]` when two or more; `poolOverloaded: true` when some pool is over in such a week, whether or not the total is. None in play (no load, no period) = none of the three. The same weeks ride the team view, the per-team proposal, the cross-team run and the check.
- **Proposals.** `ScheduleProposalMove` and `ScheduleProposalUnplaced` carry `poolId`, the effective pool. `proposedWeeks` passes each item's pool, so a proposal's weeks, the check's and the stored documents list pools like the team view. **Placement still reads the team's total** (the placement slice changes the ledger).
- **The scope token** gains the effective pool of every milestone (`ScopeMilestone.poolId`) and each period's split (`ScopePeriod.split`): a pool or a split edit moves no `schedule_revision`, so only the digest can refuse an accept made on it (`409 stale-scope`; `ScheduleScopeTest`, `TeamScheduleScopeTest`). The change ships with `STORED_PROPOSAL_FORMAT` 5 (`scheduling.md` "Saved proposals"): every open proposal is refused once, every saved one reads UNREADABLE.
- **Cost** (`timeline.md` "Measured figures"). One pool adds about 11 B a week; two pools about 130 B a week. The sample's 15-team run grew from 472,470 B to 520,464 B with one pool and 698,662-701,895 B with two (75/25 in every period, a quarter of the projects in the second pool), so `CrossTeamProposalSizeTest`'s gate moved 600,000 -> 800,000 B with the measurement; the largest sample team view 250,212 -> 270,330 B. `teamWeeks` gained a join to `projects` for the pool: no new statement.
- **Pinned by:** `PoolLoadKernelsTest` (the hand-counted vectors), `LoadKernelsTest` (every pre-2.0 vector, one pool at 100 %), `TeamLoadKernelsTest`, `HomeKernelsTest`, `PoolLoadViewTest` (the wire end to end), `ScheduleScopeTest`, `TeamScheduleScopeTest`, `StoredProposalFormatTest`, `ViewValidatorInputsTest` (a split change moves the team view's tag), the size gates.

## Placement

Filled by the slice that makes the proposals place against a pool's capacity.

## Baselines

Filled by the slice that makes a baseline freeze and compare the split and the pools.

## Imports

- **The Flow capacity import** (`TeamCapacityImportStore.createImported`; `flow/` is unchanged apart from a `pools` audit field): a CREATE whose Flow sprint matches a period of the team (active, or removed in the same batch) CARRIES that period's split (`carriedSplits`: a sprint that moved is a remove plus a create, and the manager's split must survive it);
  otherwise it inherits the split in force just before its date, chained in date order (`chainedSplits`: the periods that remain after the deletes, and the creates before it), else 100 % to the default.
  ONE `requireActivePools` call names exactly the pools handed out, with the default. An UPDATE keeps the split as it keeps the WIP limit, and its `team.capacity_period_updated` audits `poolsFrom` = `poolsTo`. Flow's preview, apply and deviation DTOs and kernels, and the fingerprints, are untouched. Pinned by `CapacityImportApplyTest`.
- The Jira import's created projects: filled by the project and milestone pool slice.

## Web

**The page** (`/capacity-pools`, `web-internals.md` "Capacity pools"): everyone reads the registry, ADMIN writes (New pool, Edit, Make default, Delete); the name is plain text, the default carries a gray badge. The shared pieces for the other web slices: `api/capacityPools.ts`, `hooks/usePools.ts` (`["capacity-pools","list"]`: `byId`, `defaultId`, `multiple`), `components/PoolName.tsx`, `components/PoolSelect.tsx`. A dialog shows its pool fields only while `multiple` is true; the e2e rule: only `capacity-pools.spec.ts` writes pools.

**The forms and the Gantt rows** (`web-internals.md` "Capacity pools"):
- **Project editor:** a "Pool" select while the registry holds two or more pools, the default preselected on a create (the saved body names it, so what the viewer saw is what is stored); an edit sends `poolId` only when it differs from the project's pool as the editor opened (a PUT without it keeps the stored one), and the field is read-only without `can.edit`. The project page's facts line reads "Pool: X" under the same rule.
- **Milestone editor:** the same select, its first option "Same as the project (X)" (null = inherit); an edit sends the stored override back (a full replace), choosing the first option clears it.
- **Gantts:** the project and team Gantts get a hideable "Pool" column after Estimate while their scheduled rows name two or more EFFECTIVE pools (a registry of two pools with one in play draws nothing); the cell is the effective pool's name and, on a milestone with its own `poolId`, the word "own" (text, not colour; the title explains it). It hides through the 1.34 column menu like the others; the bars keep the team tint.

**The split in the capacity editor** (`web-internals.md` "Capacity"):

- `components/PoolSplitFields.tsx` (percent per active pool, "Total: N %", "must add up to 100 %"), the block in `CapacityPeriodModal` (a new period prefills from the period before its date, an edit shows its own; `pools` is sent only when changed; a Flow period whose split alone changed is saved through the split write and stays Flow's).
- The table's "Split" column (only when a listed period has two or more pools, the man-days are the server's) and `CapacitySplitModal` behind the row item "Change split…" (`PUT /capacity-periods/{id}/pool-split`, "Also apply to the N later periods", a Flow period stays Flow's).

**The Prioritization filter** (`web-internals.md` "Filters"): a "Pool" select as the eighth filter key (`poolId` in the address, `roadmap.filter.pool` in the memory, `RoadmapFilters.poolId`), drawn only while the registry holds two or more pools.
It matches the PROJECT's own pool: a milestone override into the chosen pool does not make a project match, and the field's description says so.
It narrows like the other filters: the badge, Prioritization's proposal over the shown projects' teams and its "Clear the filters" (`clear()`).
The page reads the registry (`knownPoolIds`), so a deleted pool, a single-pool registry or a failed read filters nothing. The overview Roadmap has no filter panel and no pool filter.

**Per-pool load** (`timeline.md` "The load strip", `web-internals.md` "Teams and the team page"). Pool detail shows only while THE PAGE's weeks, or a proposal block's rows, name two or more pools (`involvesPools` over `poolsInPlay`, `utils/poolLoad.ts`); with one pool every screen is as before.
- **`utils/poolLoad.ts`** (pure): `weekPools` reads the wire's `poolId` / `pools[]` as one list; `seriesWeek(week, series)` is the total plus its `overPools`, or one pool's own figures against its own share (the peak WIP and the Flow note stay the team's; a pool not in play reads 0 against a zero share).
- **The strip's picker** (`TeamLoadSeries.tsx`, `useLoadSeries.ts`): a labelled "Load" select in the Timeline's toolbar (the strip row is `aria-hidden`), over the weeks the strip draws (the view's or a previewed proposal's), offering the pools of both, so unticking moves never hides it. One remembered choice (`team.loadSeries`, written by a pick only); a pool not on offer reads Total. Nothing pool-specific is drawn, and no line says "Pool:" or an empty name, until the registry has answered.
- **The weekly table** (and the cross-team "Proposed load" tables): a "Pools" column, one line per pool in play ("Product 8.00 / 7.50, over its share by 1.00"), beside the status cell's orange "Pool over its share" (one wording). `TeamFacts` and `weeklyLoadAddress` count `warnsOverload`; no per-pool line.
- **Proposals:** `ProposalTable` adds "Pool: X" to a move and names the pool in an unplaced reason (`…_POOL` keys). A preview's weeks use the same picker and column, no second chart.
- **Pinned by:** `poolLoad.test.ts`, `TimelineLoadStrip.test.tsx`, `TeamDetails.poolLoad.test.tsx`, `TeamDetails.proposal.test.tsx`, `ProposalTable.test.tsx`, `CrossTeamProposalSection.test.tsx`.

The rest is filled by the later web slice (the baseline section).
