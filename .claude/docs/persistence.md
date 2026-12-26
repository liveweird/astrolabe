# Persistence

Owns: the database stack (Flyway, Exposed + R2DBC, the pool), the migrations list, the cross-feature read/write matrix with its lock protocols, the soft-delete and column idioms, and what each table's DDL does not say. Not here: the DDL (the migration files), the plan lock's contract (`planning-model.md` "The lock protocol"), the guard order (`authorization.md`), the sync runs and the token's life (`sync.md`, `jira-sync.md`, `flow-sync.md`).

## Rules

- PostgreSQL is the only database. Runtime access is Exposed over R2DBC; the `org.postgresql:postgresql` JDBC driver is on the classpath solely for Flyway. Migrations are the single source of the schema: never call `SchemaUtils.create`; Exposed table objects are for queries only, never DDL.
- **An applied migration's bytes are immutable, comments included.** Flyway validates stored checksums at startup, so any edit to an existing `V*.sql` makes every long-lived database refuse to boot (a failure no fresh-container CI run can see). `MigrationChecksumTest` pins every file's checksum; a new migration adds one manifest line; a red pin means REVERT the edit (clarifications go into this doc), never update the pinned value. V1 to V39 today.
- Exposed table `object`s are nested in their service (`UserService.Users`). Each service lives next to its feature and is published into `Application.attributes` by `infra/db/Database.kt`, the one composition root. Route handlers never touch tables; services only.
- Ids are `UIntIdTable`, unsigned end to end (the spec declares `minimum: 0`; `ErrorHandling.kt` 400s a negative path segment before it could wrap).
- **The matrix is the permission.** A service may query or write another feature's table when the operation must run inside its own transaction (a join, an atomic snapshot, a soft delete that must also close a dependent row). A new cross-feature read or write adds its matrix cell and its protocol line in the same commit; the Migrations table, the soft-delete list and the matrix grow in the same commit as each migration.
- **Soft delete is the default.** Every business entity is flagged, never removed; every read filters `active()` (the ONE predicate of `infra/db/SoftDelete.kt`); `delete` flips the flag and the route maps `0 rows` to `404`. A hard-delete table needs a documented justification in "Soft delete"; FROZEN rows are never changed. A foreign key from a business entity to a soft-deleted table carries no `ON DELETE` rule (the hard-delete join tables of `users` cascade, inertly: "Per-user permissions (V11)").
- A value freed by a delete is a partial unique index over the ACTIVE rows (`WHERE NOT marked_as_deleted`), its 409 wording registered in `UNIQUE_CONSTRAINT_DETAILS` (unless it is a pure backstop under a lock).
- A paged list counts, reads its page and resolves page projections in ONE read-only REPEATABLE READ transaction (`infra.paging.pagedRead`, `list-endpoints.md`). Every substring filter is `containsNormalized` (`infra/db/Sql.kt`). A create route receives its response DTO from the service's write transaction; audit and the `201` response happen only after that transaction commits, with no post-commit read-back window.
- **Locks.** Lock a row `FOR NO KEY UPDATE` unless the write changes its key (an FK check's `FOR KEY SHARE` must not stall it). A plain `FOR UPDATE` on an FK-referenced row needs its justification in a comment; `plan_state` is the one deliberate plain `FOR UPDATE` on a lock row; `UserAdminGuard.lockedActiveAdminCount` is the justified FK-referenced one ("Row locks vs. FK locks"). Every plan write runs in `withPlanWrite`. A lock order written below is never inverted.
- **Statement timeouts.** ONLY the transaction's `queryTimeout` and the pool's default of it (`postgres.statementTimeoutSeconds`, 15 s) set the statement timeout. Never `SET` or `SET LOCAL statement_timeout`, `set_config`, `RESET` or `DISCARD` on a pooled connection.
- **No transaction spans an outbound HTTP call or a mail send.** `idle_in_transaction_session_timeout` is the backstop, not the design.
- Exposed connects through ONE bounded r2dbc-pool built by `connectPooledDatabase`, never a raw connect: `maxSize × replicas + 1` (Flyway) well under `max_connections`.
- A persisted enum value is never renamed or removed (`sync_runs.kind` stores the `SyncKind` name).
- Dates are `DATE` through `infra/db/LocalDateColumn.kt`; estimates are `NUMERIC` via `decimal(…)`; `jsonb` goes through `infra/db/Jsonb.kt` and `canonicalJson` (U+0000 becomes U+FFFD before hashing).
- An encrypted column (`api_token`) holds a `FieldCipher` envelope, is decrypted only by its service's named readers, is never selected on a read path and is registered with the boot backfill (`security.md` "Encryption at rest").
- Pure operational history with no reader once old may be pruned by a fixed, documented retention window; regenerated samples are hard-deleted, never soft-deleted.

## The stack

Connection settings come from the `postgres:` block of `application.yaml` (env-overridable: `POSTGRES_JDBC_URL`, `POSTGRES_R2DBC_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`). Defaults match `docker compose up postgres` (host port **5437**; the sibling repos occupy 5432-5436, table in `ci.md`; in-network consumers use `postgres:5432`).

- **Flyway** (`infra/db/Flyway.kt`) runs `db/migration/` at startup through the Java API on a short-lived JDBC connection.
- **Exposed + R2DBC** (`infra/db/Database.kt` and `ConnectionPool.kt`). `Database.kt` constructs the services and publishes them as `Application.attributes` keys (`UserServiceKey`, `PersonServiceKey`, …), wired by concern in this order (a later group takes what an earlier one answers): `wireRegistries`, `wirePlan`, `wireSync`, `wireJira`, `wireFlow`, `wirePlanViews`, `wireAuth`.
- **Schemas.** `public` holds every table but the telemetry; `ops` holds the telemetry (V9: numbers and labels only, never project data). Flyway's history table stays in `public` (`flyway.schemas` is at its default). A schema-qualified table is declared by passing the dotted name to `Table(...)` (`object Samples : Table("ops.telemetry_samples")`), with no Exposed `Schema` object and no `search_path` override. `CREATE SCHEMA IF NOT EXISTS` runs in the first migration that needs the schema, never in a standalone "create schemas" migration.
- **Id widths.** `users.id` is `BIGSERIAL` (V1), `teams` and the planning tables `SERIAL`: harmless at this scale, kept so nobody "fixes" one to match the other without a migration (an `INTEGER` FK column may reference the `BIGINT` id); user-referencing columns (`created_by_user_id`, `ack_by_user_id`) are `BIGINT`.

## Migrations

One row a file. The files are the DDL; `MigrationChecksumTest` pins their bytes. Astrolabe renumbered Flow's history when it was bootstrapped (V1 to V5 are Flow's); from V10 on migrations are append-only like any other.

| V | Adds | Owner |
|---|---|---|
| V1 | `users` | `users/` |
| V2 | `revoked_tokens` | `auth/` |
| V3 | the seed admin | `users/` |
| V4 | the `unaccent` extension | `infra/db/` |
| V5 | `user_disabled_features` | `users/` |
| V6 | `teams` (with the optional manager) | `teams/` |
| V7 | `users.credential_revision` | `users/` |
| V8 | `password_reset_tokens` | `auth/` |
| V9 | the `ops` schema: `ops.telemetry_processes`, `ops.telemetry_samples` | `telemetry/` |
| V10 | `people`; `teams.manager_person_id` replaces `manager_user_id` | `people/`, `teams/` |
| V11 | `user_permissions` | `users/` |
| V12 | `plan_state`, `work_streams`, `programs`, `projects` | `planning/` |
| V13 | `roadmap_entries` (the global rank) | `planning/` |
| V14 | `milestones` | `planning/` |
| V15 | `dependencies` | `planning/` |
| V16 | `team_capacity_periods` | `teams/` |
| V17 | `team_milestone_orders`, `team_order_state` | `planning/` |
| V18 | `plan_state.ranking_revision` (the plan revision at which `roadmap_entries` was last written) | `planning/` |
| V19 | `public_holidays` (no seed) | `planning/` |
| V20 | `baselines`, `baseline_projects`, `baseline_milestones` (the two row tables trigger-frozen) | `planning/` |
| V21 | `jira_connections`, `jira_bindings`, `jira_observations`, `sync_runs` | `jira/`, `sync/` |
| V22 | `jira_connections.poll_interval_minutes`; three `jira_bindings.ack_*` columns (dropped by V30) | `jira/` |
| V23 | `jira_issues`, `jira_connections.census_at` | `jira/` |
| V24 | the five `flow_*` tables; `team_capacity_periods.source`, `flow_sprint_id`, `flow_sprint_name` | `flow/`, `teams/` |
| V25 | `milestones.pinned`, `ck_milestones_pinned_scheduled` | `planning/` |
| V26 | `flow_capacity_acknowledgements` | `flow/` |
| V27 | `jira_observations.gone_probed_at`, `ck_jira_observations_gone_probed` | `jira/` |
| V28 | `jira_deviation_acknowledgements` | `jira/` |
| V29 | `jira_observations.gone_probed_key` (no CHECK on purpose: "The Jira sync tables (V21)") | `jira/` |
| V30 | drops V22's three `jira_bindings.ack_*` columns with their CHECKs and foreign key | `jira/` |
| V31 | `flow_teams.sprints_complete` | `flow/` |
| V32 | `saved_schedule_proposals` (the server's own cross-team run, kept; not plan state) | `planning/` |
| V33 | `baseline_dependencies`, `baseline_capacity_periods` (trigger-frozen); `baselines.dependency_count`, `capacity_period_count` | `planning/` |
| V34 | `work_stream_orders`, `program_orders`, `program_order_state`; `plan_state.work_stream_order_revision` | `planning/` |
| V35 | `teams.colour` (a palette key, `team-colours.md`) | `teams/` |
| V36 | `capacity_pools` (seeded default "General"); `projects.pool_id`, `milestones.pool_id`, `team_capacity_periods.pool_split` (JSONB); three SQL functions; REWRITES `projects` and `team_capacity_periods` (`capacity-pools.md`) | `teams/`, `planning/` |
| V37 | the frozen side of V36: three nullable columns on the baseline tables, NULL = not captured | `planning/` |
| V38 | `project_outlines` (the draft, never deleted), `outline_versions` (trigger-frozen) (`outlines.md`) | `planning/` |
| V39 | Nullable OIDC issuer and subject on `users`, unique as a pair among active linked accounts | `users/` |

## Connection pool

Applies when touching the connect call of `infra/db/ConnectionPool.kt`, the `postgres.pool.*` configuration, or reasoning about how many backends one instance can hold.

### Bounds

Exposed connects through ONE bounded `io.r2dbc:r2dbc-pool` `ConnectionPool` (ported from Lettuce via Flow) wrapping the plain PostgreSQL R2DBC factory, built by the one shared `connectPooledDatabase` (the test harness's `sharedDatabaseForTests()` uses it too, with a small pool of its own).
A raw `r2dbc:postgresql://` connect opens one backend per `suspendTransaction`, nothing capping concurrency (Lettuce measured 120 parallel requests taking all 100 default backends); a throwing blocklist lookup answers the catch-all's 500, never 401 (`security.md` "JWT model").

Every bound is boot-validated (startup fails outside the range, through `infra/config/` `requireConfigInt`/`requireConfigLong`):

| Setting | Env | Default | Range |
|---|---|---|---|
| `postgres.pool.maxSize` | `POSTGRES_POOL_MAX_SIZE` | 20 | 1..1000 |
| `postgres.pool.initialSize` | `POSTGRES_POOL_INITIAL_SIZE` | 2 | 0..`maxSize` |
| `postgres.pool.maxAcquireTimeSeconds` | `POSTGRES_POOL_MAX_ACQUIRE_SECONDS` | 10 | 1..600 |
| `postgres.pool.maxIdleTimeSeconds` | `POSTGRES_POOL_MAX_IDLE_SECONDS` | 600 | 1..86400 |
| `postgres.pool.idleInTransactionTimeoutSeconds` | `POSTGRES_POOL_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS` | 300 (0 = off) | 0..86400 |
| `postgres.statementTimeoutSeconds` | `POSTGRES_STATEMENT_TIMEOUT_SECONDS` | 15 (0 = off) | 0..300 |
| `postgres.pool.maxValidationTimeSeconds` | `POSTGRES_POOL_MAX_VALIDATION_SECONDS` | 5 | 1..60 |
| `postgres.pool.maxCreateConnectionTimeSeconds` | `POSTGRES_POOL_MAX_CREATE_SECONDS` | 10 | 1..600 |
| `postgres.connectTimeoutSeconds` | `POSTGRES_CONNECT_TIMEOUT_SECONDS` | 10 | 1..600 |
| `postgres.responseTimeoutSeconds` | `POSTGRES_RESPONSE_TIMEOUT_SECONDS` | 75 (0 = off) | 0..3600 |
| `postgres.ownQueryTimeoutCapSeconds` | `POSTGRES_OWN_QUERY_TIMEOUT_CAP_SECONDS` | 60 | 1..300 |

- `initialSize` is the floor the pool fills to on its FIRST acquire, not at construction: r2dbc-pool warms up lazily and `warmup()` is deliberately not called.
- Every pooled connection carries `application_name = astrolabe` (`postgres.pool.applicationName`, a test-only override): an operator counts this instance's backends in `pg_stat_activity` by it.
- **The acquire deadline is per attempt, and the effective bound is about 2× the setting.** r2dbc-pool 1.0.3 builds `create()` as `Mono.defer { acquire.flatMap(…).timeout(maxAcquireTime) }.retry(acquireRetry)` with the default `acquireRetry = 1`: a timed-out waiter is re-queued at the BACK of the acquire queue for a second full deadline.
  Kept on purpose: the same retry replaces a connection that fails validation (the pool invalidates it and the outer retry acquires another), so a connection closed from the driver side (a Postgres or pod restart, a FIN/RST on an idle socket) costs no request, whereas `acquireRetry(0)` would fail one per stale connection. After a Postgres restart every idle connection is stale; an acquire that draws more than one in a row still fails. `ConnectionPoolTest` pins the ~2×.
- A caller that waits past the acquire deadline fails with the pool's timeout exception, which the catch-all of `plugins/ErrorHandling.kt` renders as a logged `500`: deliberately NOT a declared status (the conformance gate would need it everywhere).
- The pool is disposed on `ApplicationStopped`, so every `testApplication` releases its connections. Exposed derives the dialect from `databaseConfig.connectionFactoryOptions` alone, so the parsed options (still `driver=postgresql`) go into the config unchanged. The config pins `defaultMaxAttempts = 1`: Exposed would otherwise retry ANY `R2dbcException` three times, and a saturated pool would cost 3 × the acquire budget.
- **Prepared statements.** The driver's per-connection cache is bounded (`PREPARED_STATEMENT_CACHE_QUERIES` = 256, in `connectPooledDatabase`); its default is unbounded, and every cached text stays a named server-side statement for the connection's life (`MultiRowInsert.kt` quantizes row counts).
- **A multi-row statement is bounded in payload as well as in bind parameters.** `MultiRowInsert.kt` splits a batch so one statement binds at most `MAX_PAYLOAD_CHARS` (1 MiB) of `String` values (a lone heavier row goes alone). `insertRows` and `insertRowsIgnoringConflicts` build each row lazily, while its statement is assembled, so the rows in flight are one statement's cap and each body runs once; `upsertRows` builds them all first (collapsing repeated keys needs every key).
  Exposed keeps every statement a transaction ran until it ends; `insertRows` clears the list after each statement.
- **Reactor alignment.** r2dbc-pool declares an older reactor-pool than the reactor-core Astrolabe resolves, so `server/build.gradle.kts` imports the Reactor BOM (rationale: the `reactor-bom` comment in `libs.versions.toml`), and `:server:checkDependencyAlignment` fails when a reactor module resolves elsewhere.
- **A database that does not answer (ported from Toadie).** Each acquire validates with a round trip (`ValidationDepth.REMOTE`, `maxValidationTime`): a failing connection is invalidated, its slot returns at once and a new one is created within `maxCreateConnectionTime`; the TCP connect has its own bound (`connectTimeoutSeconds`). A frozen server fails a request within about 2 × `maxAcquireTimeSeconds`; an exchange already on the wire is bounded by the response deadline below.

Pinned by: `ConnectionPoolTest` (bounded concurrency, the acquire timeout and its ~2× deadline, disposal on `ApplicationStopped` and on a failed startup, the range checks), `DatabaseFreezeTest` (the acquire bounds against a frozen relay, the new keys), `checkDependencyAlignment`'s Reactor guard.

### Statement timeouts

**Use the transaction's `queryTimeout` and the pool's default of it, nothing else.** Exposed's R2DBC executor *requests* the transaction's `queryTimeout` (whole seconds, never null) from the driver before EVERY statement.

- **The pool's default.** `connectPooledDatabase(…, statementTimeoutSeconds)` hands `postgres.statementTimeoutSeconds` (15 s) to Exposed as `defaultQueryTimeout`, so every statement of a transaction without its own `queryTimeout` is limited, a lock wait included (`FOR UPDATE` on `plan_state`, a row lock, a unique-index wait). The parameter defaults to 0, so `sharedDatabaseForTests()` and a test's own pool have no limit; the harness boots the app with 60 s.
- **Why 15 s.** Above the longest measured wait (the 2,000-item Jira import apply holding the plan lock, about 2.1 s; `planning-model.md` "Measured figures"), under the browser's 30 s.
- **What it does not bound:** the wait for a pooled connection (`maxAcquireTimeSeconds`), a whole request (the limit is per statement), a frozen server (the response deadline below) and Flyway's JDBC connection.
- **A cancelled statement** (SQLSTATE `57014`) aborts its transaction, Exposed rolls it back and the connection stays valid: nothing written, no revision moved, no audit event. The request answers the `500` `urn:astrolabe:problem:database-timeout` (`plugins/ErrorHandling.kt`, `observability.md`).
- **Own budgets win.** A transaction that assigns a `queryTimeout` keeps it (the telemetry reads, 15..60 s by sample interval, the heavy storage reads 30 s, all clamped to `ownQueryTimeoutCapSeconds`; "Telemetry (V9)"). An explicit `queryTimeout = 0` would switch the pool's limit OFF for that transaction, so the two `sync` readers that take a budget (`pollRowsOf`, `SyncRunService.recentRuns`; default 0) assign it only when positive: 0 there means the pool's own.

**The per-connection cache** (`infra/db/StatementTimeoutCache.kt`). r2dbc-postgresql answers each request with its own `SET STATEMENT_TIMEOUT` query that Exposed awaits (a large share of all round trips), so `connectPooledDatabase` wraps the RAW connection factory (below the pool) in `StatementTimeoutCachingConnectionFactory`: each physical connection remembers the value the server last confirmed, and the driver call is *sent* only when the requested value differs.
No reset on release is needed: Exposed requests its value before every statement, so a budget never leaks to the next borrower.

- **The hazard.** PostgreSQL reverts a session-level `SET` issued inside a transaction when it rolls back, and a cancelled statement aborts its transaction; a naive cache would run the next query unbudgeted. The remembered value is therefore forgotten on every rollback (also to a savepoint), on a failed commit and on `setAutoCommit(true)`, and before a SET is sent; remembered only once it completed under an unchanged generation; kept across a successful commit.
- **Why nothing else may set it.** A `SET LOCAL statement_timeout` may stay in force for the rest of its transaction (the cache sends nothing matching its remembered value), and a session-level `SET`, `set_config(…, false)`, `RESET` or `DISCARD` desyncs the cache from the backend.
- Assumption: one client connection is one server session (a transaction-mode PgBouncer would break the cache; none today).

Pinned by: `StatementTimeoutCacheTest` (convergence, the rolled-back SET, the aborted-transaction canary, a budget enforced again after a cancel), `ConnectionPoolTest` (the default, a cancelled statement and the surviving connection, the range check), `StatementTimeoutAnswerTest` (a view and a save cut by a lock held in a second session, the own-budget rules).

### Pool hygiene

Two defences against a backend left holding its transaction, both on every pooled connection (built in `connectPooledDatabase`, so the test pool has them too), and one against a pooled connection pinning a finished request.

- **`infra/db/LeakedSocketGuard.kt`.** r2dbc-postgresql up to 1.1.3 never closed the socket after a protocol-level connection error ("Response queue is full"); the backend then kept its transaction and locks for the life of the process (`idle in transaction`, or `active` in `ClientWrite`, which no server timeout ends). A decorator on the RAW factory (below the pool, beside the statement-timeout cache) disposes the netty channel after the driver's close when the client is closed but the channel is open; the pool's release validation (`LOCAL`) then destroys such a connection.
  It reads two private driver fields by reflection. 1.1.4 fixed the leak (#759), so the guard can be deleted; `LeakedSocketGuardTest` pins the fields AND the driver's own close (red = the leak is back).
- **`idle_in_transaction_session_timeout`**, sent as a startup parameter (`postgres.pool.idleInTransactionTimeoutSeconds`, default 300; an operator's own `options=` key in the URL wins): the server ends any pooled session idle inside a transaction for longer, the backstop for a client that stopped talking with a transaction open. A different setting from the statement timeout, so the "only `queryTimeout`" rule stands. `LeakedSocketGuardTest` pins both.
- **A pooled connection must not pin the frame that created it.** reactor-netty keeps the subscriber chain of the `create()` that opened a channel on the channel for its whole life; through r2dbc-pool and Exposed's `awaitOne` that chain reached the continuation of the coroutine that triggered the creation, so a finished request's frame stayed reachable for minutes.
  `infra/db/DetachingConnectionFactory.kt` ends the chain at a bridge: it subscribes to the real `create()` with a `DetachingBridge`, forwards the one connection, error or completion to the pool and DROPS the pool's subscriber, and offers the driver an EMPTY Reactor context. It is the OUTERMOST decorator of the raw factory (a connection it closes reaches the socket guard), honours demand, delivers once and CLOSES a connection nobody owns.

Pinned by: `PooledConnectionPinTest` (weak references on a fresh pool: a 16 MiB array held across the query must be collectable while the connection idles; callers run on `Dispatchers.IO`, since a query on the `runBlocking` thread keeps a stale reference on its own stack), `DetachingConnectionFactoryTest` (the contract without a database).

### Response deadline: every exchange below the pool

Ported from Toadie (`infra/db/ResponseDeadline.kt`, its tests, its boot invariant). Read it when touching them or upgrading r2dbc-pool, r2dbc-postgresql, r2dbc-spi or Exposed.

- **What.** The driver has no read timeout and a frozen server's kernel keeps ACKing, so `ResponseDeadlineConnection` (below the pool, outside the statement-timeout cache) bounds each Mono exchange (begin, commit, rollback, savepoints, session settings, `validate(REMOTE)`) as a whole and each stream (`execute()`, every `Result` read) per gap between signals; not `close()` or `validate(LOCAL)`.
- **Boot invariant** (startup fails naming the keys): `responseTimeoutSeconds` is 0 (off: the connection comes back unwrapped) or above a NON-ZERO `statementTimeoutSeconds` AND above `ownQueryTimeoutCapSeconds` (the ceiling of every self-assigned `queryTimeout`; telemetry clamps to it, `TelemetryConfigTest`), so PostgreSQL's own 57014 arrives first and a healthy statement is never discarded.
- **A timeout poisons the connection** (its protocol state is unknown): `validate` answers false, so the pool's release invalidates it and frees the slot while the server is still frozen; later exchanges fail with `DatabaseResponseTimeoutException` (SQLSTATE `08006`, never 57014). One WARN per discarded connection. A timed-out COMMIT is IN DOUBT.
- **The answer.** `plugins/ErrorHandling.kt` (`isDatabaseTimeout`) renders it like a 57014: the typed `500` `database-timeout`, one WARN, no audit (on a write the deadline leaves the commit IN DOUBT, `observability.md`). A failure BEFORE the exchange (acquire, validation, create) is the pool's own exception, the untyped `500`.

Pinned by: `ResponseDeadlineConnectionTest` (a fake connection), `DatabaseFreezeTest` (a `FreezableRelay` before the shared container: in-flight statements and commits fail within the deadline and free their slot while frozen).

## Cross-feature table reads and writes

A feature service MAY query, or WRITE, another feature's Exposed table objects directly when the operation must run **inside its own transaction** (a join, an atomic snapshot, a soft delete that must also close a dependent row; nested `suspendTransaction` calls on one database reuse the enclosing one). Route handlers never touch tables.

*Owner* is the service whose Exposed object declares the table (a cell or a note may write the object bare: `Projects`, `Programs`, `WorkStreams`, `RoadmapEntries`, `People`, `Teams`); `Bindings`, `Connections` and `Acknowledgements` are the section connector's own object. *Also read by* and *Also written by* name every other service touching it, in or outside its package (a bare package name means every service of that package that needs it; the owner's `###` below holds the reasons, locks and order);
  a write through the owner's exported function (`deleteCapacityPeriodsOf`, `removeFromRanking`, …) counts as the caller's. *Protocol* names the `###` with the notes.

### The matrix: accounts, teams and the plan

| Table | Owner | Also read by | Also written by | Protocol |
|---|---|---|---|---|
| `users` | `users/UserService` | `auth/` (`TokenBlocklistService`, `PasswordResetService`), `people/`, `teams/`, `planning/`, `jira/`, `flow/CapacityAcknowledgeService`, `plugins/Health.kt` | `auth/PasswordResetService` (`updatePasswordInTransaction`) | users and auth |
| `user_disabled_features` | `users/UserService` | none | none | users and auth |
| `user_permissions` | `users/UserService` | none (guards call `UserService.hasPermission`) | none | users and auth |
| `revoked_tokens` | `auth/TokenBlocklistService` | none (`plugins/Security.kt` asks `accessVerdict`) | none | users and auth |
| `password_reset_tokens` | `auth/PasswordResetService` | none | none | users and auth |
| `people` | `people/PersonService` | `users/UserService` (`linkedPersonIds`), `teams/`, `planning/`, `flow/CapacityAcknowledgeService`, `jira/` | `users/UserRoutes` (`PersonService.create`) | people, teams, planning plan |
| `teams` | `teams/TeamService` | `people/`, `planning/`, `jira/`, `flow/` | none | teams, planning plan, flow, jira |
| `team_capacity_periods` | `teams/TeamCapacityService` | `planning/`, `teams/CapacityPoolService` (the usage count), `flow/CapacityImportService`, `flow/CapacityDeviationService` | `teams/TeamService` (`deleteCapacityPeriodsOf`), `flow/` (`applyImport` only) | teams |
| `capacity_pools` | `teams/CapacityPoolService` | `planning/` (`projects.pool_id` and `milestones.pool_id` name it; `BaselineRows.capacityPoolNames` reads the names, deleted pools included, for the baseline capacity blocks) | none (every registry write is `teams/`'s own) | capacity pools |
| `plan_state` | `planning/PlanState.kt` | every `planning/` view, `ScheduleProposalService`, `CrossTeamProposalService`, `SavedProposalService`, `jira/DeviationViewService`, `jira/JiraImportService` | `jira/JiraImportService.apply`; every `planning/` plan write | planning plan |
| `work_streams` | `planning/WorkStreamService` | `planning/`, `jira/`, `people/` (`ownsActivePlanNode`) | none | planning plan |
| `programs` | `planning/ProgramService` | `WorkStreamService`, `planning/`, `jira/`, `people/` | `jira/` (`insertProgramRow`) | planning plan, jira |
| `projects` | `planning/ProjectService` | `ProgramService`, `planning/`, `teams/CapacityPoolService` (`capacityPoolPlanUsage`), `jira/`, `people/` | `jira/` (`insertProjectRow`) | planning plan, jira |
| `milestones` | `planning/MilestoneService` | `planning/`, `teams/TeamService` (`hasActiveMilestones`), `teams/CapacityPoolService` (`capacityPoolPlanUsage`), `jira/` | `ProjectService` (`deleteMilestonesOf`), `TeamScheduleService` (`writeSchedules`), `jira/` (`insertMilestoneRow`, `writeSchedules`), `planning/OutlineApply.kt` (`applyOutlineWrite`: `insertMilestoneRow`, name and estimate only) | planning plan, jira |
| `dependencies` | `planning/DependencyService` | the timeline views, the dependency list, the three proposal services, `TeamScheduleService`, `BaselineService` | `MilestoneService`, `ProjectService` (`deleteDependenciesOf`) | planning plan |
| `roadmap_entries` | `planning/RoadmapService` | the roadmap, programs, team and home views, the three proposal services, `BaselineService` | `ProjectService` (`removeFromRanking`) | planning plan |
| `team_milestone_orders`, `team_order_state` | `planning/TeamOrderService` | `TeamViewService`, the three proposal services, `TeamScheduleService` | `MilestoneService` (`removeFromTeamOrder`), `ProjectService` (`removeFromTeamOrders`): `team_milestone_orders` only | planning plan |
| `work_stream_orders`, `program_orders`, `program_order_state` | `planning/PlanOrderService` | `PlanViewService`, `ProgramsViewService` | `WorkStreamService` (`removeFromWorkStreamOrder`), `ProgramService` (`removeFromProgramOrder`, on delete and move): the two position tables only | planning plan |
| `public_holidays` | `planning/PublicHolidayService` | `planning/`, `jira/` (`DeviationViewService`, `JiraImportService`), `flow/` (`CapacityImportService`, `CapacityDeviationService`), all through `loadWorkingCalendar()` | none | planning views |
| `saved_schedule_proposals` | `planning/SavedProposalService` | none | none (not plan state: no plan write, no lock but its own table lock) | planning proposals and baselines |
| `baselines` and its four frozen row tables | `planning/BaselineService` | the timeline views with `?baseline=N` (`BaselineRows.kt`, `BaselineCaptures.kt`), `BaselineViewService` | none (frozen: the V20 and V33 triggers refuse any change) | planning views, planning proposals and baselines |
| `project_outlines`, `outline_versions` | `planning/OutlineService` | none | none (a draft save is not plan state: no plan lock; the apply is a plan write that inserts the version and relinks the draft; the versions are frozen by the V38 triggers) | `outlines.md` |

### The matrix: integrations and telemetry

| Table | Owner | Also read by | Also written by | Protocol |
|---|---|---|---|---|
| `jira_connections` | `jira/JiraConnectionService` (with `JiraMappingStore`, `JiraTestRecorder`; `JiraIssueStore` writes `census_at`) | `jira/`, `sync/ConnectionRegistry.kt` (`ConnectionColumns` only), `telemetry/` (`Connector.connections()`) | none; the boot backfill re-wraps `api_token` through the service's own `EncryptedAtRest` | jira |
| `jira_bindings` | `jira/JiraBindingService` | `jira/`, `planning/` views through `ExternalFlagSource` (`jira/JiraFlagSource`) | `JiraConnectionService.delete`, `JiraRunStore` (`writeObservations`, `recordProbe`, `marked_as_deleted`), `JiraImportApply` (`insertBoundLocked`) | jira |
| `jira_deviation_acknowledgements` | `jira/JiraAcknowledgeService` | `jira/` (`Acknowledgements.storedOf`), `planning/` through `ExternalFlagSource` | the service's `acknowledge`, `unacknowledge` | jira |
| `jira_observations` | `jira/` (`JiraObservations.kt`; `JiraBindingService` writes the first row) | `jira/`, `planning/` through `ExternalFlagSource` | `JiraRunStore` (`upsertRows`, `markGone`, `clearGone`, `recordProbe`), `JiraBindingService.insertBoundLocked` | jira |
| `jira_issues` | `jira/JiraIssueStore` | `jira/DeviationCoverageRows.kt`, `jira/JiraCoverage.kt`, the run's census | `JiraConnectionService.delete`, the run's census (`JiraCensus.kt`) | jira |
| `sync_runs` | `sync/SyncRunService` | `jira/`, `flow/` (derived `status`), `jira/JiraCoverage.kt`, `sync/` (the scheduler), `telemetry/` (`TelemetrySync`) | `JiraConnectionService.delete`, `FlowConnectionService.delete` (`deleteForConnectionInTransaction`) | sync |
| `flow_connections` | `flow/FlowConnectionService` (`FlowMirrorStore` writes `teams_at`) | `flow/`, `sync/ConnectionRegistry.kt` (`ConnectionColumns` only), `telemetry/` | none; the boot backfill re-wraps `api_token` | flow |
| `flow_teams`, `flow_sprints`, `flow_members` | `flow/FlowMirrorStore` | `flow/` (through `teamSprintsOf`), `planning/` through `ExternalFlagSource` (`flow/FlowFlagSource`) | `FlowConnectionService.delete` | flow |
| `flow_team_bindings` | `flow/FlowTeamBindingService` | `flow/`, `planning/` through `ExternalFlagSource` | `FlowConnectionService.delete` | flow |
| `flow_capacity_acknowledgements` | `flow/CapacityAcknowledgeService` | `flow/CapacityDeviationService`, `planning/` through `ExternalFlagSource` | the service's own writers, the run's prune (`pruneConnectionInTransaction`), `FlowConnectionService.delete` (`deleteForConnectionInTransaction`) | flow |
| `ops.telemetry_processes`, `ops.telemetry_samples` | `telemetry/TelemetryStore` | `telemetry/` (the ADMIN read API), `StorageCollectors.kt` (catalogs only) | none | telemetry |

### Users and auth

Files: `users/UserService.kt` (with `users/UserGrants.kt`: the feature and permission tables; `users/UserAdminGuard.kt`: the guarded update and delete, the admin count and its lock), `auth/TokenBlocklistService.kt`, `auth/PasswordResetService.kt`, `plugins/Health.kt`.

- `auth/TokenBlocklistService.accessVerdict` (the per-request access-token check of `plugins/Security.kt`) READS `UserService.Users` (`role`, `credential_revision`, `marked_as_deleted`, by primary key) and its own `revoked_tokens` (an `EXISTS` on the `jti`) in ONE uncached statement per authenticated request, writing nothing.
- `auth/PasswordResetService` READS `Users` (the `active()` / `credential_revision` / `email` predicate of a grant's liveness, and `FOR NO KEY UPDATE` on the user row, `lockUser`) and WRITES `users.password_hash`, `password_changed_at` and `credential_revision` through `updatePasswordInTransaction`, in the transaction that consumes the grant.
- `plugins/Health.kt` (`GET /api/v1/ready`) READS `Users` (`id`, `LIMIT 1`): a bounded round trip proving the database answers; it writes and returns no row.
- Other readers of `users`: `people/` (the active-login check, the login's email), `teams/` (`isActiveManager` and its twins join it), `planning/` (`creatorsOf`, which `jira/` and `flow/CapacityAcknowledgeService` use for the acknowledging login's name).
- `flow_capacity_acknowledgements.ack_by_user_id`, `jira_deviation_acknowledgements.ack_by_user_id`, `sync_runs.requested_by_user_id` the bindings' `created_by_user_id` and `saved_schedule_proposals.created_by_user_id` reference `users` (no `ON DELETE`: users are only soft-deleted).
- **User-row locks (`FOR NO KEY UPDATE`, `lockActiveForWrite`).** `UserService.setSsoIdentity`, `UserGrants.replaceDisabledFeatures` and `UserAdminGuard.update` (for a write to ADMIN) each lock the one active user row first, so a link, a feature replace and a promotion on one account serialize (the promotion then clears a binding that won the race). Order: that row, then the active-admin rows (`lockedActiveAdminCount`), never the reverse.
- A soft-deleted user KEEPS `sso_issuer`/`sso_subject` (the partial `uq_users_sso_identity` ignores deleted rows, so the identity can be linked again); a future user RESTORE must re-check that index (and clear or refuse the binding) before reactivating the row, like the people link below.
- `UserService.hasPermission` reads `user_permissions` per call, never cached and never a token claim (`authorization.md`).
- `UserService.list` and `read` read `people` back (`UserPersonLinks.kt` `linkedPersonIds`: `user_id` and `id` of the ACTIVE person per login, batched) unlocked, for `UserResponse.personId`.

### People

Files: `people/PersonService.kt`.

- `PersonService` reads `UserService.Users` (the linked login: the active-user check on create AND update, the login's email on read and list through ACTIVE users) and `TeamService.Teams` (the delete 409 while the person manages an ACTIVE team). `planning/OwnerChains.kt`'s `ownsActivePlanNode` extends the delete refusal to an ACTIVE work stream, program or project the person owns.
- `people.user_id` has no `ON DELETE` rule: users are only soft-deleted and the link stays INERT while the user is deleted (a deleted login never passes the access verdict). A future hard purge of users must clear it first; a future user RESTORE must re-audit the link (the partial unique index refuses a clash if the person was re-linked meanwhile). A PUT from the SPA carries `userId: null` for an inert link, so a UI rename clears a link to a soft-deleted login.
- `users/UserRoutes` writes `people` ONLY through `PersonService.create`, inside `UserService.create`'s transaction (`POST /users` with `alsoCreatePerson`): the user row, the MFA row, then the person row. No row lock, no `plan_state` (the new user row is the transaction's own, so the person's FK check waits on nothing); any failure, an email clash on the person side included, rolls back both.
- **Who locks the person row.** A writer that records the caller or an owner takes the person row `FOR SHARE`, conflicting with `PersonService.delete`'s `FOR NO KEY UPDATE`: `planning/` plan writes (`requireActiveOwner`), `teams/` (the manager check), and `jira/` bind, unbind, import and acknowledge (and the planning routes) through `PersonService.lockedActivePersonIdOf`; `planning/` and `jira/` also read it unlocked through `activePersonIdOf`.

### Teams

Files: `teams/TeamService.kt`, `teams/TeamCapacityService.kt`, `teams/TeamCapacityImportStore.kt` (the import's reads and writes behind the service's delegates), `teams/TeamCapacityListeners.kt`.

- `TeamService` reads `PersonService.People` for the manager: the active manager's name (one batched lookup per page); the manager id check on create AND update, which locks the person row `FOR SHARE` (a racing delete either commits first and the assignment is a 400, or waits, sees the team and answers 409); and `isActiveManager`'s `Teams` ⋈ `People` ⋈ `Users` join (the team-manager guard: an ACTIVE team, an ACTIVE person whose `user_id` is the caller, that user ACTIVE).
  `teams.manager_person_id` has no `ON DELETE` rule: `PersonService.delete` refuses (409) while an ACTIVE team names the person.
- `TeamService.activeManagedTeamIds(userId)` (the `can.schedule` flags) is `isActiveManager`'s join without the team id: a plain read, no lock.
- `TeamCapacityService` owns `team_capacity_periods` and reads and locks `TeamService.Teams`. Every write: the capacity-write listeners lock their rows for the team first (`flow/`'s binding row), then `Teams.lockActiveForWrite(teamId)` (`FOR NO KEY UPDATE`), then `TeamService.lockedIsActiveManager` (`FOR SHARE OF teams, people`, the guard's second run), then the writes. No plan lock. Reads join `Teams` for `active()`.
- `TeamService.delete` WRITES `team_capacity_periods` through `deleteCapacityPeriodsOf` (the team's ACTIVE periods soft-deleted in its locked transaction, after the milestone 409; the count goes to `team.deleted`); `team_id` has no `ON DELETE` rule (teams are only soft-deleted).
- `ck_team_capacity_periods_wip` (`wip_limit` NULL or 1..99) and `ck_team_capacity_periods_md` (`>= 0`) back the validator up; the unique index also serves the per-team reads (`TeamCapacityLifecycleTest`).
- **Provenance columns.** `source` (`MANUAL` or `FLOW`, `ck_team_capacity_periods_source`; Kotlin `capacitySource`, since Exposed's `Table.source` is taken), `flow_sprint_id`, `flow_sprint_name`. `create` writes `MANUAL`; `update` (the PUT) always leaves the period `MANUAL`, sprint columns cleared, even with equal figures (`CapacityUpdateOutcome.sourceBefore`; `planning-model.md` "Team capacity periods").
  `planning/TeamViewRows.kt`, `TeamLoadRows.kt` and `BaselineCaptures.kt` (`activeCapacityPeriodsOfActiveTeams`) read the periods through `teams/TeamCapacityRows.kt` (`activeCapacityPeriods`, the one ordered ACTIVE query; `toCapacityPeriodResponse`, the one row-to-wire mapping).
- **`applyImport` is the ONLY writer of `source = 'FLOW'` rows** and the only way `flow/` writes `team_capacity_periods` (`teams/` names no `flow/` type: it takes the guard and a `decide` lambda that `flow/` fills with its kernel's answer).
  ONE transaction (steps and per-item checks: `flow-sync.md` "The apply"): the listeners' locks (the team's binding row), `Teams.lockActiveForWrite` (gone = 404), the guard's second run (a manager cleared meanwhile: 403, nothing written), the team's ACTIVE periods read under the lock, `decide`, then removals, updates and creates (deletes first: a freed date can be taken again); a create takes the pool rows of the split it inherits. No plan lock or revision: capacity is team data.
- **A MANUAL period is never written, twice over.** `requireOnlyFlowPeriodsChanged` checks every update and delete against the rows read under the lock (FLOW, this team, each period once; every new date free among those that remain) and aborts with an `IllegalStateException` (a bug: a 500, nothing written); and every `UPDATE`'s own `WHERE` adds `source = 'FLOW'` and checks the row count.
- **No wait cycle through the apply.** It takes the capacity-write order below and nothing more (no connection row, no mirror or binding row written), so `FlowMirrorStore.replace` and a bind (connection row, its team's binding rows, then the team row `FOR SHARE`) cannot close a cycle with it, and its holders wait on nothing it holds.
  The mirror is read in ONE statement (`FlowMirrorStore.teamSprintsOf`), so "absent from the mirror" and "its sprints" are one snapshot.
- **The connector seam** (`teams/TeamCapacityListeners.kt`; the prune it carries: `flow-sync.md` "The capacity write's prune"). `CapacityWriteListeners` (published empty by `configureDatabase`, filled by `configureFlow`) holds the `CapacityWriteListener`s `TeamCapacityService` calls INSIDE every write's transaction: `lockBeforeTeam(teamId)` BEFORE `Teams.lockActiveForWrite` (the connector takes its own rows for the team first, then the team, never the reverse;
  it answers the ids it locked) and `settle(teamId, locked, trail)` after the write's last statement, only for a write that changed a period; the connector prunes ONLY what it locked and locks nothing new. A failure in either aborts the write; what waits for the commit (the audit line) goes on the caller's `CapacityWriteTrail`.
- **The one global lock order of the capacity writes:** the connection row, the binding row, the team row, the manager and person rows, the acknowledgement rows; a create, a full PUT that sends `pools`, a split write or the import's creates also takes the pool rows `FOR SHARE` ("Capacity pools": pool locks wait on nothing else, so their place is free). The one listener is `CapacityAcknowledgeService`'s `lockBindingsBeforeCapacityWrite` / `pruneInCapacityWrite` ("Flow", below).

### Capacity pools

Files: `teams/CapacityPoolService.kt` (the registry, `requireActivePools`), `planning/PoolUsage.kt`; the feature: `capacity-pools.md`.

- **A registry write** (create, update, move the default, delete) first locks EVERY active pool row, ascending id, `FOR NO KEY UPDATE`, then reads and writes plainly. **A write that names a pool** (a project's pool, a milestone's override, a capacity split) or needs the DEFAULT takes the rows `FOR SHARE` through `requireActivePools(ids, includeDefault)`, in ascending id, inside its own transaction (unknown or deleted = 400). The two conflict, so a delete counts the usage only after every such write has committed, and a later one is a 400.
- **The default is never taken from the SQL `DEFAULT`:** it takes only the FK's `KEY SHARE`, which the registry lock does not conflict with, and a split has no FK. A project create and the Jira import's projects call `lockedDefaultPoolId()` and pass the id to their insert; a period create and the Flow import's creates name their inherited pools and the default in ONE call. The SQL `DEFAULT` is only the rollback and raw-`INSERT` fallback.
- **The deadlock rule.** A registry writer holds every active pool ascending and waits on no other lock, so a cycle can only run through pool rows: a transaction names ALL its pools in ONE `requireActivePools` call (its ids plus the default) or, across calls, only ascending ids. Where in a write the pool rows are taken is free.
- **Usage** is counted by plain reads in the delete's transaction: ACTIVE `projects.pool_id` and `milestones.pool_id` through `planning/`'s `capacityPoolPlanUsage` (the `hasActiveMilestones` precedent), ACTIVE periods by decoding `pool_split` in Kotlin (a positive share). No FK reaches a split's JSON keys, so this count and `requireActivePools` are the only guards.
- **No plan lock, no revision** for the registry; a project's pool and a milestone's override are plan fields and bump once with their write.

### Planning plan: nodes, milestones and dependencies

Files: `planning/{WorkStream,Program,Project,Milestone,Dependency,Roadmap}Service.kt`, `OwnerChains.kt`, `PlanNodeInserts.kt`. Every plan write here runs in `withPlanWrite`: one lock, one bump, so the node services take no per-row locks on their own node rows (owner and team rows are locked `FOR SHARE`, below).

- **Nodes.** The node services read `PersonService.People`: `OwnerChains.kt`'s `ownerNames` (one batched lookup per read, no `active()` filter: an active node's owner is active) and `requireActiveOwner` (the owner of a node being written must be ACTIVE, else 400).
  It locks the person row `FOR SHARE` against `PersonService.delete`'s `FOR NO KEY UPDATE`, so a racing delete either commits first (the write is a 400) or waits and then answers 409, never leaving an active node owned by a deleted person (`planning-model.md` "The lock protocol"; `PlanStateTest` pins both halves).
- The services read each other's tables inside the feature: a delete counts the ACTIVE children and the chain lookups join all three. `work_streams`, `programs` and `projects` hold `owner_person_id → people(id)` with no `ON DELETE` rule: `PersonService.delete` refuses (409) while an ACTIVE node names the person.
- `PlanViewService` reads the three tables (and `people` names) in one `SNAPSHOT` transaction, the revision first (`PlanViewSnapshotTest` pins that a write committing between its selects cannot tear the tree).
- **Roadmap.** `RoadmapService` reads `Projects`, `Programs`, `WorkStreams` (the view's names, the active-id check of a ranking write) and `People`; it owns `roadmap_entries`, and `ProjectService.delete` WRITES it through `removeFromRanking` (same package and locked transaction; no other feature touches the table).
- **Milestones.** `MilestoneService` reads and joins the project chain (`milestoneChain`, `OwnerChains.kt`) and reads and locks `TeamService.Teams`: `requireActiveTeam` (the team of a milestone being created or changed must be ACTIVE, else 400) locks the team row `FOR SHARE`, which conflicts with `TeamService.delete`'s `lockActiveForWrite` (`FOR NO KEY UPDATE`):
  a racing delete either commits first (the write is a 400) or waits, counts the milestone and answers 409, never leaving an active milestone on a deleted team (`TeamTest` pins both halves).
- `TeamService.delete` READS `Milestones` through `hasActiveMilestones` (the 409 "Team still has milestones": ACTIVE rows only, counted under the team row lock). `ProjectService.delete` WRITES `Milestones` through `deleteMilestonesOf` (the project's ACTIVE milestones soft-deleted in the same plan-locked transaction; the count goes to the `project.deleted` audit). `milestones.project_id` and `team_id` have no `ON DELETE` rule: both are only soft-deleted.
- **`TeamService.lockedIsActiveManager`** (the schedule PUT's re-guard under the plan lock) is `isActiveManager`'s join with `FOR SHARE OF teams, people`, built as Exposed's `ForUpdateOption.PostgreSQL.ForShare(null, Teams, People)`, NOT the parameterless `ForShare` companion (which locks every joined row, the USER row included, queueing a drag behind a password reset). A manager change (`TeamService.update`, `FOR NO KEY UPDATE`) or a re-link or delete of the manager's person either commits first (403 under the lock, no bump) or waits.
  `FOR SHARE` is refused with an aggregate, so the twin reads rows, never `count()`.
- `PlanNodeInserts.kt` holds the three plan-node inserts and `requireActiveTeam`; they run inside the caller's `withPlanWrite` transaction, shared by the three `create`s and the Jira import's apply.
- **Dependencies.** `DependencyService` reads `Milestones`, `Projects`, `Programs`, `WorkStreams` and `Teams` under the plan lock on a write: `dependencyChain` (the SUCCESSOR's project chain), `isActiveEndpoint`, `resolveEndpoints` (a milestone's name, project and team, a project's name and DERIVED span over its scheduled ACTIVE milestones; names read WITHOUT an `active()` filter, being active) and `loadTimePointGraph` (every active milestone's `(id, project_id)` and every active dependency: the cycle check's input).
- `MilestoneService.delete` and `ProjectService.delete` WRITE `Dependencies` through `deleteDependenciesOf` (the ACTIVE links with either end at the milestone, or at the project and its milestones, soft-deleted in the same plan-locked transaction; the counts go to the `milestone.deleted` and `project.deleted` audits; `activeMilestoneIdsOf` supplies the project's milestone ids first). `dependencies` holds four nullable FKs to `milestones` and `projects` with no `ON DELETE` rule: both are only soft-deleted.
- `PublicHolidayService` WRITES only its own table (hard delete), only inside `withPlanWrite` (so it locks and bumps like every plan write); it reads no other feature's table.

### Planning plan: orders, schedules and lists

Files: `planning/TeamOrderService.kt`, `TeamScheduleService.kt`, `MilestoneScheduleWrite.kt`.

- **Team order.** `TeamOrderService` owns `team_milestone_orders` and `team_order_state`, reads `MilestoneService.Milestones` (the ids of a write must be ACTIVE milestones OF the team, `requireMilestonesOfTeam`) and locks `TeamService.Teams` (`lockActiveTeam`: the active team row `FOR SHARE` for every caller, ADMIN included, conflicting with `TeamService.delete`'s `FOR NO KEY UPDATE`).
  The caller's route guard reaches `TeamService.lockedIsActiveManager` inside the plan lock: **plan lock first, then the team row**, the order the schedule PUT already uses (capacity writes take the team row alone, so no cycle).
- `MilestoneService.update` (a team change), `MilestoneService.delete` and `ProjectService.delete` WRITE `team_milestone_orders` through `removeFromTeamOrder` and `removeFromTeamOrders` (same package and plan-locked transaction: the row is hard-deleted and the positions above renumbered; a removal does NOT touch `team_order_state`). Nothing else writes either table (the roadmap's `replaceRanking` and `removeFromRanking` touch `roadmap_entries` only, which keeps a manager's override out of reach of a rank change).
- The foreign keys of both order tables (to `milestones` and `teams`) have no `ON DELETE` rule (both are only soft-deleted; a team delete is refused while an ACTIVE milestone names it, and a removal hook has already emptied the soft-deleted milestones' rows). The unique constraint's index also serves the per-team reads: no separate `team_id` index.
- **Schedules.** `TeamScheduleService` (`POST /teams/{id}/milestone-schedules` and `acceptRun`, `POST /schedule-proposals/accept`) WRITES `Milestones` (`start_date`, `end_date`, `schedule_revision`, `updated_at` and `pinned`: the null pair clears the pin in the same statement), the second writer of those columns beside `MilestoneService.schedule`; the Jira import's apply is the third.
  It runs under `withPlanWrite`, with the team row locked `FOR SHARE` (`lockActiveTeam`) and the manager guard re-run (`lockedIsActiveManager`) inside the plan lock (plan lock first).
- It READS `Milestones` (the batch's ids: stored team, span and `schedule_revision`, ACTIVE rows only, ONE query) and `PublicHolidayService.PublicHolidays` (`loadWorkingCalendar`, under the lock like the single PUT). With a request `scopeHash` it also READS, under the lock, every table the auto-proposal reads (`loadScheduleSnapshot`: the team's milestones with their project and rank, `team_milestone_orders`, `CapacityPeriods`, every active milestone and link;
  the proposal's loader, so the two fingerprints are one function over one row shape) plus one `LIMIT 1` sweep of the team's milestones with `schedule_revision` above `expectedRevision` that the batch does not name. "Active" is `milestoneChain`'s (the milestone and its project, program and work stream).
- Accepted items are written by multi-row `UPDATE … FROM (VALUES …)` statements (`MilestoneScheduleWrite.kt`: typed `::int`/`::date` columns so null pairs bind, chunked like `MultiRowInsert.kt`); a skipped item writes nothing, and no order row is touched.
- **The batch accept of a cross-team run** (`acceptRun`, ONE bump) takes `lockActiveTeam` and the locked manager guard for EVERY run team in ascending id order, reads the teams' CURRENT names (`activeTeamNames`, after the rows are locked `FOR SHARE`, so a rename has committed first or waits), rebuilds the same `loadCrossTeamSnapshot`, compares `CrossTeamSnapshot.scopeHash` with the request's, adds one `LIMIT 1` sweep of the milestones of ANY run team that the accept does not name with `schedule_revision` above `expectedRevision` (fixed ones included), and writes the items through
  `writeSchedules`.
- **The picker lists.** `ProjectService.list` reads `Projects` ⋈ `Programs` ⋈ `WorkStreams` (all three `active()`) and `People` via `ownerNames`; `MilestoneService.list` reads `Milestones` ⋈ `Projects` ⋈ `Programs` ⋈ `WorkStreams` (all four `active()`) and `Teams` (`teamName`, no `active()` filter). One read transaction per list, count + rows on one predicate; no lock, no revision.

### Planning views

Files: `planning/{ProjectView,TeamView,RoadmapView,ProgramsView,HomeView,TeamLoadView,DependencyListView,BaselineView}Service.kt`, `RoadmapViewRows.kt`, `OwnerChains.kt`.

- **The shared protocol.** Each view is ONE `READ ONLY REPEATABLE READ` snapshot (`suspendTransaction(database, IsolationLevel.REPEATABLE_READ, readOnly = true)`, the `SNAPSHOT` constant) that reads the revision FIRST (`readPlanRevision()`; the roadmap reads `readRankingRevision`), takes no lock and
  writes nothing, so the revision, milestones, links, external ends, chains and calendar are one snapshot. Paged lists use `infra.paging.pagedRead`,
  also `READ ONLY REPEATABLE READ` (API-LIST-001). Nothing is cached across requests.
- **The calendar.** The views and `MilestoneService.schedule` READ `PublicHolidayService.PublicHolidays` (the whole dictionary, one `SELECT` of `holiday_date, name`) through `loadWorkingCalendar()`, which runs INSIDE the caller's own transaction: right after `readPlanRevision()` in a view's snapshot, under the plan lock in the schedule write. Never from a route: the calendar is a per-request parameter of the pure kernels.
- **Chains.** `projectChainRow` (`OwnerChains.kt`) is the ONE project-chain join with its active predicate (it joins `People` for the owner name); `projectChains(ids)` is one batched join without the owner name, used for the chains of the projects holding the successors of a view's external links (`can.delete`). Names of an active milestone's team, project and ancestors are read WITHOUT an `active()` filter (they are active).
- **Per view.** The project and team views read their chain, milestones ⋈ teams, links (`linksTouching`, shared with the delete cascade; `viewDependencies` for the team) and, through `resolveEndpoints`, the external ends; the team view also reads `TeamMilestoneOrders` and `TeamOrderState` (`positionsOf`, `orderRevisionOf`: positions looked up FROM the team's active milestones, not by iterating the order table) and its ACTIVE `CapacityPeriods`.
  The roadmap view (loaders `RoadmapViewRows.kt`, shared with the programs view) reads the project chains, `RoadmapEntries`, every ACTIVE milestone ⋈ `Teams` and every ACTIVE link, resolved to projects in memory by the pure `RoadmapKernels` (the project and team views load them through `milestoneFacts`, `linkFacts` and `activeProjectNames`).
  The programs view reads the same with the PLAN revision first, plus every `active()` `WorkStreams` and `Programs` row so empty ones are not lost.
- **Home** reads, beside the roadmap's rows, the active scheduled milestones, the ACTIVE `CapacityPeriods` of the teams with scheduled work, the ACTIVE `People` row linked to the token's user id and, for a caller with a person, the `Teams` it manages (no role branch). **Team load** reads the calendar, `Teams` LEFT-joined to `People` (no `active()` in the `WHERE` on the person: its deleted flag is read with the name and turned into a null name in Kotlin, since a `WHERE` would drop the team), `Milestones` twice and the ACTIVE periods.
  **The dependency list** reads the calendar, `milestoneFacts()` (`active()` on the milestone only), `linkFacts()` and `activeProjectNamesAndChains()` (`Projects` left-joined to `Programs` and `WorkStreams`: a project under a deleted program has a null chain). No external source; the statement counts are in `planning-model.md` "The home view", "The team-load view", "The dependencies view".
- **Baselines in a view.** With `?baseline=N`, the project, team, roadmap and programs views READ `BaselineService.Baselines` (the ACTIVE header), `BaselineProjects` and `BaselineMilestones` (the frozen rows), one indexed select each inside the view's own snapshot (the project view also `BaselineDependencies`, the team view `BaselineCapacityPeriods`), plus `Teams` for the names of the teams of removed rows and `Milestones` ⋈ `Teams` for the team a removed row of the team view moved to; a request without the parameter touches no baseline table.
  `BaselineViewService` (`GET /views/baseline/{id}`) reads the baseline tables (links and capacity only when the header counted them, and then the live `Dependencies` and `CapacityPeriods` too), `Users` and `People` for `createdBy`, the roadmap view's tables except `Dependencies` (`loadRoadmapSnapshot(withLinks = false)`) and `Milestones` again for the estimates; with `?against=N` it reads the second baseline's header and frozen rows and the calendar INSTEAD of that live snapshot. All read-only.
- **External flags.** The four timeline views (through `loadRoadmapSnapshot`; the baseline capture and comparison pass no source) and the home view read the Jira and Flow tables ONLY through the `ExternalFlagSource` seam declared in `planning/ExternalFlags.kt`, implemented by `jira/JiraFlagSource` and `flow/FlowFlagSource`, inside each view's own snapshot, after the calendar. `planning/` names no `jira` or `flow` type (`PackageBoundaryTest`); `infra/db/Database.kt` wires the composite source into the services (built after `DeviationViewService`). Reads only: no lock, write or revision.
- The Jira side reads the bindings ⋈ observations ⋈ connections and `DeviationViewService`'s own reads (the live bound nodes with their ancestors, the derived spans of bound projects, the parent issue's binding, the acknowledgements in one statement, `creatorsOf`); the scope (`DeviationScope`, with `levels`) pushes the requested node ids and levels into the bindings statement (an EMPTY id list names nothing, never "everything"; an unrestricted whole-plan ask reads project and milestone bindings only, not programs). The Flow side (the team view asks per team;
  the roadmap, programs and home views ask for every team at once through `teamsSprintsOf` and `activeBindingsWithTeams`) reads the connections, bindings, mirror, acknowledgements and periods of every bound team: one statement while no connection is enabled, at most five with one, whatever the number of teams.

Measured cost: `timeline.md` "Measured figures". Pinned by: `PackageBoundaryTest`.

### Planning proposals and baselines

Files: `planning/ScheduleProposalService.kt`, `CrossTeamProposalService.kt`, `SavedProposalService.kt`, `BaselineService.kt`, `BaselineRows.kt`.

- **`ScheduleProposalService`** (`POST /teams/{id}/schedule-proposal`) is a computation: ONE `READ ONLY REPEATABLE READ` snapshot, the plan revision first, no lock, nothing written or stored. It READS the team (`Teams`, name and `active()`), its milestone rows with their chain and rank (`teamMilestoneRows`), `positionsOf`, `teamCapacityRows`, every ACTIVE milestone (`milestoneFacts`: the other teams' dates are the fixed constraints), `linkFacts`, the calendar (right after the revision) and, through `resolveEndpoints`, the touched links' ends.
- **`CrossTeamProposalService`** (`POST /schedule-proposals`, `GET /schedule-proposals/teams`) is the same kind of reader for N teams: ONE snapshot, the revision FIRST. `loadCrossTeamSnapshot` reads the calendar, then per run team `teamMilestoneRows`, `positionsOf` and `teamCapacityRows`, and the plan-wide `milestoneFacts` and `linkFacts` ONCE (not per team); the run teams' names come from `Teams` (`active()`) in the same snapshot.
  The route's 404 half is `TeamService.activeNamesAmong` and its 403 half `TeamService.activeManagedTeamIds`, each in its own short transaction BEFORE the snapshot: a
  team deleted or a manager changed in that gap is covered by the snapshot's own 404 and by nothing being written. `GET /schedule-proposals/teams` pushes the
  active + caller-eligible predicate and case-insensitive name/id order into one `Teams` query, reads at most 1,001 rows, and returns 1,000 plus `truncated`. `check`
  (`POST /schedule-proposals/check`) reads the same snapshot and rows (it answers no revision, so `activeTeamNames` is its first statement), writes nothing and overlays
  the request's spans in memory.
  The accept is `TeamScheduleService.acceptRun` ("Planning plan: orders, schedules and lists").
- **`SavedProposalService`** (`/saved-schedule-proposals`, `scheduling.md` "Saved proposals") owns `saved_schedule_proposals` and writes nothing else. Its save is ONE read-write REPEATABLE READ transaction whose FIRST statement is `LOCK TABLE saved_schedule_proposals IN SHARE ROW EXCLUSIVE MODE` (a snapshot starts at the first query: a save that waited then reads what the one before it committed, and two never prune the same row, which REPEATABLE READ would fail as a serialization error;
  readers are not blocked, a delete waits one save). Then the route's manager guard again, the plan revision and the run's own readers (`loadCrossTeamSnapshot`, `milestoneFacts`, `linkFacts`, the proposal assembly), the insert and the prune. NO plan lock and no bump.
  It holds the table lock and, at the insert, `FOR KEY SHARE` on the saving user's row until commit (`created_by_user_id → users`, no `ON DELETE`); no writer of either holds what it waits for, so no cycle. A read is one read-only snapshot (the list never selects `document`, `check_document` or `selected`); the delete is two short transactions (the header read, then the delete). `creatorsOf` names the saver.
- **`BaselineService`** WRITES only its own tables: `baselines` (create, rename, the soft-delete flag), its four row tables (FROZEN: one multi-row `insertRows` each at create, never updated or deleted; the V20/V33 triggers refuse both). Only inside `withPlanWrite`: a baseline is the plan at ONE revision and every baseline write bumps the revision; the caller's guard (`requireRoadmapEditorOrAdmin`, the grant re-read through `UserService.hasPermission` in the same transaction) re-runs inside the lock.
- `create` READS, under the lock, everything the roadmap view reads through `loadRoadmapSnapshot` (links and calendar included) plus `baselineMilestoneFacts` (the active milestones with name and estimate) and `liveCapacityCaptures` (the active periods of the active teams); the response reads ACTIVE `Users` and `People` for `createdBy`. The frozen rows hold NO foreign key to a live row (only `baseline_id`; `baselines.created_by_user_id → users(id)` is the header's). The read loaders (`BaselineRows.kt`, `BaselineCaptures.kt`) are the views' own, after `readPlanRevision()`.

### Jira

Files: `jira/Jira{ConnectionService,MappingStore,TestRecorder,IssueStore,BindingService,AcknowledgeService,RunStore,ImportService,ImportApply,Census}.kt`, `JiraBindingNodes.kt`, `DeviationViewService.kt`, `DeviationViewRows.kt`, `DeviationCoverageRows.kt`, `JiraLinksView.kt`, `JiraCoverage.kt`. Nothing here is plan state except the import's apply: a connection, a binding and an observation take no plan lock and bump no revision. Each part below is one service.

#### Jira connections

- `JiraConnectionService` reads and writes its own table `jira_connections` (the registry: soft delete) and reads no other feature's table except `sync_runs`, through `SyncRunService.recentRunsInTransaction`, for each response's derived `status` in the same transaction. Its `delete` is ONE transaction that also: soft-deletes the connection's ACTIVE `jira_bindings` (`uq_jira_bindings_node_active` has no connection column, so a binding left active on a deleted connection would block its node for good; the count goes to the `jira.connection_deleted` audit as `bindingsUnbound`);
  hard-deletes the connection's `sync_runs` (`SyncRunService.deleteForConnectionInTransaction`) and its `jira_issues` (`JiraIssueStore.deleteForConnectionInTransaction`; the count rides `JiraConnectionDeleteOutcome.censusDeleted` to a log INFO after the commit, no audit field); and sets `api_token` NULL.
- **Encrypted `api_token`** (`enc:v1:` envelope, or NULL on a deleted row only: `ck_jira_connections_api_token` and `_live`). Decrypted by three readers only: `readForTest` (the Test connection), `readForPeek` (the target with the token decrypted in memory plus the mapping state, ONE short transaction before the Jira call, none across it) and `readForBind` (the target, mapping state and `enabled`, one short transaction before the bind's Jira call; the only one a non-ADMIN can trigger). The Jira sync run is a second CALLER of `readForBind`, not a fourth decrypt site.
  A decrypt failure reads as a null token, not an exception (the run then reports the typed `TOKEN_UNREADABLE`). Never on a read path (the response carries `hasApiToken`); registered with the boot backfill (`EncryptedAtRest`).
- **A stored Test connection** (`JiraTestRecorder`, over the same table, never selects `api_token`) records `cloud_id`, `last_tested_at/ok` (the real verdict) and, whenever the `field` and `issuetype` probes both answered (a failed other probe notwithstanding), the `discovery` snapshot (up to ~300 KB, so the registry's reads select every column but `discovery`) under a row `FOR NO KEY UPDATE`, skipped when the row was edited since it was read. A change of token, account email, auth scheme or project keys clears `last_tested_at/ok`.
- `poll_interval_minutes` (nullable, CHECK 5..1440, NULL = manual only) is written by `create` and `update`; a PUT is a full replace, so one without the member resets it to the default 15.
- **The mapping document** (`JiraMappingStore`, selects only `mapping` and `discovery`, never `api_token`): `writeMapping` locks the row `FOR NO KEY UPDATE` (so it serializes with a Test connection replacing the snapshot), validates against the snapshot it just read (a missing one is a 409), writes the canonical text and NOT `updated_at` (a mapping is not an input of a Test connection, so a PUT between `readForTest` and `recordTest` must not make the latter drop its result), and stamps `mapping_changed_at` when, and only when, the canonical document differs from the stored
  one (the run's signal to read in full). It rewrites nothing else: bindings and observations are untouched.

#### Jira census

- `JiraIssueStore` OWNS `jira_issues` and the `jira_connections.census_at` column (the `Connections` object declares it; ONLY the store writes it, `stampCensus`). `upsert` (`upsertRows` over `(connection_id, issue_id)`, ONE short transaction per chunk, every column of a row set so a fresh read overwrites) first takes the connection row `FOR SHARE` and skips the write when it is no longer ACTIVE: a delete holds `FOR NO KEY UPDATE`, so a racing run either finishes first (the delete then removes its rows) or finds the connection gone, and no mirror row outlives its connection.
  `index`, `delete` (by ids; the caller chunks by `RUN_CHUNK` = 100) and `censusAt` are plain reads and writes, with no plan lock or revision.
- **The run writes it** (`JiraCensus.kt`; the passes, the prunes and the self-healing: `jira-sync.md` "The census"): rows are flushed through `upsert` in `RUN_CHUNK`s, the run prunes against the sweep's listing in `RUN_CHUNK` batches and `stampCensus` writes `census_at`; a child listing that hit the page ceiling prunes NOTHING.
- The deviation view is the only VIEW that reads it (`DeviationCoverageRows.kt`). The mirror keeps Jira business text in PLAINTEXT like `jira_observations` (`security.md` "Encryption at rest"); a row is kept only for a type the run's sweeps ask for, so an issue of an unlisted type never flaps in and out.

#### Jira bindings and the bind

- `JiraBindingService` OWNS `jira_bindings` and writes the FIRST `jira_observations` row of a bind (`JiraObservations.kt`: the table object the run's observer upserts through). It READS `planning`: `OwnerChains.kt`'s `programChain`, `projectChain`, `milestoneChain` (the ACTIVE chain: the guard's input and the "is this node dead?" test of the inline release) and, in `JiraBindingNodes.kt`, the node tables for the nodes' names (batched per level, no `active()` filter), the `lastKnownChain` of a binding whose node is gone (the unbind guard:
  the owner columns WITHOUT an `active()` filter, for the guard only) and the list's live-node and `q` sub-queries (a binding is listed only while its node and every ancestor are ACTIVE). It READS `JiraConnectionService.Connections` (`site_url`, `enabled`; never `api_token`, never `discovery`) and `Users` and `People` through `creatorsOf` (the ACTIVE person, else the login's display name, never an email). The guard is `requireOwnerOrAdmin`.
- **Locks, in this order, all inside the bind's one transaction (the Jira call is made BEFORE it, in the route, never inside it):** (1) `pg_advisory_xact_lock(BIND_LOCK_KEY)`, ONE global transaction-scoped advisory lock taken first by every bind (binds are human clicks of a few milliseconds, so global serialization is free and makes the checks exact; the cross-connection rule checks rows that do not exist yet, which no row lock can serialize);
  (2) the connection row `FOR SHARE` (conflicts with the delete's and edits' `FOR NO KEY UPDATE`: a delete racing a bind either commits first, the bind is a 400, or waits and then unbinds the committed binding); (3) the node's own row `FOR SHARE` (`lockNodeShared`; conflicts with its soft delete and owner change: either the delete commits first, the bind is a 404, or the next bind or the run's sweep releases the binding); never an ancestor's row, so no lock cycle with a plan writer that updates a chain top-down;
  (4) the caller's person row `FOR SHARE` inside the guard's second run (`PersonService.lockedActivePersonIdOf`); (5) the conflicting ACTIVE bindings `FOR NO KEY UPDATE`, in id order.
- The connection row is selected WITH its `project_keys` in that same locked statement and the issue key's project is re-checked against them, so a `projectKeys` PUT that lands while the Jira read is in flight cannot commit an out-of-scope binding (`JiraBindingGuardRaceTest`).
  Nothing else creates an active binding while the advisory lock is held (unbind, the connection delete and the sweep only free rows), so the node check, the issue check (this connection AND every other ACTIVE connection with the same `LOWER(site_url)`) and the insert are exact, and the two V21 unique indexes are a pure backstop (`ErrorHandling.kt` has no wording for their 23505s: a violation that escaped the checks answers the generic `409`).
- A conflicting binding of the ISSUE whose node (or any ancestor) is soft-deleted is RELEASED (soft-deleted in the same transaction, reported to the route for the `jira.binding_released` audit after the commit); a live holder is a `409 already-bound`. **Residual window:** a change of an ANCESTOR's owner (or a revoked right of the caller through an ancestor) between the chain re-read and the commit is not excluded, since only the node's own row is locked: a binding made by a caller who stopped owning the chain milliseconds earlier.
- `jira_observations.binding_id` and the binding FKs to `programs`, `projects`, `milestones`, `users` and `jira_connections` have no `ON DELETE` rule (all soft-deleted).

#### Jira acknowledge

- `JiraAcknowledgeService` (`POST` and `DELETE /integrations/jira/bindings/{id}/acknowledge`) OWNS `jira_deviation_acknowledgements` (keyed `(binding, kind)`) and WRITES nothing else: not `jira_bindings` (not even `updated_at`), no plan lock, no revision bump, no `plan_state` read.
- **Every write of the table holds the binding's row lock** (`lockActiveForWrite`, first): `acknowledge` is delete-the-target-kinds then ONE `insertRows` (the stamps of the lines it covers, each with its own fingerprint), `unacknowledge` deletes the named kind's row or every row of the binding, and no concurrent writer can interleave. A held request re-reads the rows when it gets the lock (`JiraAcknowledgeRaceTest`).
- It READS the ACTIVE chains (`activeChain`), `Users` and `People` through `creatorsOf` (`acknowledgedBy`: the ACTIVE person's name, else the login's display name, never an email) and, to recompute the one binding's deviations IN its own transaction, everything the deviations view reads (`DeviationViewService.computeBindingInTransaction`). The scope names the binding's connection too, so only that connection row (and its discovery) is decoded.
- **Locks, one short READ COMMITTED transaction:** (1) the binding row `FOR NO KEY UPDATE` (gone = 404); (2) the caller's person row `FOR SHARE` inside the guard's second run (`lockedActivePersonIdOf`; the unbind's order: a person writer never waits for a binding row, so no cycle);
  (3) only for a caller who is neither ADMIN nor on the node's owner chain and only on a MILESTONE binding: the milestone's STORED team (re-read with the chain) and that team's manager person, both `FOR SHARE` in one statement (`TeamService.lockedIsActiveManager`, the schedule PUT's and the Flow acknowledge's twin).
- **Why no cycle:** every writer of `teams` and of `people` locks its own row and never waits for a `jira_bindings` row, so nothing holds a team or person lock while waiting for one; the order (binding, person, team, manager person) is the Flow acknowledge's with the caller's person added in front. The row lock is what makes the compare exact: the run's observation write locks the same binding row first (`JiraRunStore.lockActive`), so the Jira side cannot move under the compare;
  the plan side is read statement by statement, so an edit landing in between makes the compare a `409` or, at worst, accepts the fingerprint of a mixed state, which is harmless (a stored fingerprint is re-compared on every read; such an acknowledgement reads `current = false`).
- **Residual window:** the milestone row itself is not locked, so a team change committing between the guard's re-read and the commit is judged on the old team (the same class as an ancestor owner change; the effect is one acknowledgement stamp, never plan data; locking the milestone row here could deadlock against the import apply, which locks milestone rows before binding rows).
- `ack_by_user_id` has no `ON DELETE` rule: a soft-deleted login keeps its acknowledgement and reads `by = null`; a retired kind's row is ignored on read and cleared by the kind-less withdrawal.

#### Jira run store

- `JiraRunStore` is the run's database side. It OWNS the upserts of `jira_observations` (`upsertRows` over `binding_id`, one transaction per chunk of 100 bindings, EVERY column of the row set so a fresh read always carries `gone = false`) and the `gone` flag: `markGone` and `clearGone` (`OUT_OF_SCOPE`, refined to `DELETED` or `FORBIDDEN` by the run's probe via `recordProbe`, which stamps `gone_probed_at` and, for a 200, keeps the validated issue key in `gone_probed_key` and moves the binding's `jira_issue_key` to it).
  The stored reason is never `MOVED_OUT` or `NOT_LISTED`: the API derives those wire values from `OUT_OF_SCOPE`, a non-null stamp and the key against the connection's current project keys (`wireGoneReason`). The four writers (`writeObservations`, `markGone`, `clearGone`, `recordProbe`) set or clear the stamp and the key with the flag; the bind and the import's `insertFirstObservation` rely on the column default (gone = false, stamp NULL).
- A dead node's or a deleted connection's binding stays a row and is simply not read into any answer.
- It WRITES `jira_bindings.marked_as_deleted` for the node sweep (`releaseDeadNodeBindings`: the connection's ACTIVE bindings whose node or any ancestor is soft-deleted, `NODE_GONE`). It READS `jira_bindings` (**every read filters `Bindings.active()`**: a deleted connection's rows stay in the table) left-joined to `jira_observations`, and, through `JiraBindingNodes.kt`'s `liveNodeIds`, the node tables for a node's liveness (decided in Kotlin: `NOT (a OR b OR c)` over the three nullable node columns is NULL, not true, for a dead node).
- **A run takes no plan lock, bumps no revision and holds no transaction across a Jira call.** Each write transaction re-selects its bindings `active()` in ID ORDER: `FOR NO KEY UPDATE` for the chunk that may rewrite a key (never upgraded from `FOR SHARE`) and `FOR SHARE` for the gone-flag writes (the probe's answer takes `FOR NO KEY UPDATE` when it carries a key). So a binding unbound after the run started is skipped (never resurrected, no FK failure) and an unbind waits for the chunk or has won.
  The run's transaction takes binding rows and nothing before them, so the bind's order (advisory lock, connection, node, person, binding rows) still holds. A moved issue's new key (an observation whose key differs from `jira_issue_key`) is written to `jira_bindings.jira_issue_key` in the same chunk, with a new `updated_at` for those rows only.
- **Residual deadlock:** the connection delete's `UPDATE` of all its bindings locks rows in scan order, not id order, so a chunk and a delete can in theory lock two rows in opposite orders (`40P01`); PostgreSQL aborts one, the run ends `FAILED`/`INTERNAL` (class names only in the log) and the next run recovers. A binding created after the run's start snapshot waits for the next run.
- `JiraObserver` itself touches no table. The run asks `JiraConnectionService.runnableState` (its own short transaction) before every search page and stops with `CONNECTION_GONE` or `CONNECTION_DISABLED` once the connection is deleted or disabled.

#### Jira import

- **The preview** (`JiraImportService.read`) WRITES nothing and takes NO lock: ONE `READ ONLY REPEATABLE READ` transaction (`SNAPSHOT`) that reads the plan revision FIRST, then `PublicHolidays`, the picked work stream's active tree (each node's owner for the guards' chains), ALL active `programs.name` (the global name rule), the ACTIVE `teams` (the caller's managed ones through `TeamService.activeManagedTeamIds`, reusing this transaction) and the active bindings of the browsed issues on every active connection of the site.
  `requireShape` and `namedChains` are plain short reads (a rooted import adds the root's `activeChain`, its place under the picked stream and, in `resolveRoot`, its active `jira_bindings` row). The browse calls Jira outside every transaction; under an active filter it also makes one short read of `jira_bindings` per round of by-id parent reads (`liveHeldIssueIds`, no lock), BETWEEN Jira calls, never inside one.
- **The apply** (`JiraImportApply.kt`, `JiraImportService.apply`) is the ONE Jira write that moves the plan. It WRITES in ONE `withPlanWrite` (one bump, also when everything is skipped): `programs`, `projects`, `milestones` through `PlanNodeInserts.kt` (milestones inserted with `schedule_revision = revision + 1`); the dates, `schedule_revision` and `updated_at` through `writeSchedules` at `revision + 1` for the scheduled ones (the third writer of those columns, beside `MilestoneService.schedule` and `TeamScheduleService`;
  a client at the answered revision is not stale, a view older than the import is); and `jira_bindings` and `jira_observations` through `JiraBindingService.insertBoundLocked` (the dead-node holders it finds are soft-deleted). It writes dates only on a milestone it just inserted, so never clears a pin. A created project takes the default pool (`lockedDefaultPoolId`, once, on the first; `capacity-pools.md`).
- **Lock order, which nothing may invert:** the plan lock (`plan_state FOR UPDATE`), then `pg_advisory_xact_lock(BIND_LOCK_KEY)`, the connection row `FOR SHARE` (gone `404`, disabled `400`, project keys moved since the browse `400`, `mapping_changed_at` or `discovered_at` moved `409`), the caller's person `FOR SHARE`, the named defaults' chains (and the rooted import's chain, re-read and guarded the same way), the owner (`requireActiveOwner`) then every `overrides.ownerPersonId` (distinct, ascending, after the dialog's owner) and every named team (`requireActiveTeam`) `FOR SHARE`,
  the caller's managed teams (`lockedIsActiveManager`), then the plan side re-read (tree, names, holders, calendar: plain reads, exact under the lock), the kernel over THOSE rows, (a rooted import: the root's own row must be `ALREADY_BOUND` to the root node through this connection, else the `409`), the guard on every ticked CREATE or BIND row's target, the dead holders to release locked `FOR NO KEY UPDATE` in ONE `ORDER BY id` statement (the run's sweep updates in id order), each written milestone's team `FOR SHARE`, then top-down, per row, the insert of a CREATE's node or
  `lockNodeShared` on a BIND's target, `writeSchedules`, and per written row `insertBoundLocked`.
- **No cycle:** a bind holds the advisory lock and waits only on node, person and binding rows; node rows are held by plan writers (never concurrent with the import, which holds the plan lock), person rows by person writers, binding rows by an unbind or the run's sweep, none waiting for the advisory lock; the import takes the advisory lock before any row (`JiraImportApplyRaceTest` pins that an import waiting for the plan lock holds none). A rooted import adds NO lock.
  **Accepted:** a root unlinked by someone else just after the holders are read still gets its children under the root NODE; a root moved to another work stream meanwhile leaves every ticked row `NO_PARENT` (`CHANGED` where a default project is sent); nothing else is written.
- The Jira browse happens BEFORE the transaction: the plan lock is never held across HTTP. **`NAME_TAKEN` is decided in Kotlin** from the names read under the plan lock (programs: every active `LOWER(name)`; projects per parent program; milestones per parent project) plus the batch's earlier rows: exact because every creator of these rows holds the plan lock. The `uq_*` indexes stay the backstop: a `23505` aborts the whole transaction (it cannot be caught per row) and is the central whole-request `409`.
  Residual: PostgreSQL `LOWER()` vs Kotlin `lowercase()` disagreeing on an exotic character. Measured hold: `JiraImportScaleTest`, `build-times.md`.

#### Jira views

- **`DeviationViewService`** (`GET /views/deviations`) WRITES nothing and takes NO lock: ONE `READ ONLY REPEATABLE READ` transaction (`SNAPSHOT`) that reads the plan revision FIRST (the view moves none: observations are not plan state),
  then `PublicHolidays`, the ACTIVE `Connections` (enabled or not; `mapping` and, to resolve it, `discovery`, decoded in memory, never returned; never `api_token`), each connection's newest `sync_runs` (`recentRunsInTransaction`; its `status` derives from them), the bindings ⋈ `Connections` (a disabled connection's bindings are read, they still block their node) left-joined to `JiraObservations`
  (**every read filters `Bindings.active()`**; the per-line stamps are ONE `jira_deviation_acknowledgements` statement, `Acknowledgements.storedOf`, and `creatorsOf` names the acknowledging logins), and the planning tree for the LIVE bound nodes (node and every ancestor ACTIVE, batched per level; the owner columns too, for `can.acknowledge`),
  `milestoneFacts(projectIds)` for the derived spans of bound projects and programs (only when one is bound) and the live projects of a bound program.
- **Coverage** (`DeviationCoverageRows.kt`, the same snapshot, one statement per input, scoped to the bindings in view) also READS `jira_issues` (a bound epic's children grouped for the roll-up; the open children of a bound program or project at the mapping's level, with a correlated `NOT EXISTS` over `jira_bindings` ⋈ `jira_connections` aliased as the peer that matches the issue id on the SAME `site_url`, both `active()`) and the direct ACTIVE children of a bound program or project that have no active binding on an active connection.
  A binding's verdict reads its own row, its connection, the mirror and the other bindings from the tables, never from the computation's scope, so a scoped computation yields the full view's fingerprint.
- **`JiraLinksView`** (`GET /views/jira-links`, `DeviationViewService.links()`) writes and locks nothing: ONE snapshot of TWO statements whatever the plan's size: `loadConnections()` and `loadNodeLinks()` (`jira_bindings` ⋈ `jira_connections` LEFT JOIN `jira_observations`, one `gone` column; the ACTIVE bindings of ACTIVE connections at PROGRAM and PROJECT level whose node is LIVE through `liveProgramIds()` / `liveProjectIds()`; `LIMIT cap + 1`). No plan revision, calendar, run, acknowledgement or census row is read (`JiraLinksViewTest` pins the statement count and tables).
- **`JiraCoverageService`** (`GET /integrations/jira/connections/{id}/coverage`) writes nothing, locks nothing: ONE snapshot that reads the connection's facts through `loadConnections` (the ACTIVE row: mapping, `census_at`, `mapping_changed_at`; never `api_token`), one existence probe of `jira_issues`, `SyncRunService.lastSucceededInTransaction` and ONE grouped statement over `jira_issues` LEFT JOINed to the DISTINCT set of linked issue ids of the site (`linkedIssueIdsOnSite`:
  ACTIVE bindings ⋈ connections aliased as the peer, the SAME `site_url`, the very rule `bindingOnSameSite()` states for the Deviations view), so the linked verdict is computed once per row.

### Sync

Files: `sync/SyncRunService.kt`, `ConnectionRegistry.kt`, `SyncStatus.kt`.

- `SyncRunService` OWNS `sync_runs` and reads no other table. `sync/ConnectionRegistry.kt` (`runnableStateOf`, `isRunnable`, `pollRowsOf`) reads a connector's connection table, passed in as a parameter, only through the `ConnectionColumns` interface (name, enabled, interval, `updated_at`, `marked_as_deleted`: no credential column; the connector's own mapper adds its `ready` and `changedAt` columns). `statusesInTransaction(kind, …)` (`SyncStatus.kt`) is the one status reader both connectors call.
  `sync/` imports no connector package: the registry is `SyncConnectors`, filled by `configureJira` and `configureFlow`.
- `sync_runs.kind` stores the `SyncKind` NAME (`JIRA` or `FLOW`); the V21 CHECK admits those two, and a persisted enum value is never renamed or removed.
- **`claim` is ONE transaction:** finish any unfinished row of the `(kind, connection)` older than `sync.maxRunMinutes` as `ABANDONED`, prune the FINISHED rows to the newest 49, INSERT the unfinished row. A `23505` on `uq_sync_runs_running` is the `409 run-in-progress` (the abandon and prune roll back with it). The partial unique index IS the lock (`sync.md` "The run registry and the claim" for the replicas): no advisory lock, no `SKIP LOCKED`.
  `finish` updates `WHERE finished_at IS NULL` only, so a late finish never rewrites an abandonment.
- **The claim takes the CONNECTION row `FOR SHARE`** (through `Connector.lockActiveInTransaction`, the connector's own service: `JiraConnectionService.lockActiveInTransaction` or `FlowConnectionService.lockActiveInTransaction`, on the ACTIVE row) BEFORE it touches `sync_runs` (`lockActiveConnection`), against the delete's `FOR NO KEY UPDATE` on that row followed by its run purge. A claim racing a delete therefore lands first (the delete removes its row) or is refused `400` after it (`SyncClaimDeleteRaceTest`; `SyncClaimDeletedConnectionTest` through the real observers);
  no run is ever left for a deleted connection, and `sync_runs` needs no FK or sweep.
- `recentRuns` and `recentRunsInTransaction` read `started_at`, `finished_at` and `outcome` of a connection's newest 50 rows for the scheduler's due rule (one indexed `LIMIT` per connection, `idx_sync_runs_connection`); the scheduler writes only through `claim`. The timeline views' Jira fold reads the REFERENCED connections' newest runs through `DeviationViewService.siteStatesInTransaction` (one indexed `LIMIT` read per connection inside the view's snapshot, none for a plan without a binding); `JiraCoverageService` reads `lastSucceededInTransaction`;
  `telemetry/` reads through `TelemetrySync`.

### Flow

Files: `flow/Flow{ConnectionService,MirrorStore,TeamBindingService,TeamService}.kt`, `CapacityImportService.kt`, `CapacityDeviationService.kt`, `CapacityAcknowledgeService.kt`.

#### Flow connections and the mirror

- `FlowConnectionService` reads and writes its own table `flow_connections` (the registry: soft delete, no plan lock, no revision) and no other feature's except through the owners' methods. Its `delete` runs in ONE transaction under the connection row `FOR NO KEY UPDATE` and: sets `api_token` NULL (`enc:v1:` envelope, or NULL on a deleted row only: `ck_flow_connections_api_token` and `_live`); soft-deletes the connection's ACTIVE `flow_team_bindings` (the count `bindingsUnbound` goes to the `flow.connection_deleted` audit;
  the team index has no connection column, so a binding left active would block its team for good); hard-deletes its `sync_runs` (`SyncRunService.deleteForConnectionInTransaction(SyncKind.FLOW, id)`) and the mirror (`FlowMirrorStore.deleteForConnectionInTransaction`; the counts are a log INFO); and hard-deletes the capacity acknowledgements of those bindings (`Acknowledgements.deleteForConnectionInTransaction`, AFTER the soft delete so the binding rows are locked first; the count `acknowledgementsDeleted` is an audit field).
- **Encrypted `api_token`** (the second such column): decrypted by two readers only, `readForTest` and `readForRun` (a decrypt failure reads as a null token, not an exception); never on a read path (`hasApiToken`); registered with the boot backfill (`encryptedAtRestServices()`, never to be removed). `pollRows` (`FlowConnectionPolling.kt`, read by `ConnectionRegistry.pollRowsOf` over `ConnectionColumns`) selects eight columns by name, never the token.
  `status` and `lastRun` on its responses are DERIVED per read from the connection's `sync_runs` (one indexed query per listed connection, nothing stored).
- `flow/` WRITES no other feature's table; the capacity import's apply writes `team_capacity_periods` only through `TeamCapacityService.applyImport` ("Teams").
- **`FlowMirrorStore`** OWNS `flow_teams`, `flow_sprints`, `flow_members` and the `flow_connections.teams_at` column (the `Connections` object declares it; ONLY the store writes it). `replace` (the run's one write, `FlowObserver`) is ONE transaction: the connection row `FOR NO KEY UPDATE` (taken at its final strength, since the same transaction stamps `teams_at` on that row: never `FOR SHARE` upgraded by the UPDATE;
  a delete, an edit or a second replace queues on it, so a racing run finishes first and the delete removes its rows, or finds the connection gone and writes nothing; no mirror row outlives its connection), then the three tables' old rows deleted, the new ones inserted by multi-row `insertRows` (fitted to the columns first: text cut, control characters to spaces, an out-of-range figure dropped, a repeated key collapsed to the first), `teams_at` stamped. A failure rolls the whole document back and the previous one stays.
  The V31 `sprints_complete` flag and the truncated-document rules (`keepAbsentTeams`): `flow-sync.md` "The run".
- `replace` takes no plan lock, bumps no revision and holds no transaction across an outbound call. Its `FOR NO KEY UPDATE` does not conflict with an FK check's `FOR KEY SHARE`, so it never stalls a binding insert. It writes no acknowledgement itself: its `afterWrite` block runs inside the transaction after `teams_at` is stamped, and the run fills it with `CapacityAcknowledgeService.pruneConnectionInTransaction`, which takes the binding rows AFTER the connection row.

#### Flow bindings and reads

- `FlowTeamBindingService` OWNS `flow_team_bindings` (the writes `bind`, `unbind`, `match`; the reads `bindingsOf`/`teamIdOf`, each filtering `Bindings.active()` AND joining `TeamService.Teams` on `active()`). It READS `teams` (active ids and names), LOCKS the team row `FOR SHARE` in a link or a match (writing no `teams` row), reads the connection row (`FOR SHARE`: enabled) and the mirror's `flow_teams` (the Flow team's name). `FlowTeamService` (the Flow team list and the team panel) is read-only over the mirror, the bindings, the registry and `teams`.
- **Lock order of a link:** the advisory bind lock (`FLOW_BIND_LOCK_KEY`), the connection row `FOR SHARE`, **the linked team's OWN binding rows `FOR NO KEY UPDATE` (before the team row, because a capacity write holds a binding row and then waits for the team row `FOR NO KEY UPDATE`)**, the team row `FOR SHARE`, the guard's team and person rows, then the Flow team's holder binding rows (other teams' bindings, taken after the team share: safe, as the capacity write holding one waits for THAT team's row, which this link does not hold) and the insert.
  **Of a match:** the advisory bind lock, the connection row, ALL of the connection's binding rows `FOR NO KEY UPDATE`, then the candidate (unbound) teams `FOR SHARE`.
- `flow_team_bindings.team_id → teams(id)`, `created_by_user_id → users(id)` (a plain `long` column in Exposed: `flow/` imports no `users` type) and `connection_id → flow_connections(id)` have no `ON DELETE` rule: all are soft-deleted.
  **A soft-deleted team leaves its binding ACTIVE** (`teams/` may not name `flow/`, so `TeamService.delete` cannot unbind), and `uq_flow_team_bindings_flow_active` would then block that Flow team for good: every read (`bindingsOf`, the match, the team panel) filters on ACTIVE teams, and the link and the match release a dead-team holder of the Flow team inside their own transaction (soft-delete the binding, like the Jira bind's dead-node release).
  The two partial unique indexes are a pure backstop under the advisory bind lock, with no `ErrorHandling` wording (`FlowBindingGuardRaceTest` pins the Kotlin 409 text).
- **`CapacityImportService`** is READ-ONLY: one `READ ONLY REPEATABLE READ` transaction over the binding (`bindingOf`), the connection's `time_zone`, `public_holidays`, the mirror's `flow_teams` and `flow_sprints` and, through `TeamCapacityService.importRowsOf`, the team's ACTIVE periods with their provenance columns. The PREVIEW writes nothing. The APPLY writes `team_capacity_periods` ONLY through `TeamCapacityService.applyImport` and reads the same inputs inside that transaction, under the team's binding and team row locks (plain reads;
  the Flow team, its `sprints_complete` evidence and its sprints in ONE statement). An incomplete snapshot previews an empty plan and the apply rejects every write as `CHANGED` (`flow-sync.md` "The apply").
- **`CapacityDeviationService`** (`GET /views/capacity-deviations`) is READ-ONLY: one `READ ONLY REPEATABLE READ` transaction over `public_holidays`, `flow_connections` (the scheduler's eight poll columns plus `time_zone`, NEVER `api_token`), the newest `sync_runs` (`statusesInTransaction(SyncKind.FLOW, …)`), `activeBindingsWithTeams` (ACTIVE bindings of ACTIVE teams), `FlowMirrorStore.teamSprintsOf` (the team and its sprints in one statement per binding) and the bound teams' ACTIVE periods (`importRowsOfTeams`, one statement grouped by team).
  Nothing is locked, written or audited, no revision read: capacity periods are team data.

#### Flow capacity acknowledgements

- `CapacityAcknowledgeService` OWNS `flow_capacity_acknowledgements` and READS `flow_team_bindings ⋈ teams` (ACTIVE both) and, through `CapacityDeviationService.computeBindingInTransaction`, the view's inputs for ONE binding. It writes no other table and is this table's only writer.
- **Lock order, the unbind's shape:** the binding row `FOR NO KEY UPDATE` FIRST (`lockActiveForWrite`), then the guard's team and person rows `FOR SHARE` (`TeamService.lockedIsActiveManager`), then the acknowledgement rows. No plan lock, no bind lock, no connection row. **Invariant: every write of a binding's acknowledgement rows holds that binding's row lock**, so no two multi-row writes lock one binding's rows in opposite orders; nobody goes binding to connection (the binding-first paths never take the connection row).
- **No cycle.** The acknowledge is one binding-first path (a `FOR SHARE` on a team never waits for a binding row); the capacity writes are another (binding row, then the team row `FOR NO KEY UPDATE`, then the guard's rows); a link holding the team `FOR SHARE` while waiting for that team's binding would close a cycle with them, so the link takes its OWN team's binding rows BEFORE its team `FOR SHARE` (`FlowTeamBindingService.bind`, pinned by `CapacityAcknowledgeRaceTest`). A team delete locks the team row and touches no binding.
- **A row lives only while its deviation row is listed** (`flow-sync.md` "The lifetime of an acknowledgement"). `pruneInCapacityWrite` does the prune for a team's binding INSIDE a plan-side capacity write's own transaction, after its period writes (`teams/`'s `CapacityWriteListeners` calls it, `configureFlow` registers it);
  `pruneAfterComparisonChange` (2.3.1) is the same prune for a public-holiday write (every connection; `planning/`'s `HolidayWriteListeners`, inside `withPlanWrite`: the plan lock, then EVERY active binding row `FOR NO KEY UPDATE` in id order, rows or not; no connection or team row) and a connection's time-zone edit (`FlowConnectionService.update`: the connection row it holds, then that connection's binding rows). No path holds a binding row and then asks for the plan lock, so plan lock before binding rows cannot cycle.
  `lockBindingsBeforeCapacityWrite` takes the team's ACTIVE binding row(s) `FOR NO KEY UPDATE` BEFORE the write's team row (whether or not the binding has stored rows: an acknowledge in flight could be about to store one), so two writes of one team, or a write and an acknowledge, queue at the binding row and the second sees the first's committed periods.
- `pruneConnectionInTransaction` runs INSIDE the run's `FlowMirrorStore.replace` transaction (its `afterWrite`) and deletes the unlisted rows of every binding of the connection in the **connection-first order: the connection row (the replace), then the binding rows `FOR NO KEY UPDATE` in id order (only bindings that have stored rows), then the acknowledgement rows**, one `DELETE`. `Acknowledgements.deleteForConnectionInTransaction` (the connection delete, after its soft delete of the bindings) removes every row of the connection's bindings.
- `binding_id → flow_team_bindings(id)` and `ack_by_user_id → users(id)` (a plain `long` in Exposed: `flow/` names no `users` type) have no `ON DELETE` rule: bindings and users are only soft-deleted, so the rows of an unlinked binding or a deleted team go at the connection's next run (a deleted connection's with it; those of a connection deleted before the prune existed stay, invisible: every read joins an ACTIVE binding of an ACTIVE team). A test that hard-deletes bindings or users removes these rows first (`removeFlowFixtureRows`).

### Telemetry

- `telemetry/StorageCollectors.kt` (the storage panel) reads, OUTSIDE the telemetry cluster transaction (each statement a short transaction of its own, `HeavyCollectors.kt`), the catalogs (`pg_class`, `pg_namespace`, `pg_attribute`, `pg_database_size`, `pg_total_relation_size`) for sizes: row COUNTS and sizes only, never a payload; it writes nothing outside `ops`.
- The ADMIN read API (`TelemetryReads.kt`, `TelemetryCurrent.kt`, `TelemetryHistory.kt`) READS `ops.telemetry_processes` and `ops.telemetry_samples` (one SELECT per transaction under the telemetry `queryTimeout`, 15..60 s by interval, the history grouped in SQL). `TelemetrySync.kt` (the `sync` block of `GET /telemetry/current`) also READS `sync_runs` through `SyncRunService.recentRuns` and the connectors' rows through `Connector.connections()` (the poll columns, never a token): two read-only transactions of their own, no table of its own touched.

## Idioms

### Soft delete

`users`, `people`, `teams`, `capacity_pools`, `work_streams`, `programs`, `projects`, `milestones`, `dependencies`, `team_capacity_periods`, `baselines` (the header), `jira_connections`, `jira_bindings` (an unbound one stays as history), `flow_connections` and `flow_team_bindings` are **soft-deleted**: rows are flagged, never physically removed; every business entity follows the convention, and only the tables of "The hard-delete tables" and the frozen rows are exceptions.
To add soft delete to a new entity follow the pattern (reference implementation: `users/UserService.kt`):

1. **Migration.** `marked_as_deleted BOOLEAN NOT NULL DEFAULT FALSE` in the CREATE (a retrofit adds the column plus `CREATE INDEX idx_<t>_marked_as_deleted ON <t>(marked_as_deleted)`).
2. **Exposed table.** Declare it `: UIntIdTable("…"), SoftDeletable` with `override val markedAsDeleted = bool("marked_as_deleted").default(false)`; the ONE `active()` predicate, `nowMillis()` and `lockActiveForWrite` come from `infra/db/SoftDelete.kt` (no private copies).
3. **Filter every read** (`read`, `list`, `count`, any lookup such as `findWithIdByEmail`) with `… and active()`, in the shared list predicate so the `count()` total and the row select agree.
4. **`delete` flips the flag.** `update({ (id eq id) and (markedAsDeleted eq false) }) { it[markedAsDeleted] = true }`, returning the affected-row `Int`; guard `update` mutations the same way. The route maps `0` to `404` (`orNotFound`, `conventions.md`), so a missing-or-already-deleted row is `404`, not `204` (`UserService.deleteGuarded` shows the shape, the last-admin check in the same transaction).
5. **Routes need no special-casing.** They key `404`/`204` off the row count and the `active()`-filtered `read`.

**`infra/db/Sql.kt`** (ported from Lettuce with the first list endpoint): `containsNormalized` is the case- AND accent-insensitive substring filter over `public.unaccent` (V4); every per-column substring filter MUST use it.

#### The hard-delete tables

Join and token tables, registries, mirrors and operational history. A new one needs a justification here.

| Table | Why it is not soft-deleted |
|---|---|
| `revoked_tokens` | a pure token registry |
| `password_reset_tokens` | expiring single-use credentials, not history |
| `user_disabled_features`, `user_permissions` | pure flag and grant joins, rewritten wholesale by their PUT |
| `roadmap_entries` | a pure position join: the global rank is rewritten wholesale by `PUT /roadmap/ranking` and compacted when a project is deleted (its soft-deleted row stays) |
| `team_milestone_orders` | the same per team: rewritten wholesale by `PUT /teams/{id}/milestone-order`, compacted when a milestone leaves the team, is deleted or its project is deleted; `team_order_state` beside it is one revision row per team, never removed, inert for a deleted team |
| `work_stream_orders`, `program_orders` | position joins like the rank, one global list and one per work stream (V34): rewritten wholesale by their PUTs, compacted when a work stream or program is deleted or a program moves; `program_order_state` is one revision row per stream, never removed, inert for a deleted stream |
| `public_holidays` | the registry exception: nothing references a holiday by FK, a removed row is re-added and its UNIQUE date must free on delete, so a flag would only block re-adding; every write still runs under the plan lock |
| `jira_observations` | the LATEST observed state of a binding, upserted by every run: no history, nothing to soft-delete; its binding is only ever soft-deleted |
| `sync_runs` | pure operational history, pruned to the last 50 per connection at claim time (the `ops.telemetry_*` class), and removed with its connection in the connection delete's transaction (the unfiltered run list has no connection filter to hide them); a run still in flight ends as a no-op finish and writes no observation, its chunks re-selecting ACTIVE bindings |
| `jira_issues`, `flow_teams`, `flow_sprints`, `flow_members` | mirrors: the latest observed census or document of a connection, overwritten (the Flow mirror replaced wholesale by every run in one transaction), pruned by the run, removed with the connection in its delete's transaction |
| `flow_capacity_acknowledgements` | a stamp keyed by binding and sprint: an un-acknowledge, a prune of a row that left the list and the connection delete remove it; a re-acknowledge rewrites; no history |
| `jira_deviation_acknowledgements` | a stamp keyed by binding and kind: a withdrawal deletes it, a re-acknowledge rewrites it; no prune, the rows of an unbound binding stay as history; the unique index is only the backstop (every writer holds the binding row lock) |
| `saved_schedule_proposals` | an immutable working artefact, not history: the newest 20 are kept, ANY save beyond them prunes the globally oldest in its own transaction, a delete removes the row; nothing references it, so a flag would only keep rows the cap prunes anyway |
| `ops.telemetry_*` | regenerated, high-volume observations with no reader once old: pruned by a fixed window ("Telemetry (V9)") |

#### Frozen rows

The four row tables (`baseline_projects`, `baseline_milestones`, V33's `baseline_dependencies`, `baseline_capacity_periods`) are never updated, soft-deleted or hard-deleted. A `BEFORE UPDATE OR DELETE … FOR EACH ROW` trigger plus a `BEFORE TRUNCATE … FOR EACH STATEMENT` one (`forbid_baseline_row_change`, Flow's `metrics.forbid_snapshot_change` ported WITHOUT its purge bypass) raises for every such statement.
The header `baselines` has the TRUNCATE twin and its own `forbid_baseline_header_change`: DELETE refused, and `id`, `plan_revision`, `created_by_user_id`, the counts and `created_at` immutable; name, description, `updated_at` and the flag stay writable.
The rows of a soft-deleted baseline are kept as history (no purge exists; a future one adds its own bypass in its own migration). They hold no FK to a live row, so a frozen copy reads the same whatever happens to the live milestone, project or team.

`outline_versions` (V38) is frozen the same way (`forbid_outline_version_change`: UPDATE, DELETE, TRUNCATE) and holds no FK to a live milestone or team (it references projects and users); its draft `project_outlines` is never deleted (`outlines.md` "Storage").

#### Unique among the active rows

To let a value be reused once its holder is soft-deleted, use a **partial unique index** over active rows instead of a global `UNIQUE`: `CREATE UNIQUE INDEX uq_<t>_<col>_active ON <t>(<col>) WHERE NOT marked_as_deleted;`. Skip the Exposed `.uniqueIndex()` on that column (Exposed definitions are query-only; the database enforces it). A clash with an **active** row raises `23505`, mapped centrally to `409` in `plugins/ErrorHandling.kt`, which names WHAT clashed per constraint: extend `UNIQUE_CONSTRAINT_DETAILS` when adding one. In place:

| Index | Scope |
|---|---|
| `uq_users_email_active` | the user email |
| `uq_teams_name_active`, `uq_capacity_pools_name_active`, `uq_work_streams_name_active`, `uq_programs_name_active`, `uq_baselines_name_active`, `uq_jira_connections_name_active`, `uq_flow_connections_name_active` | over `LOWER(name)` (the work stream and program names global) |
| `uq_people_email_active` | `LOWER(email)`, only when set (person names are deliberately NOT unique) |
| `uq_people_user_id_active` | one active person per login |
| `uq_capacity_pools_default_active` | at most one active default pool (`WHERE is_default AND NOT marked_as_deleted`; the flag moves in two statements) |
| `uq_projects_program_name_active`, `uq_milestones_project_name_active` | `LOWER("name")` per program, per project |
| `uq_dependencies_pair_active` | the four endpoint columns with **`NULLS NOT DISTINCT`** (Postgres 15+; the pinned image is 18): each side leaves one of its two id columns NULL, and a default unique index treats NULLs as distinct, so two links on the same pair would never collide |
| `uq_team_capacity_periods_team_from_active` | per team, `(team_id, effective_from)` |
| `uq_jira_bindings_node_active` | the three node columns with `NULLS NOT DISTINCT`; with `uq_jira_bindings_issue_active` `(connection_id, jira_issue_id)`: 1:1 both ways |
| `uq_flow_team_bindings_team_active`, `uq_flow_team_bindings_flow_active` | "The Flow sync tables (V24)" |

### Row locks vs. FK locks

PostgreSQL's foreign-key check takes `FOR KEY SHARE` on the REFERENCED row for every child insert and keeps it until the inserting transaction ends. A long transaction whose inserts reference a parent row therefore holds key-share locks on every parent it touched for its whole run; `SELECT … FOR UPDATE` on that parent conflicts with `FOR KEY SHARE` and waits behind it (Flow hit this with its long-running derive job against team rows; Astrolabe's planning writes have the same shape).

**Lock a row `FOR NO KEY UPDATE` unless the write changes its key.** That mode conflicts with itself and with `UPDATE`/`DELETE` (writers of the row, e.g. a soft delete racing a child insert, still serialize) but NOT with `FOR KEY SHARE`, so FK locks never stall it. `lockActiveForWrite` (`infra/db/SoftDelete.kt`), `TeamService.update`, `PersonService.update`/`delete` and `PasswordResetService.lockUser` (the active `users` row) follow it;
none touches `id`, and the unique indexes on these tables are partial or expression indexes (`uq_teams_name_active`, `uq_users_email_active`), which PostgreSQL does not count as key columns, so a rename is a non-key update.

Plain `FOR UPDATE` is for a row nothing references from a long transaction, or for `SKIP LOCKED` claims. `users` is referenced only by columns no long transaction inserts (`updated_by_*`, `people.user_id`, `user_disabled_features.user_id`, `password_reset_tokens.user_id`: short inserts only) plus `baselines.created_by_user_id`, inserted inside the plan-locked baseline create (tens of milliseconds):
its FK check holds `FOR KEY SHARE` on the creating user's row until the create ends, so a plain `FOR UPDATE` on that user waits for the create, boundedly, and cannot deadlock with it (the create waits on no `users` row lock, the user-row writers take no plan lock): `UserAdminGuard.lockedActiveAdminCount`. A new `FOR UPDATE` on an FK-referenced row needs that justification in a comment.

Flow pinned both halves with `RowLockVersusDeriveTest`; Astrolabe's planning writes take ONE lock instead, on `plan_state` ("The plan (V12)"), and `PlanStateTest`'s lock-wait barrier tests (a raw JDBC session holds the lock, the request waits, the release completes it) descend from it. The plan's **count-the-children-then-delete** needs more than a parent-row lock: a child INSERT's FK check takes only `FOR KEY SHARE`, which `lockActiveForWrite`'s `FOR NO KEY UPDATE` does not block, so the count runs under the `plan_state` lock every child create also holds.

### The DATE column idiom

Files: `infra/db/LocalDateColumn.kt`, `infra/validation/Dates.kt`.

Dates are Postgres `DATE` (day precision; the planning tables from V12), bound through a repo-local column type because `exposed-r2dbc` 1.6.0 ships no date module (no `exposed-java-time` or `exposed-kotlin-datetime`, and none is added): `exposed-core`'s abstract `LocalDateColumnType<T>` and `exposed-r2dbc`'s `DateTimeTypeMapper` recognise such a column.
`JavaLocalDateColumnType` implements the two conversions (`kotlinx.datetime.LocalDate` to and from `java.time.LocalDate`) **and overrides `notNullValueToDB` to return the `java.time.LocalDate` itself, which is load-bearing**: the 1.6.0 base class is NOT zone-free (it builds `java.sql.Date(atStartOfDayIn(TimeZone.currentSystemDefault()))`), so every write and WHERE parameter would pass through the JVM default zone and the Julian/Gregorian cutover (measured: UTC stored `1500-01-01` as `1499-12-23`; Pacific/Kiritimati stored `1994-12-31` as `1995-01-01`; `0100-02-27` was a 500).

The mapper only unwraps `java.sql.Date`/`Time`/`Timestamp`, so a `java.time.LocalDate` reaches `Statement.bind` unchanged and r2dbc-postgresql's native codec encodes the calendar date; `nonNullValueToString` is ISO `'YYYY-MM-DD'` for the same reason. A table declares `val day = localDate("day")` (`Column<java.time.LocalDate>`, `.nullable()` as usual).
The wire format is an ISO `YYYY-MM-DD` string (`type: string, format: date`; DTO fields are `String`) parsed by `parseIsoDate(value, field)` (400 "<field> must be a YYYY-MM-DD date" for a bad shape or a non-calendar day, "<field> year must be between 1900 and 2999" outside that calendar: a belt on top of the zone-free column) and `requireDateOrder(start, end)` (400 "End must not be before start"; an end equal to the start is a one-day span); a `CHECK (end_date >= start_date)` in the migration is the backstop.

Pinned by `LocalDateColumnTest` (a scratch table by raw DDL): round-trips of the epoch, the DST-change days and the historical traps (`1500-01-01`, `0100-02-27`, Kiritimati's skipped `1994-12-31`, Apia's skipped `2011-12-30`); the STORED text (`::text`, over raw JDBC) of an insert, an update and a WHERE parameter is the calendar date under every swapped JVM default zone (UTC, Kiritimati, Apia, Pago_Pago, Warsaw, Sao_Paulo); `greaterEq` and `orderBy` follow date order; a `CHECK` violation surfaces as SQLSTATE 23514.

### The NUMERIC column idiom

`milestones.estimate_md` is `NUMERIC(8,2) NOT NULL CHECK (estimate_md >= 0)`, declared in Exposed as `decimal("estimate_md", 8, 2)` (`Column<BigDecimal>`) with **no repo-local column type**: none of `exposed-r2dbc` 1.6.0's type mappers names `BigDecimal`, so it rides the default mapper. The wire is a JSON number (`estimateMd: Double`, `type: number, format: double`);
the server validates it (finite, `0 <= x < 1_000_000`, and `BigDecimal(x.toString())` with at most two decimals: `validateMilestoneFields` over `validateManDays`, `planning/Milestone.kt`) so the stored value is EXACTLY the sent one, never a silent rounding.

Pinned by `DecimalColumnTest` (a scratch table by raw DDL, the `LocalDateColumnTest` shape): insert, select, update and a WHERE parameter for `0`, `0.1`, `12.25`, `999999.99`, the stored `::text` over raw JDBC equal to the sent value at scale two (`0.1` is stored `0.10`), and `greaterEq`/`orderBy` in numeric (not text) order; and `MilestoneTest` over HTTP.

### Jsonb and canonical JSON

**`infra/db/Jsonb.kt`** is a repo-local `jsonb` column type, because `exposed-r2dbc` 1.5.0 ships no JSON column type: it implements Exposed's `JsonColumnMarker`, which its `PostgresSpecificTypeMapper` already binds (a null via `bindNull(index, Json::class)`, a `String` via `bind(index, Json.of(value))`), so no reflection into the raw `Statement` is needed. Values are the caller's JSON text verbatim;
PostgreSQL's own `jsonb` storage reformats regardless (whitespace, key order), so "round-trips" means the same VALUES, not the same bytes.

**The one exception to "same values" is U+0000.** PostgreSQL `jsonb` and `text` cannot store a NUL (SQLSTATE 22P05 for jsonb; `22021` for text). Every payload that goes through `canonicalJson` (`infra/json/CanonicalJson.kt`) therefore has each U+0000 in a string value AND in an object key replaced with U+FFFD, before the text is hashed, so the stored text and its sha256 agree (U+FFFD marks that something was there and cannot merge the tokens around it, as dropping would).
`String.replaceNul()` (same file) applies the same rule to free text bound for a `text` column that is not a canonical JSON payload (a database exception's message can quote the offending value).

**`infra/json/CanonicalJson.kt`** is canonical JSON for anything stored through `Jsonb.kt`: object keys sorted RECURSIVELY (arrays keep their own order, since position is meaning), rendered via kotlinx.serialization's compact `JsonElement.toString()`, plus a `sha256Hex` digest. Two payloads that differ ONLY in object key order canonicalize to byte-identical text and equal digests (key-order independence, not structural equality: number spelling is not normalized, `1`, `1.0` and `1e0` stay distinct).
**The output must stay byte-stable**, since stored text and sha256 are compared against stored rows.

**Consumers** (`jira_connections`): `project_keys` (an array, `infra/json/JsonArrays.kt`), `discovery` (the field and issue-type snapshot, `JiraDiscovery.toStoredJson()`) and **`mapping`**: the `@Serializable` `JiraMapping` document (`jira/JiraMapping.kt`) encoded with `encodeDefaults` and no nulls, then `canonicalJson`, so two PUTs that differ only in key order or in an omitted default store the same text and the same `sha256Hex` (the `jira.mapping_changed` audit digests). The column is read whole and decoded (`parseStoredMapping`; `{}` = unset), never filtered in SQL.
Numbers keep their spelling through `jsonb` (`manDaysPerUnit` 0.5 stays `0.5`), so a re-read digest equals the written one. Pinned by `JsonbColumnTest`, `CanonicalJsonTest` and `JiraMappingTest`.

### Query plans

`EXPLAIN (ANALYZE, BUFFERS)` of the four timeline-view statements, on the compose database with the sample plan (1,000 active milestones, 349 links): 0.07 to 0.37 ms each (the team view's join a Bitmap Index Scan on `idx_milestones_team`, the others Seq Scans), none dominating a request (about 20 ms end to end): **no index is needed at this scale, and none was added**; revisit at tens of thousands of rows (method: `timeline.md` "Measured figures").

## Tables by feature

What the DDL does not say: locks, uniqueness, retention, the reasons. The columns and CHECKs are in the migration files (`MigrationChecksumTest` pins their bytes).

### Per-user permissions (V11)

`user_permissions` is the **grant** set: a row means held, no row not held (the opposite polarity of V5's disabled set), so the empty table needs no backfill and nobody starts with a right. The Kotlin `Permission` enum (`users/User.kt`) is the whitelist (no CHECK, the V5 precedent); `UserService.UserPermissions` is the Exposed table, a hard-delete join table like `user_disabled_features`.
`PUT /users/{id}/permissions` replaces the set wholesale inside one transaction that first locks the user row `FOR NO KEY UPDATE` (`replacePermissions`: concurrent PUTs serialize instead of racing on the primary key, and the previous set it returns is exact for the audit). `UserService.hasPermission` reads the table per call, never cached (`authorization.md` "Roles vs permissions"). `ON DELETE CASCADE` is inert (users are only soft-deleted); a soft-deleted user's rows stay, unread.

### Credential revision (V7)

`users.credential_revision` is an internal nonnegative BIGINT generation, initially zero. Every password update or reset and every conditional bootstrap rotation increments it atomically in SQL with the hash update; soft delete and role changes do NOT bump it (the access check compares the stored role separately; a delete is `user_gone`). It is not exposed in user DTOs.
What carries and compares it (signed tokens, pending MFA challenges, the per-request access check, a reset grant): `security.md` "JWT model", "The request and the grants"; `password_changed_at` is a timestamp, not an authorization boundary.

### Password reset tokens (V8)

Single-use grants (`security.md` "The request and the grants"): only the SHA-256 digest of the emailed token is stored (`token_hash` PK), with the account snapshot it was issued against and `expires_at`; `user_id` references `users` with `ON DELETE CASCADE`. A hard-delete table; expired rows are pruned opportunistically.

### Telemetry (V9)

`ops.telemetry_processes` and `ops.telemetry_samples` (`telemetry/TelemetryStore.kt`, `observability.md` "Telemetry") live in the `ops` schema. A process row is one JVM run (`role` is the constant `"app"`). `telemetry_samples` is ONE narrow table for every metric, `resolution` the sample width in seconds (raw: the sampler's real interval, 60..1800 and a divisor of 3600; hourly rollup: 3600; the tier is `resolution < 3600`, enforced by the CHECK), so a metric needs no migration, only `TelemetryMetrics.kt`. Timestamps are epoch-millis `BIGINT`;
the cluster section's rows are attributed to the process that took the lock. Writes go through `insertRowsIgnoringConflicts`, every statement under the transaction's `queryTimeout`.

**The prune is a hard-delete exception**: samples are regenerated, high-volume observations with no reader once old, so raw rows older than 7 days, hourly rows older than 90 and processes unseen for 90 days go (their samples cascade, `ON DELETE CASCADE`; an index on `process_id` keeps that cascade off a table scan). The prune runs inside the telemetry cluster transaction under `TELEMETRY_LOCK_KEY`, and a row exactly at its cutoff stays. `TelemetryStoreTest` and `TelemetrySamplerTest` empty `ops` before each test.

### The plan (V12)

`plan_state` (one row, `CHECK id = 1`: the plan's monotonic `revision` and the lock row), `work_streams`, `programs`, `projects` (DDL, constraints, uniqueness scopes: `planning-model.md`). Dates are `DATE` through `LocalDateColumn.kt` (each pair with a `CHECK` backstop); ids are `SERIAL`; every node has `owner_person_id INTEGER NOT NULL REFERENCES people(id)`.

**Every write of these tables, and of `milestones`, `dependencies`, `team_milestone_orders`/`team_order_state`, the work stream and program orders (V34), `public_holidays`, the `baselines` registry with its frozen rows and the milestone pin (`MilestoneService.pin`), runs in `withPlanWrite`** (`planning-model.md` "The lock protocol"). **This is the one deliberate PLAIN `FOR UPDATE` on a table the code treats as a lock row**: nothing references `plan_state` by a foreign key (no FK check can queue behind or in front of it) and its key never changes.
All plan writers serialize there, so the node services take no per-row locks, the delete's child count is race-free and the ranking compares `expectedRevision` atomically with `plan_state.ranking_revision` (V18). Reads (`PlanViewService`, `RoadmapViewService.view`) take the revision first, lock-free (`SNAPSHOT, readOnly`).

### The roadmap rank (V13)

`roadmap_entries (project_id PK → projects, position CHECK >= 1, uq_roadmap_entries_position UNIQUE (position) DEFERRABLE INITIALLY DEFERRED)` (`planning/RoadmapService.kt`; semantics: `planning-model.md` "The global project rank"). One row per RANKED project, none = unranked. **Positions are dense 1..n**, kept so by the two writers, both inside `withPlanWrite`: `replaceRanking` (`DELETE` all, then one `insertRows` with positions 1..n in the given order) and `removeFromRanking` (delete the row, then ONE `UPDATE … SET position = position - 1 WHERE position > ?`);
both then stamp `plan_state.ranking_revision`.

**`DEFERRABLE INITIALLY DEFERRED` is load-bearing**: an immediate unique constraint is checked row by row, so the sweep (and any reorder swapping two positions in one statement) can collide with a not-yet-updated neighbour depending on physical row order; deferred, the check runs once at commit, when the table is dense again. The cost: a genuine duplicate surfaces at COMMIT (only a bug can produce one: every writer holds the plan lock).
`project_id` has no `ON DELETE` rule: projects are only soft-deleted, and the delete hook removes the entry in the same transaction. A hard-delete table.

### The team milestone order (V17)

`team_milestone_orders (milestone_id PK, team_id, position CHECK >= 1, uq_team_milestone_orders_position UNIQUE (team_id, position) DEFERRABLE INITIALLY DEFERRED)` and `team_order_state (team_id PK, revision, updated_at)` (`planning/TeamOrderService.kt`; semantics: `planning-model.md` "The team milestone order").
The roadmap rank's shape, per team: one row per LISTED milestone, **positions dense 1..n per team**, kept so by the writers inside `withPlanWrite`: `replaceOrder` (`DELETE` the team's rows, one `insertRows` with positions 1..n) and `removeFromTeamOrders` (delete the rows, then one `UPDATE … SET position = position - 1 WHERE team_id = ? AND position > ?` per removed row, highest position first).
**`DEFERRABLE INITIALLY DEFERRED`** for the roadmap's reason: the sweep and a swap are single statements an immediate check can reject depending on physical row order (`TeamOrderLifecycleTest` pins the swap, the commit-time duplicate and the CHECK). `team_order_state.revision` is the plan revision at which the team's order was last written (the first write inserts the row, later ones update it; a removal never touches it): the order PUT's `expectedRevision` compares against it, so another team's reorder never stales this one. Both tables are hard-delete.

### The public holidays (V19)

`public_holidays` is Flow's registry, ported, with a real `DATE` (the `localDate` column), not Flow's `VARCHAR(10)`, and **no seed** (the `POLISH` preset endpoint is the path, `planning-model.md` "The calendar"). One global dictionary, unique per date (`uq_public_holidays_date`; a duplicate is `23505`, the central `409`, plan lock rolled back). Every create, delete and preset application is one `withPlanWrite`; the preset selects the year's existing dates under the lock and inserts the rest with `insertRowsIgnoringConflicts` (one statement).

### The capacity pools (V36, V37)

`capacity_pools` (`teams/CapacityPoolService.kt`): the `teams/` shape (soft delete, `uq_capacity_pools_name_active`) plus `is_default` (`uq_capacity_pools_default_active`, `ck_capacity_pools_default_active`); V36 seeds "General" as the default. `projects.pool_id` is NOT NULL, `milestones.pool_id` nullable (NULL = inherit), both FKs without `ON DELETE`. `team_capacity_periods.pool_split` is JSONB `{"<pool id>": <whole percent>}`, positive shares only, no FK; `ck_team_capacity_periods_pool_split` is `capacity_split_total(pool_split) = 100`.
**The three functions** (`default_capacity_pool_id()`, `default_capacity_split()`, `capacity_split_total(jsonb)`) are the schema's first non-trigger functions; their bodies name `public.capacity_pools` and `pg_catalog` only, so they run under a `pg_restore`'s EMPTY `search_path` (`CapacityPoolMigrationTest`). They back the column `DEFAULT`s, kept for a build that does not know the columns (a rollback, the tests' raw `INSERT`s); writers pass the pool explicitly.
V37 is the frozen side (`pool_split`, two `pool_id`), nullable, no FK; NULL = "not captured", never "General"; `ADD COLUMN` fires no row trigger, and the existing row triggers freeze the new columns too. A 2.0 capture (inserts only) writes all three; `BaselinePoolCaptureTest`.

### The baselines (V20)

`baselines` and its four row tables (`planning/BaselineService.kt`; semantics: `planning-model.md` "Baselines"). `plan_revision` is the plan revision the baseline EQUALS: the one its creation left behind (`revision + 1` inside `withPlanWrite`, which hands the block the OLD revision), so a view at it shows zero movement. The row tables are FROZEN ("Frozen rows"); every id column but `baseline_id` is a plain `INTEGER` (no FK); `ck_baseline_*` CHECKs mirror the live tables'.
V33 adds `dependency_count` and `capacity_period_count` to the header: NULL (both together, `ck_baselines_capture_counts`) = taken before 1.26 or by a build that does not know them, NOT captured, never zero. It replaces V20's header function and leaves V20's bytes; a 1.25 build on this schema writes NULL counts and no new rows.
Every write runs under the plan lock. Pinned by `BaselineTest`, `BaselineCopyTest`, `BaselineCaptureTest` (the copies, the triggers, a NULL-count header).

### The milestone pin (V25)

`milestones.pinned BOOLEAN NOT NULL DEFAULT FALSE` and `ck_milestones_pinned_scheduled CHECK (NOT pinned OR start_date IS NOT NULL)` (a pin needs dates). The pin is advice to the planner (`planning-model.md` "The pin"; `scheduling.md` "The auto-proposal"): a baseline does not freeze it (V20 is untouched) and it is no part of `schedule_revision`.

**The writers of `milestones.start_date`/`end_date` are exactly three, each keeping the CHECK true by clearing the pin on an unscheduled write:** `MilestoneService.schedule`, `writeSchedules` (`MilestoneScheduleWrite.kt`) and the insert of a new milestone (`insertMilestoneRow`; the clearing rule: "The pin"). `MilestoneService.pin` is the only writer that sets the flag TRUE, under `withPlanWrite` with the schedule PUT's guard re-run inside (`TeamService.lockedIsActiveManager`).
A new writer of the dates must clear the pin the same way, or the CHECK makes the miss a 500 (`MilestonePinTest`).

### The Jira sync tables (V21)

`jira_connections`, `jira_bindings`, `jira_observations`, `sync_runs` (`jira/JiraConnectionService.kt`; the registry is ADMIN only).

- `api_token` is the application's first encrypted-at-rest column (a `FieldCipher` envelope). `project_keys`, `mapping` and `discovery` are the first `jsonb` columns ("Jsonb and canonical JSON"): `project_keys` goes through `JsonArrays.kt`'s `stringArrayJson`/`parseStringArray`, and `mappingSet` is `mapping <> '{}'`. The site is a connection's identity: a PUT with another `siteUrl` is a 409, so the cloud id, discovery, mapping and bindings describe one site.
- `jira_bindings`: `ck_jira_bindings_node` (exactly one node column set, and it is the one the level names); `uq_jira_bindings_node_active` and `uq_jira_bindings_issue_active` (1:1 both ways over the ACTIVE rows); an index per node column; no `ON DELETE` rule (the nodes are only soft-deleted).
- `jira_observations` stores Jira's dates AS OBSERVED, so no start/end order CHECK exists (an end before the start is a deviation to show, not a row to refuse). `gone_reason` is written `OUT_OF_SCOPE` by the sweep and refined to `DELETED` or `FORBIDDEN` by the run's probe. `gone_probed_at` (V27) is the probe's last ANSWER (200, 404 or 403) for the current vanish, NULL until one comes, cleared with `gone`; a failed, cut or over-cap probe stays NULL and a later run retries it;
  V27 has no backfill, so a row flagged before it is probed by the next run (`JiraSchemaTest` pins the column and the CHECK).
- `sync_runs` has no FK on `connection_id` (the kind decides the table); `uq_sync_runs_running ON (kind, connection_id) WHERE finished_at IS NULL` is the single-writer claim, with `idx_sync_runs_connection`.
- **V22.** `poll_interval_minutes INTEGER DEFAULT 15` (`ck_jira_connections_poll_interval`: NULL = manual only, else 5..1440; the DEFAULT backfilled every existing connection).
  Its three `jira_bindings.ack_*` columns, unread and unwritten once the per-deviation acknowledgement (V28) replaced them, were dropped by **V30** (`JiraSchemaTest` pins their absence, `created_by_user_id` the one foreign key to `users` left): a build that still declares them can no longer run on the database, the build before it can, and the earlier whole-binding acknowledgement stamps survive only in a pre-upgrade dump.
- **V29, `jira_observations.gone_probed_key VARCHAR(50) NULL`:** the issue KEY the run's by-id probe last got with a 200 for a gone binding (NULL: no such answer, no backfill; the wire reason derived from it: "Jira run store"). **Deliberately no CHECK tying it to `gone` or `gone_probed_at`** (unlike V27): an older build still ran on this schema and clears those two without knowing this column, so such a constraint would fail its writes; readers take the key only from a gone, probed row and every writer that sets or clears `gone` resets it. No index;
  a gone, probed row may carry a stale key until its next re-ask. `JiraSchemaTest` pins the nullable `VARCHAR(50)`, that a non-gone row may hold it and that 51 characters is SQLSTATE 22001.
- Pinned by `JiraSchemaTest` (every CHECK, the partial indexes and the foreign keys of all four tables at the database), `JiraConnectionTest`, `JiraBindingTest`, `JiraBindingLifecycleTest`, `JiraBindingRaceTest`, `SyncRunServiceTest`, `SyncRunnerTest` and `EncryptedAtRestBootTest` (the backfill).

### The Jira census (V23)

`jira_issues`, keyed `(connection_id, issue_id)` with `ix_jira_issues_parent`, and `jira_connections.census_at` (when the child level was last fully censused; NULL for a connection that predates it, making its first run a full read). The mirror is the latest observed CENSUS of a connection's scope (the mapped levels plus the child level the roll-ups read): one row per issue, overwritten by every run, pruned by the run's sweeps, hard-deleted with its connection (a second hard-delete exception beside `jira_observations`). No soft delete, revision or plan lock.
The row is built by `CensusIssue.of` (`jira/JiraIssueStore.kt`), which fits every string to its column and clamps the points like an observation's estimate, so no statement fails on a site's odd value; written only by `JiraIssueStore` in `RUN_CHUNK` transactions. Pinned by `JiraSchemaTest` (the key, the foreign key, the CHECKs, the column widths, the index, the nullable `census_at`) and `JiraIssueStoreTest` (the `FOR SHARE` vs `FOR NO KEY UPDATE` race between a run's census write and the connection delete).

### The Jira deviation acknowledgements (V28)

`jira_deviation_acknowledgements`: "known, leave it" for ONE deviation of a Jira binding (`jira/JiraAcknowledgeService`; `jira-sync.md` "Acknowledge"). It is V26's shape with the Jira key: **one row per `(binding, kind)`**, because the deviation kernel raises each `DeviationKind` at most once per binding, so `uq_jira_deviation_acks_key ON (binding_id, kind)` is a plain unique index (both columns NOT NULL: no `NULLS NOT DISTINCT`, which V26 needs for its NULL sprint).
`ck_jira_deviation_acks_kind` pins the SHAPE of `kind` (`^[A-Z][A-Z_]{0,31}$`), not the vocabulary, so a new `DeviationKind` needs no migration and a stored kind the code no longer knows is ignored on read; `ck_jira_deviation_acks_fingerprint` is `^[0-9a-f]{64}$` (the per-line fingerprint, `fingerprintOf` of the one `Deviation`, severity included). `binding_id` is `INTEGER` (`jira_bindings.id` is `SERIAL`), `ack_by_user_id` `BIGINT`;
no `ON DELETE` rule: bindings and users are only soft-deleted, so unbinding keeps the rows as history (a re-bind makes a new binding id).

**Hard rows, no `marked_as_deleted`** (the `flow_capacity_acknowledgements` class): a withdrawal DELETEs, a re-acknowledge rewrites the stamp, the stored fingerprint is compared with the line's on every read (a stale row is an open line again); a line that leaves the list and returns identical stays acknowledged (no pruning). Not plan state: no plan lock, no revision. Pinned by `JiraSchemaTest` (the key, both foreign keys, both CHECKs and the NOT NULLs by SQLSTATE).

### The Flow sync tables (V24, V31)

`flow_connections`, the mirror (`flow_teams`, `flow_sprints`, `flow_members`), `flow_team_bindings` and three provenance columns on `team_capacity_periods` (`flow/FlowConnectionService.kt`; ADMIN registry).

- `base_url` is an exact origin the operator listed (the connection's identity: a PUT never changes it); `time_zone` an IANA id (instants are stored raw, the zone applies at read time); `api_token` the second encrypted-at-rest column (`ck_flow_connections_api_token` refuses plaintext, `_live` allows NULL on a deleted row only); `ck_flow_connections_poll_interval` NULL (manual only) or 5..1440, no column DEFAULT (the registry writes 60 when omitted); `teams_at` is the instant the last run replaced the mirror.
- The mirror is replaced wholesale per run, with no foreign key between the three tables (a run replaces them together); `FlowMirrorStore` fits every row to the column widths; `ix_flow_sprints_team (connection_id, flow_team_id, start_at)`. V31's `flow_teams.sprints_complete BOOLEAN NOT NULL DEFAULT FALSE` records whether that team's last supplied sprint snapshot was authoritative; false is the safe upgrade default.
- `flow_team_bindings`: `uq_flow_team_bindings_team_active ON (team_id)` (a team has one Flow team across ALL connections) and `uq_flow_team_bindings_flow_active ON (connection_id, flow_team_id)`, both over ACTIVE rows; no `ON DELETE` rule (all soft-deleted).
- `team_capacity_periods` gains `source` (`NOT NULL DEFAULT 'MANUAL'`, `ck_team_capacity_periods_source IN ('MANUAL','FLOW')`; every existing row is MANUAL), `flow_sprint_id` and `flow_sprint_name` (`ck_team_capacity_periods_flow_sprint` ties them to `source`: MANUAL with both NULL, or FLOW with both set).
- Pinned by `FlowSchemaTest` (every CHECK, the partial indexes, the keys and foreign keys by SQLSTATE), `FlowConnectionServiceTest`, `FlowMirrorStoreTest`, `TeamCapacityTest`.

### The capacity acknowledgements (V26)

`flow_capacity_acknowledgements` (`flow/CapacityAcknowledgeService.kt`; `flow-sync.md` "Acknowledge"). `sprint_id` is Flow's sprint id; **NULL is the binding's `TEAM_GONE` row** (the one deviation a gone team has), so `uq_flow_capacity_acks_key ON (binding_id, sprint_id) NULLS NOT DISTINCT` (Postgres 18, the V15/V21 idiom) makes the team row collide with itself. `ck_flow_capacity_acks_sprint` (NULL or >= 1) and `ck_flow_capacity_acks_fingerprint` (`^[0-9a-f]{64}$`).
**Hard rows, no `marked_as_deleted`** (a stamp like `jira_observations`): an un-acknowledge DELETEs, a re-acknowledge rewrites `fingerprint`, `ack_at` and `ack_by_user_id` (acknowledge-all deletes the named keys and re-inserts them in one multi-row statement, so those rows get new `id`s; both under the binding row lock); the stored fingerprint is compared with the row's on every read, so a stale row is simply an open one again.
**A row lives only while its deviation row is listed** (the prune: "Flow capacity acknowledgements"), so the table is bounded by the listed rows plus the plan-side residual of a deleted team. Not plan state: no plan lock or revision.

### The saved proposals (V32)

`saved_schedule_proposals` (`planning/SavedProposalService.kt`; semantics: `scheduling.md` "Saved proposals"). One row is the SERVER's own `CrossTeamProposal` (`document`) and, for a partial selection, its `ScheduleCheckResponse` (`check_document`, NULL = every move ticked), stored through `jsonb` and `canonicalJson`. `format` is `STORED_PROPOSAL_FORMAT`: a row of another format is UNREADABLE (never decoded); `StoredProposalFormatTest` fingerprints the two documents' serial shape (format 5, 2.0.0: the pool detail on weeks, moves and unplaced rows; 4, 1.38.0: the check lists `projects`).
`teams` is `[{id,name}]` as of the save and `selected` the ticked ids; `move_count`, `selected_count`, `passes` and `settled` repeat what the list shows, so it never reads a document.
No foreign key to a plan row (the proposal records what the plan was; its `state` is derived at read), only `created_by_user_id`. Immutable: no `updated_at`; names are not unique. Pinned by `SavedProposalTest` and `SavedProposalRetentionTest`.
