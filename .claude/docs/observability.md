# Observability

Owns: logging, the audit trail (the catalog of every audit event), the OpenTelemetry wiring and its shutdown ordering, the health probes, and the telemetry sampler with its ADMIN read API. Not here: the sync runs, the scheduler, the connection status and the failure codes (`sync.md`); who may call what (`authorization.md`); the log hygiene and secrets posture (`security.md`); the `ops` tables (`persistence.md`).

## Rules

The rules that bind every change in this area. The sections below hold the mechanics and the pinning tests.

- Security-relevant events are structured INFO logs on the dedicated `ch.nokillswit.audit` logger with the `AUDIT` marker, emitted via `audit("area.event", "key" to value, …)` (`audit/Audit.kt`); they ride the same Logback→OTel pipeline, so shipping them to a collector or SIEM is env-only.
- Audit fields travel as SLF4J key/values, not in the message text (assert with `hasKeyValue` from `TestEnvironment.kt`). Tested in `AuditTest` via a Logback `ListAppender` on the audit logger (the shared `LogCapture` helper in `TestEnvironment.kt`).
- When adding a security-relevant mutation or denial path, emit an `audit(...)` event alongside it and extend the catalog in the same change. The catalog grows with every planning mutation (work stream, program, project, milestone, schedule, dependency, rank, capacity: each gets its `area.event` names here in the commit that adds the route). Pure view state may stay unaudited, with a documented justification.
- The acting caller is `byUserId` everywhere except the auth lifecycle events (`login.*`, `logout`, `refresh.rejected`, `access.rejected`, `password_reset.*`), where `userId` identifies the account being authenticated.
- Never log secrets (passwords, tokens); emails and ids are fine ("Never log secrets" lists what asserts it).
- A non-fatal "this should never happen" event is a WARN with the `SHOULD_NEVER_HAPPEN` marker (`MarkerFactory.getMarker`) plus key/value attributes; they flow through the appender to OTel. Reserve it for branches that are genuinely unreachable by ordinary requests (no current usage; an "unreachable" branch easily turns out to be a routine denial path).
- Anything that must log during a stop belongs in an `ApplicationStopping`/`ApplicationStopped` handler, never in its own JVM hook (it would race the SDK again; "Shutdown ordering").
- Telemetry never records JVM arguments, environment variables, system properties, request paths with identifiers or any project data.
- The telemetry sampler must never be the reason something else is slow or down ("Failure isolation").

## Logging

`plugins/Monitoring.kt` installs Dropwizard metrics and the `CallId` plugin using `X-Request-Id`.

- A `Slf4jReporter` dumps the metrics to the `metrics` logger every `monitoring.reporterIntervalSeconds` (env `METRICS_REPORT_INTERVAL_SECONDS`: default **300**, `0` = reporter off with the meters still collected, otherwise 30..3600, anything else fails startup via `requireConfigInt`). A short interval is a main source of idle allocation and log volume (each dump formats the whole registry into dozens of lines the console logs exporter re-emits). Nothing in the repo (docs, e2e, tests) reads those lines; they are a look-back aid; pinned by `MonitoringReporterConfigTest`.
- The registry is a `TelemetryRegistry`: timers on a true sliding window of `telemetry.sampleIntervalSeconds`, capped at 300 s (the reservoir keeps ~16 bytes per timer update until it ages out, so the cap bounds the memory cost per request). It is published as `MetricRegistryKey`. Ktor's JVM metric sets are OFF (`registerJvmMetricSets = false`: its thread-states gauge dumped every thread on each reporter run; the telemetry sampler reads the MXBeans itself; "Telemetry").
- `CallId` honors a client-supplied `X-Request-Id` only when it is at most 64 URL-safe characters: ids reach logs and OTel attributes, so junk is ignored, not propagated.
- The sync runner's and the scheduler's log lines, all on `ch.nokillswit.sync`, are `sync.md` "Log lines".

### Database connection guards

WARN logs, no audit event (`persistence.md` "Connection pool").

Logger `ch.nokillswit.infra.db.LeakedSocketGuard`: `closed the socket of a broken database connection the driver had left open (backend pid
<pid>; its transaction rolls back)` each time the guard disposes a socket r2dbc-postgresql gave up on without closing (the r2dbc-postgresql
1.1.3 driver bug; it follows the driver's own `Connection Error` ERROR, e.g. "Response queue is full"); `leaked-socket guard disabled:
r2dbc-postgresql internals not found` once at boot (pool setup), if a driver upgrade renamed the internals it reads. A pooled session
the server ends under `idle_in_transaction_session_timeout` surfaces in Astrolabe only as a generic connection-closed error on its next
statement (in its own request or job); the `FATAL 25P03` naming the idle timeout is in the PostgreSQL log only. A statement the pool's
statement limit cancelled (`postgres.statementTimeoutSeconds`, SQLSTATE `57014`) is ONE WARN from `plugins/ErrorHandling.kt` (Ktor's application logger):
`Statement cancelled by the database time limit or the database did not answer while processing GET /api/v1/views/team/26` - the method and the path only, with no exception
object, so no SQL text, bound value, query string or stack reaches the log (an unrelated database failure still logs its ERROR with the trace).
No audit event (a failure, not a security event); the request answers the typed `500` and the telemetry panel counts it among the route's errors.
The client-side response deadline (`infra/db/ResponseDeadline.kt`, `persistence.md`) logs, on `ch.nokillswit.infra.db`, ONE WARN per discarded connection: `the database did not answer a <kind of exchange> within <bound>; the connection is discarded` (no SQL, no parameters); the request that met it answers the same typed `500` through the same one WARN above. A deadline 500 on a write (a non-GET) may have COMMITTED (the commit is in doubt): the WARN ends `; the write may have committed`, and no audit line exists for that request, so a client retrying it must be able to tell.
A `503` `urn:astrolabe:problem:schedule-busy` (every permit of the schedule kernel taken, `scheduling.md` "The kernel gate") is ONE WARN from `plugins/ErrorHandling.kt`: `Refused with 503 (urn:astrolabe:problem:schedule-busy) while processing POST /api/v1/schedule-proposals` (method and path, no exception); no audit event (an operational refusal, bounded by the per-user `schedule-proposal-run` bucket), nothing written.

### Never log secrets

Passwords and tokens never reach a log line or an audit field; emails and ids are fine. `security.md` "Log hygiene" holds the posture. What asserts it: `AuditTest`; `JiraConnectionTest`, `JiraTestConnectionTest`, `JiraBindingLifecycleTest`, `FlowConnectionTest` and `FlowTestConnectionTest` check that no audit line and no log line of a whole interaction (the audit trail and the root logger) carries a token or its Basic header; `SyncSchedulerTest` asserts the scheduler's lines with `LogCapture`; `FlywayLogTest` the startup JDBC URL line (`host:port/db` only).

## The audit trail

The catalog of every audit event, by area. What binds a new one is "Rules".

### Login, MFA and tokens

- `login.success` / `login.failure` (with `reason`: unknown_email/wrong_password/sso_only: an Okta-only account, `isOktaOnly`, is refused like an unknown email) /
  `login.lockout` (the throttle tripping) / `login.rejected_locked` (an attempt against a locked
  account) / `login.capacity_rejected` (an unseen identity cannot be admitted into the full
  throttle); login audits use `email` for ordinary identities and a fixed-size `emailDigest` for
  oversized submissions.
- `login.mfa_challenge` (email/userId/`evicted` — correct credentials, second factor pending; `evicted`: a count of this account's older challenges displaced) /
  `login.mfa_success` / `login.mfa_failure` (with `reason`:
  unknown_challenge/expired/wrong_code/too_many_attempts/user_gone/credential_changed) /
  `login.mfa_unavailable` (MFA enabled on a mail-less deployment → 503) /
  `login.mfa_capacity_rejected` (the pending challenge store is full → 429, no code sent) /
  `login.mfa_send_failed` (email/errorType).
- `login.sso_success` carries the linked `userId` when the one-time exchange issues a session; `login.sso_failure` a fixed failure reason. Neither carries a subject, token, code, state, nonce or full URL.
  The callback's reasons: `state_invalid`, `idp_error`, `authorization_code_invalid`, `token_exchange_failed`, `id_token_invalid`, `idp_unavailable` (provider unreachable or answering badly), `idp_busy` (all 8 provider-call permits taken: saturation, not an outage), `issuer_mismatch` (the discovery document's `issuer` is not the configured one; a WARN names both), `identity_not_linked`, `internal_error`.
  The exchange's: `handoff_invalid`, and with the linked `userId` `handoff_user_unavailable`, `handoff_credentials_changed`, `handoff_role_not_allowed`, `handoff_mfa_enabled`.
  `login.sso_capacity_rejected` (no fields) is a full state or handoff store answering `429`. A request off the issuer origin (a discovered endpoint, a caller URL) is the guard's `outbound.blocked` (scheme, host).
- The OIDC callback's OpenTelemetry server span keeps the route and status; query attributes are redacted before export (the provider sends its authorization code and state there).
- `logout`.
- `refresh.rejected` (with `reason`: invalid_or_expired/wrong_token_type/revoked/malformed/
  user_gone/credential_changed/replayed/sso_session_expired — `sso_session_expired`: an Okta-started session past its absolute lifetime; `replayed`: a rotated refresh token presented again after the replay grace,
  `revoked` a logout-revoked one or a rotation this instance no longer remembers).
- `access.rejected` (with `reason`: user_gone/revoked/credential_changed/roles_changed/malformed, `userId` - the
  token's claim, null when absent OR out of range - and `suppressed`; `plugins/Security.kt`) - the per-request access check (`TokenBlocklistService.accessVerdict`)
  refused an otherwise valid signed access token: the account was deleted, the token was logged out, the password was
  changed, the role was changed, or the token lacks a claim the check needs (a pre-deploy token). **Coalesced** like `rate_limit.exceeded` (its own `RateLimitAuditThrottle`): at most ONE event per user and reason per 60 s, `suppressed`
  counting the rejections folded into it since the previous one (0 on the first), so a stale token replayed on every request writes a line a minute;
  the keys are bounded by the accounts that ever held a signed token. Junk, expired, wrong-audience/`typ` and jti-less tokens never reach the check and emit nothing. Never the token.
- `refresh.replay_grace` (userId — a rotated refresh token presented again inside the grace
  (`security.refresh.replayGraceSeconds`) and answered with a fresh pair, at most twice per token; a lost response or a racing tab, or a replay).

### Passwords

- `password_reset.requested` (email) / `password_reset.unknown_email` (email) / `password_reset.throttled` (email) /
  `password_reset.capacity_rejected` (email - new identity at the full cooldown store, no async task started) /
  `password_reset.link_sent` (userId/email) / `password_reset.capped` (userId - the account already holds the maximum of 5
  unexpired links: nothing minted or sent, the request still answered 202) / `password_reset.stale_account` (userId - the
  account changed between the async task's lookup and the grant insert: nothing minted or sent) / `password_reset.send_failed` (email/errorType - the link never left; its grant is
  revoked) / `password_reset.rejected` (no fields - a confirm against an invalid, expired, used or stale grant, uniform; `reason=sso_linked` when the grant's account is Okta-only now) / `password_reset.refused` (userId/reason=sso_linked - a request for an Okta-only account: nothing minted or sent, still `202`) /
  `password_reset.completed` (userId - the confirm) / `password_reset.notification_failed` (userId/errorType - the post-reset
  notice; the reset stands) - the self-service reset trail, none of it carrying a token or password; the async task's events
  double as test barriers.
- `password.changed` (targetUserId/byUserId/selfChange) / `password.change_refused` (targetUserId/reason=sso_linked - the own change of an Okta-only account: `409` before the current password is checked) / `password.change_denied` (wrong or
  missing current password; per attempt, bounded by the lock: at most `security.lockout.threshold` per window per account),
  `password.change_locked` (targetUserId — the self change's lock tripped, once per lock),
  `password.change_rejected_locked` (targetUserId/`suppressed` — an attempt answered 429 while locked; coalesced to one per account per
  60 s, `suppressed` = rejections folded in since the last), `password.change_capacity_rejected` (targetUserId — the
  throttle store is full and the account untracked; 429).

### Users, permissions and people

- `user.features_changed` (byUserId/targetUserId/featuresFrom/featuresTo — only on an actual
  change).
- `user.permissions_changed` (byUserId/targetUserId/permissionsFrom/permissionsTo — comma-joined sorted `Permission` names, "" = none; only on an
  actual change, so an idempotent same-set re-PUT emits nothing; a permission is a rights path (`ROADMAP_EDITOR` ranks the projects and sets target
  windows), so it is its own trail line, the `user.features_changed` precedent; `PUT /users/{id}/permissions`, `users/UserSettingsRoutes.kt`).
- `user.sso_link_changed` (byUserId/targetUserId/linked — whether the account remains linked; only an actual binding change emits it, a promotion that clears the binding with `linked=false`) / `user.sso_link_refused` (byUserId/targetUserId/reason: sso_disabled/ineligible/identity_taken — a `409` of `PUT /users/{id}/sso`). Neither carries the subject.
- `user.language_changed` (the per-user language — byUserId/targetUserId + `from`/`to` codes;
  only on an actual change; `user.created` also carries `language` when
  non-default).
- `user.created` (byUserId/newUserId/email/roles — roles as STORED, i.e. the folded
  additional-roles set) / `user.updated` (name/email deltas, only when changed) /
  `user.roles_changed` (rolesFrom/rolesTo, both as stored) / `user.deleted`
  (byUserId/targetUserId) — the user events (`/api/v1/users`); a `POST /users` with `alsoCreatePerson` also emits `person.created` (below), after `user.created`, only once the shared transaction has committed.
- `person.created` (byUserId/personId/name/userId, nullable) / `person.updated` (byUserId/personId/name) / `person.link_changed`
  (byUserId/personId/userFrom/userTo, nullable user ids as STORED — only when a PUT actually changes the login link; a login link is a
  rights path, so it is its own trail line, the `team.manager_changed` precedent; it also transfers every team-manager grant and the ownership the person holds to the new login) / `person.deleted` (byUserId/personId) — every
  person mutation; a rejected save emits nothing.

### Teams and capacity

- `team.created` (byUserId/teamId/name/managerPersonId, nullable; colour, the palette key as stored) / `team.updated`
  (byUserId/teamId/name; colour, the key SENT, null when the PUT kept the stored one) / `team.manager_changed` (byUserId/teamId/managerFrom/managerTo, nullable PERSON ids as STORED —
  only when a PUT actually changes the manager; a manager assignment grants the team-scoped planning rights, so it is its own
  trail line, the `user.roles_changed` precedent) / `team.deleted` (byUserId/teamId/capacityPeriodCount — the ACTIVE capacity periods the delete cascaded, 0 for none) — every team mutation; a rejected save
  emits nothing.
- `team.capacity_period_created` (byUserId/teamId/periodId/effectiveFrom — ISO date/mdPerWeek — the Double as validated/wipLimit — the integer, `none` when the period has no limit; `POST /teams/{id}/capacity`) /
  `team.capacity_period_updated` (byUserId/teamId/periodId/effectiveFromFrom/effectiveFromTo/mdPerWeekFrom/mdPerWeekTo/wipLimitFrom/wipLimitTo — the values as STORED before and as written, `none` = no limit — and sourceFrom/sourceTo (`MANUAL`/`FLOW` before, always `MANUAL` after: a PUT on a Flow-imported period takes it over); only on an actual change: a same-values PUT of a MANUAL period is a 204 and emits nothing (the same PUT of a FLOW period is a change: it takes the period over), and a PUT without
  `wipLimit` that clears one audits `wipLimitTo=none`; both events also carry the split: `pools` on a created one, `poolsFrom`/`poolsTo` on an updated one (equal when the PUT sent none), `id:percent` pairs; `PUT /capacity-periods/{id}`) /
  `team.capacity_split_changed` (byUserId/teamId/periodId/poolsFrom/poolsTo/applyToLater; ONE line per period actually written by `PUT /capacity-periods/{id}/pool-split`, `id:percent` pairs by pool id, none for a no-op; `source` never changes) /
  `team.capacity_period_deleted` (byUserId/teamId/periodId; `DELETE /capacity-periods/{id}`) — every capacity mutation (`teams/TeamCapacityRoutes.kt`, the team manager's or ADMIN's write) — and `team.capacity_imported` (byUserId/teamId/bindingId/connectionId/createdIds/updatedIds/deletedIds — the period ids, comma-joined and sorted, "" = none — /skippedCount — the rows the apply left alone as `CHANGED`;
  ONE per `POST /integrations/flow/team-bindings/{id}/capacity-import`, emitted after the commit, also when every row was skipped; a 403/404/400 emits nothing of its own), accompanied by the per-period events above, VERBATIM with the provenance added:
  `team.capacity_period_created` gains `sourceTo=FLOW` and `pools` (the split it inherited), `team.capacity_period_updated` the same fields with `effectiveFromFrom=effectiveFromTo`, `wipLimitFrom=wipLimitTo` (the import keeps both), `sourceFrom=sourceTo=FLOW` and the sprint it was re-pointed or renamed to: `flowSprintIdFrom/To` (the id, `none` when the period had none) and
  `flowSprintNameFrom/To` (so an update that only re-points or renames is visible), `team.capacity_period_deleted` gains `sourceFrom=FLOW` (`flow/CapacityImportAudit.kt`; a hand-entered period never appears in any of them); a rejected one
  (403/404/409/400) emits nothing of its own (a 403 is the central `authz.denied`).

### Capacity pools

- `capacity_pool.created` (byUserId/poolId/name) / `capacity_pool.updated` (byUserId/poolId/name; only when a PUT actually changes the name or description, a same-values PUT writes and emits nothing) / `capacity_pool.default_changed` (byUserId/poolFrom/poolTo — the default pool ids as STORED, only when the flag actually moves; a `PUT /capacity-pools/{id}/default` on the current default is an idempotent no-op and emits nothing) / `capacity_pool.deleted` (byUserId/poolId) — every registry mutation (`teams/CapacityPoolRoutes.kt`, ADMIN only);
  a rejected one (400, 404, 409) emits nothing, a 403 is the central `authz.denied`.

### Plan nodes

- `work_stream.created` (byUserId/workStreamId/name/ownerPersonId) / `work_stream.updated` (byUserId/workStreamId/name) / `work_stream.owner_changed`
  (byUserId/workStreamId/ownerFrom/ownerTo — person ids as STORED, only when a PUT actually changes the owner: the new owner gains the whole subtree, so it is its own trail line) /
  `work_stream.closed` (…/endDate) / `work_stream.reopened` (…/endFrom) (an end date appearing / disappearing on a PUT) / `work_stream.deleted` (byUserId/workStreamId).
- `program.created` (byUserId/programId/workStreamId/name/ownerPersonId) / `program.updated` (byUserId/programId/name) / `program.owner_changed` (byUserId/programId/ownerFrom/ownerTo) /
  `program.moved` (byUserId/programId/workStreamFrom/workStreamTo — the work stream ids as STORED under the plan lock; `POST /programs/{id}/move`; a move to the current work stream emits nothing) / `program.deleted` (byUserId/programId).
- `plan.work_stream_order_changed` (`PUT /work-stream-order`) / `work_stream.program_order_changed` (`PUT /work-streams/{id}/program-order`) (byUserId/revisionFrom/revisionTo/orderFrom/orderTo, the second with `workStreamId` — the plan revisions around the write and the LISTED ids before and after as comma-joined text, "" = none listed;
  on EVERY accepted PUT, a no-op list and a reset (`[]`) included, since each bumps the plan revision; a stale 409, a 400 or a 404 emits nothing, a 403 is the central `authz.denied`; `planning/PlanOrderRoutes.kt`). The removals that keep the positions dense (a work stream's or program's delete, a program's move) are audited by `work_stream.deleted` / `program.deleted` / `program.moved` only (`plan-tree.md`).
- `project.created` (byUserId/projectId/programId/name/ownerPersonId/poolId) / `project.updated` (byUserId/projectId/name) / `project.owner_changed` (byUserId/projectId/ownerFrom/ownerTo) / `project.pool_changed` (byUserId/projectId/poolFrom/poolTo, only when a PUT or details PUT changes the stored pool) /
  `project.target_window_changed` (byUserId/projectId/startFrom/endFrom/startTo/endTo — ISO dates as STORED, null = no window; only when the window actually changes; `PUT /projects/{id}/target-window`) /
  `project.moved` (byUserId/projectId/programFrom/programTo — the program ids as STORED under the plan lock; `POST /projects/{id}/move`; a move to the current program is a no-op and emits nothing) /
  `project.deleted` (byUserId/projectId/milestoneCount/dependencyCount/dependencyIds/successorProjectIds — the number of ACTIVE milestones and of ACTIVE dependencies (either end, the project's own and its milestones') the delete cascaded, 0 for none; `dependencyIds` the cascaded link ids and `successorProjectIds` the distinct projects of those links' successors — the plans that lost a constraint, the deleted project included when it was a successor — both ascending and comma-joined, "" = none)
  — every plan-node mutation (`planning/*Routes.kt`); a rejected save (403/404/409/400) emits nothing of its own (a 403 is the central `authz.denied`).

### Milestones and dependencies

- `milestone.created` (byUserId/milestoneId/projectId/name/teamId/estimateMd — the estimate as the Double the client sent; poolId, the override, null = inherits) / `milestone.pool_changed` (byUserId/milestoneId/poolFrom/poolTo — the STORED override, null = inherits, only when a PUT changes it) / `milestone.updated` (byUserId/milestoneId/name/estimateMd) / `milestone.team_changed` (byUserId/milestoneId/teamFrom/teamTo — team ids as
  STORED, only when a PUT actually changes the team: it changes WHO may schedule the milestone and where the bar sits in the team view, so it is its own trail line, the `team.manager_changed` precedent; the dates stay) /
  `milestone.scheduled` (byUserId/milestoneId/teamId/startFrom/endFrom/startTo/endTo/revisionTo — ISO dates as STORED, null = unscheduled; only when the dates actually change — a no-op PUT still bumps the plan revision but emits nothing;
  `PUT /milestones/{id}/schedule`, the manager's/ADMIN's write, `teamId` the stored team the guard checked - for a batch-accept item (per team or cross-team) the milestone's own stored team -, `revisionTo` the plan revision it left behind) /
  `milestone.pinned` (byUserId/milestoneId/teamId/revisionTo — `PUT /milestones/{id}/pin` with `{pinned: true}`, only when the flag actually changes: a repeat bumps the plan revision but audits nothing) /
  `milestone.unpinned` (byUserId/milestoneId/teamId/revisionTo/`reason` — emitted ONLY when a stored pin went: `reason = REQUESTED` for `PUT /milestones/{id}/pin` with `{pinned: false}`, `reason = UNSCHEDULED` when an unscheduling write released it in the same statement: the single schedule PUT (after its `milestone.scheduled`) or a batch-accept item with the null pair (after that item's `milestone.scheduled`, `revisionTo` the batch's one revision); the Jira import's apply never unschedules, so it emits neither)
  / `milestone.deleted` (byUserId/milestoneId/projectId/dependencyCount/dependencyIds/successorProjectIds — the ACTIVE dependencies at either end the delete cascaded, 0 for none, their ids and the distinct projects of their successors, ascending and comma-joined, "" = none) — every milestone
  mutation (`planning/MilestoneRoutes.kt`, the create in `ProjectRoutes.kt`); a rejected one (403/404/409/400, a stale 409 included) emits nothing of its own (a 403 is the central `authz.denied`). A project delete's cascade is
  audited as `project.deleted` (with `milestoneCount` and `dependencyCount`) only; `GET /views/project/{id}` (like the other view GETs, `GET /views/team/{id}`, `GET /views/roadmap`, `GET /views/programs`, `GET /views/home`, `GET /views/team-load` and `GET /views/dependencies` included) is a read and emits no event.
- `dependency.created` (byUserId/dependencyId/projectId — the SUCCESSOR's project, the path project/predKind/predId/succKind/succId — `MILESTONE` or `PROJECT` and the id/type — FS, SS, FF or SF/lagDays — working days, negative = a lead; `POST /projects/{id}/dependencies`) /
  `dependency.updated` (byUserId/dependencyId/predKind/predId/succKind/succId — the ends as STORED under the plan lock/typeFrom/typeTo/lagFrom/lagTo — the type and lag before and after; `PUT /dependencies/{id}`; emitted ONLY when the type or lag actually changes — a no-op PUT bumps the plan revision but writes no row and emits nothing, like `milestone.scheduled`) /
  `dependency.deleted` (byUserId/dependencyId/predKind/predId/succKind/succId — the ends as STORED under the plan lock; `DELETE /dependencies/{id}`) — every dependency mutation (`planning/ProjectRoutes.kt`, `DependencyRoutes.kt`); a rejected one (403/404/409 duplicate or cycle/400)
  emits nothing of its own (a 403 is the central `authz.denied`); the cascade of a milestone or project delete is audited by `milestone.deleted` / `project.deleted` (their `dependencyCount`, `dependencyIds` and `successorProjectIds`) only — the cascade emits no `dependency.deleted` per link.

### Schedules, ranking, calendar and baselines

- `team.milestone_order_changed` (byUserId/teamId/revisionFrom/revisionTo/orderFrom/orderTo — the plan revisions around the write and the team's LISTED milestone ids before and after as comma-joined text, "" = none listed, i.e. the default order; on EVERY accepted `PUT /teams/{id}/milestone-order`, a no-op list and a reset (`[]`) included, since each bumps the
  plan revision and the team's order revision; the server cannot tell a menu move from a drag, both are the same PUT; a stale 409 or a 400 emits nothing, a 403 is the central `authz.denied`; `planning/TeamOrderRoutes.kt`). The removals that keep the positions dense (a milestone's team change or delete, its project's delete) are audited by `milestone.updated`/`milestone.team_changed`/`milestone.deleted`/`project.deleted` only.
- `team.schedule_batch_applied` (byUserId/teamId/revisionTo/acceptedCount/skippedCount/acceptedIds/skippedIds — the plan revision the batch left behind, the counts, and the ids as ASCENDING comma-joined text, "" = none; ONE per accepted `POST /teams/{id}/milestone-schedules`, an all-skipped batch included since it bumps the revision like any plan write)
  — plus `milestone.scheduled` per ACCEPTED item whose dates actually changed, with the single PUT's fields verbatim (byUserId/milestoneId/teamId/startFrom/endFrom/startTo/endTo/revisionTo, `revisionTo` the batch's one revision), so the trail reads the same whether a bar moved by drag or by batch; an item equal to its stored span audits no `milestone.scheduled`; an accepted item that unschedules a PINNED milestone also audits `milestone.unpinned` (`reason` `UNSCHEDULED`, listed with the milestone events below).
  A 400/404/409 (the `stale-revision` and the `stale-scope` refusals alike) emits nothing of its own, a 403 is the central `authz.denied` (`planning/TeamScheduleRoutes.kt`). **The cross-team accept `POST /schedule-proposals/accept`** (`planning/CrossTeamScheduleRoutes.kt`) emits the same events over the run's team SET:
  `milestone.scheduled` per changed item and `milestone.unpinned` per released pin, each with the item's STORED team as `teamId`, and ONE `team.schedule_batch_applied` PER ACCEPT TEAM (`acceptTeamIds`, else `teamIds`; ascending id) whose counts and ids cover the items whose stored team that team is, with the additive `runTeamIds` (the RUN's sorted set, comma-joined, so it can exceed the lines) so the N lines read as one accept;
  an accept team with no item gets a zero line (the lock was taken on its behalf), a run team outside the accept set none, a `GONE` or `NOT_ON_TEAM` item (another team's, skipped) is in no line and raises no `authz.denied` (the response carries it), and a 400/403/404/409 emits nothing of its own (`CrossTeamAcceptTest`).
- **No event: `POST /teams/{id}/schedule-proposal`** (`planning/TeamScheduleRoutes.kt`) is a computation - nothing is created, written or stored, no lock is taken and the plan revision does not move - so, like the view GETs, a proposal emits no audit event on success, nor do the cross-team run `POST /schedule-proposals`, `GET /schedule-proposals/teams` and `POST /schedule-proposals/check` (`planning/CrossTeamScheduleRoutes.kt`); `ScheduleProposalTest`, `CrossTeamProposalTest` and `ScheduleCheckTest` pin it;
  the run and the check have no 403 since 1.33.0, a 400/404 emits nothing. The audited step is the accept (`team.schedule_batch_applied` above).
- `roadmap.ranked` (byUserId/revisionFrom/revisionTo/orderFrom/orderTo — the revisions are the PLAN revision around the write, and `revisionTo` is also the ranking's new revision; the ranked project ids before and after as comma-joined text, "" = empty; on EVERY accepted `PUT /roadmap/ranking`, even one that keeps the
  order, since it bumps the plan revision, and the revision pair ties the line to the plan history; a stale 409 or a 400 emits nothing, a 403 is the central `authz.denied`; `planning/RoadmapRoutes.kt`). A project
  delete that compacts the rank is audited as `project.deleted` only.
- `public_holiday.created` (byUserId/holidayId/date/name/revisionTo — the ISO date and the trimmed name as stored, `revisionTo` the plan revision the write left behind; `POST /public-holidays`) / `public_holiday.deleted` (byUserId/holidayId/date/name/revisionTo — the removed row as STORED; `DELETE /public-holidays/{id}`) /
  `public_holiday.preset_applied` (byUserId/preset/year/addedCount/addedDates/revisionTo — `addedDates` the comma-joined ISO dates, "" with `addedCount` 0 when the year was already present: the write still bumps the plan revision, the conservative rule; `POST /public-holidays/apply-preset`) — every holiday mutation
  (`planning/PublicHolidayRoutes.kt`, ADMIN only); a rejected one (403/404/409/400) emits nothing of its own (a 403 is the central `authz.denied`). Each is a plan write, so `revisionTo` ties the line to the plan history (`planning-model.md` "The calendar").
- `baseline.created` (byUserId/baselineId/name/revisionTo/milestoneCount/projectCount/dependencyCount/capacityPeriodCount — `revisionTo` the plan revision the create left behind, which the baseline equals, and the counts the rows it froze, the links and capacity periods included since 1.26; `POST /baselines`) / `baseline.updated` (byUserId/baselineId/nameFrom/nameTo/descriptionChanged/revisionTo; `PUT /baselines/{id}`, emitted ONLY when the name or description actually changes — a no-op PUT still bumps the plan revision but emits nothing, like `milestone.scheduled`)
  / `baseline.deleted` (byUserId/baselineId/name/revisionTo — the name as STORED; `DELETE /baselines/{id}`, the soft delete) — every baseline mutation (`planning/BaselineRoutes.kt`, ADMIN or `ROADMAP_EDITOR`); each is a plan write, so `revisionTo` ties the line to the plan history. A rejected one (400/404/409 name or cap) emits nothing of its own (a 403 is the central `authz.denied`); the reads (`GET /baselines`, `GET /baselines/{id}`, the views' `?baseline=` overlays and `GET /views/baseline/{id}`) emit none - a `400` `unknown-baseline` or a `404` is an answer, not a security event.
- `schedule_proposal.saved` (byUserId/savedProposalId/name/teamIds/asOf/revision/moveCount/selectedCount/prunedIds - `teamIds` and `prunedIds` ascending comma-joined text ("" = none pruned), `revision` the plan revision the run was computed at, which a save does NOT move; `POST /saved-schedule-proposals`, `planning/SavedProposalRoutes.kt`) / `schedule_proposal.deleted` (byUserId/savedProposalId/name - the name as STORED; `DELETE /saved-schedule-proposals/{id}`).
  Not plan writes, so no `revisionTo`. A rejected save or delete (400/404/409) emits nothing of its own (a 403 is the central `authz.denied`) and the reads (`GET /saved-schedule-proposals`, `GET /saved-schedule-proposals/{id}`) emit none; a prune is reported on the save's line, not as a delete event (`SavedProposalTest`, `SavedProposalRetentionTest`).
### Project outlines

- `outline.edited` (byUserId/projectId/revisionFrom/revisionTo/nodeCount/entryCount; `PUT /projects/{id}/outline`, `planning/OutlineRoutes.kt`) is emitted ONCE per editing burst, not per save: on the first save, a save by another login than the stored `updated_by_user_id`, or one more than ten minutes after the stored `updated_at` (decided from the row, so it holds across replicas).
  The draft is not plan state, so no `revisionTo` of the plan; `revisionFrom`/`revisionTo` are the OUTLINE's own. A rejected save (400/404/409) emits nothing of its own (a 403 is the central `authz.denied`) and the read emits none (`OutlineTest`).

- `outline.applied` (byUserId/projectId/versionId/number/outlineRevisionFrom/outlineRevisionTo/revisionTo/createdCount/updatedCount/createdIds/updatedIds - `revisionTo` the PLAN revision the apply left behind, the outline revisions the draft's, the ids ascending comma-joined, "" = none; `POST /projects/{id}/outline/apply`, `planning/OutlineApplyRoutes.kt`) is ONE line per apply, emitted after the commit, also when nothing changed (a version is frozen and the plan bumped).
  It is followed by the `milestone.created` and `milestone.updated` lines a hand edit emits, one per milestone written (`name`/`estimateMd` the values after the apply, `poolId` null). A refusal (400/404/409) emits nothing of its own (a 403 is the central `authz.denied`) and the version reads emit none (`OutlineApplyTest`, `OutlineApplyGuardsTest`).

### Jira connections and mapping

- `jira.connection_created` (byUserId/connectionId/name/host/`pollIntervalMinutes` (null = manual only) — the connection's name and the site's HOST only, e.g. `stub-sample.atlassian.net`; never the token, the account email or the project keys; `POST /integrations/jira/connections`) / `jira.connection_updated` (byUserId/connectionId/name/host/`pollIntervalMinutes`/`tokenRotated` — a boolean, `true` only when the PUT carried a token; the token is never a field; `PUT …/{id}`, emitted on every accepted PUT)
  / `jira.connection_deleted` (byUserId/connectionId/name/host — the row as STORED — /bindingsUnbound/runsDeleted, counts; `DELETE …/{id}`, the soft delete, which also nulls the token and hard-deletes the connection's runs and its census mirror `jira_issues`: no audit field, only the INFO line `Jira connection {id} deleted: {n} census rows removed` on `ch.nokillswit.jira.JiraConnectionService`, logged after the commit and only when `n > 0`; a count, never a key or summary)
  — every connection mutation (`jira/JiraConnectionRoutes.kt`, ADMIN only); a rejected one (400/404/409 name or site) emits nothing of its own (a 403 is the central `authz.denied`), and the reads emit none. `JiraConnectionTest` also asserts that no audit line and no log line of the whole interaction contains the token.
- `jira.connection_tested` (byUserId/connectionId/host/ok/failedProbes/`recorded`/`stub` (true when the development Jira stub answered: a `stub-` site in development) — one per Test connection, `POST /integrations/jira/connections/test` (ad hoc: `connectionId` null) and `…/{id}/test`;
  `host` is the site's HOST only, `ok` the verdict (every REQUIRED probe passed), `recorded` whether the result was stored on the connection (false for an ad-hoc test, or when an edit of the connection raced the test), `failedProbes` the names of every failed row, optional ones included, but not the `SKIPPED` rows (not run because `tenant_info` failed, so a down host lists `["tenant_info"]` alone), e.g. `["field"]`, `["stored_token"]` when the stored token cannot be decrypted;
  never the token, the account email, the project keys or a URL; `jira/JiraTestRoutes.kt`, ADMIN only. Emitted for a failing test as well — the failure is a row in a `200`, not an error; a 400/403/404/429 emits nothing of its own (a 403 is the central `authz.denied`, a 429 the central `rate_limit.exceeded` on the `jira-test` bucket)). `JiraTestConnectionTest` asserts that no log line of the whole interaction — the audit trail and the ROOT logger — contains the token or its Basic header.
- `jira.mapping_changed` (byUserId/connectionId/`beforeSha256` (null for a connection that had no mapping)/`afterSha256` — the SHA-256 of the canonical mapping document before and after, never the document, a field id or a name; `PUT /integrations/jira/connections/{id}/mapping`, ADMIN only, `jira/JiraMappingRoutes.kt`; emitted on every accepted PUT, an unchanged document included (the two digests are then equal), none for a 400/403/404/409). Peek (`GET …/{id}/peek`) is a read and emits no audit event; `JiraMappingTest` asserts both.

### Jira bindings, acknowledge and import

- `jira.binding_created` (byUserId/bindingId/connectionId/level/nodeKind/nodeId/issueId/issueKey; `POST /integrations/jira/bindings`, `jira/JiraBindingRoutes.kt`, emitted AFTER the commit) / `jira.binding_released` (byUserId/bindingId/connectionId/level/nodeId/issueKey/`reason` = `NODE_GONE`; one per dead-node binding a bind soft-deleted on the way - byUserId is the caller whose bind released it, the audit is emitted after the commit so a rolled-back bind never claims a release)
  / `jira.binding_deleted` (byUserId/bindingId/connectionId/level/nodeId/issueId/issueKey; `DELETE /integrations/jira/bindings/{id}`, the soft delete).
- `jira.deviation_acknowledged` (byUserId/bindingId/connectionId/level/nodeId/issueKey/`kind`/`severity`/`fingerprint` - ONE line per stamped LINE, its own (per-line) fingerprint, the same fields whether the request named a kind or not; `POST /integrations/jira/bindings/{id}/acknowledge`, `jira/JiraAcknowledgeRoutes.kt`, emitted AFTER the commit) / `jira.deviations_acknowledged` (the batch line of the KIND-LESS call only:
  the common fields + `count` (the lines stamped)/`kinds` (comma-joined, kernel order)/`listFingerprint` (the item's list fingerprint the client sent); emitted AFTER the commit and BEFORE the per-line lines; a call with a `kind` emits none) / `jira.deviation_unacknowledged` (byUserId/bindingId/connectionId/level/nodeId/issueKey/`kind`/`fingerprint` - ONE line per cleared row, the stored kind name (a retired kind stays a name) and its stored fingerprint, no `severity`: the withdrawal recomputes nothing;
  `DELETE …/{id}/acknowledge[?kind=]`) / `jira.deviations_unacknowledged` (the kind-less DELETE only: the common fields + `count`/`kinds`, BEFORE the per-row lines); a 400, 403, 404 or 409 emits none of its own (a 403 is the central `authz.denied`); `JiraAcknowledgeTest` asserts the lines, their order and the silence of a refused request, `JiraAcknowledgeLinesTest` the per-line forms (exactly one row line and no batch line with a `kind`; the batch line with its `count`/`kinds` before the row lines without one)
  and the `authz.denied` of an outer-guard refusal, `JiraAcknowledgeRaceTest` the one of a refusal under the lock.
- `jira.import_applied` (byUserId/connectionId/workStreamId/`ownerPersonId` (the dialog's owner of the created programs and projects)/`ownerOverridePersonIds` (the distinct per-row owners (`overrides.ownerPersonId`) actually applied to a created program or project, ascending comma-joined, "" = none:
  an ownership grant hands rights over a subtree)/`revisionTo` (the plan revision the import left behind)/createdCount/boundCount/skippedCount/programIds/projectIds/milestoneIds (the CREATED nodes)/scheduledIds (the created milestones given Jira's dates)/bindingIds (every binding written, created and bound rows) - ids ASCENDING comma-joined text, "" = none - and `excludeDone` (boolean, false without a filter) and `updatedWithinDays` (a number, or null): the filter the apply read under, never any Jira text;
  `rootLevel` (`PROGRAM` or `PROJECT`) and `rootNodeId` (the root node's id), both null for a whole-scope import; `confirmedMatchBindingIds` (the bindings made through a CONFIRMED suggested match, ascending comma-joined, "" = none: ids only; they are in `bindingIds` too - a rename-tolerant link is the user's own act, so it is named on the line); ONE line per accepted `POST /integrations/jira/connections/{id}/import`, emitted AFTER the commit, an all-skipped apply included since it bumps the revision;
  the `team.schedule_batch_applied` idiom instead of a line per node; one `jira.binding_released` per dead-node holder it released precedes it, same fields as the bind's).
- A refused or rolled-back apply emits nothing of its own (a 403 is the central `authz.denied`); a whole-scope preview emits none.
- `jira.import_previewed` (byUserId/connectionId/`rootLevel` (`PROGRAM` or `PROJECT`)/`rootNodeId`/`rowCount` (the count of rows the answer carries, the root excluded) - ids and a count only, no key, name or summary): ONE line per ANSWERED `POST /integrations/jira/connections/{id}/import-preview` that carries a `root`, emitted just before the `200`, so a bind, a rooted preview and an unbind cannot read a subtree unseen (`authorization.md`); a refused rooted preview (400/403/404/409/429/502) emits none of its own, and a preview with no root none at all.
- Tests: `JiraImportApplyTest` and `JiraImportApplyChangesTest` assert the fields, `JiraImportChildrenApplyTest` the rooted ones, `JiraImportSuggestionsTest` `confirmedMatchBindingIds`, `JiraImportChildrenPreviewTest` the `jira.import_previewed` line, its fields and its absence on a refusal.
- A rejected bind (400/403/404/409/502) emits nothing of its own (a 403 is the central `authz.denied`) and the reads emit none.
- A connection delete adds `bindingsUnbound` (the count of its ACTIVE bindings unbound with it) to `jira.connection_deleted`; those bindings get no event of their own.
- Tests: `JiraBindingLifecycleTest` asserts every field of `binding_created` (byUserId/bindingId/connectionId/level/nodeKind/nodeId/issueId/issueKey), `binding_released` (incl. connectionId and level)
  and `binding_deleted`, the order (release before create), the ROLLBACK case (a release followed by a refused bind - a live holder met after the dead one - leaves the dead binding active and emits neither `binding_released` nor `binding_created`), and that no line of the audit trail or the root logger carries the token or its Basic header; `JiraBindingGuardRaceTest` that a bind or unbind refused under a lock emits none.

### Flow connections and team bindings

- `flow.connection_created` (byUserId/connectionId/name/host/`pollIntervalMinutes` — the connection's name and the Flow origin's HOST (and port) only, e.g. `flow-stub:8080`; never the token or the scheme; `POST /integrations/flow/connections`) / `flow.connection_updated` (byUserId/connectionId/name/host/`pollIntervalMinutes`/`tokenRotated`, emitted on every accepted PUT; the token is never a field)
  / `flow.connection_deleted` (byUserId/connectionId/name/host — the row as STORED — /`bindingsUnbound`/`runsDeleted`/`acknowledgementsDeleted` (the bindings' capacity acknowledgements hard-deleted with the connection), counts; `DELETE …/{id}`, the soft delete that nulls the token and takes the connection's bindings, runs, mirror and acknowledgements with it;
  the mirror's row count is only the INFO line `Flow connection {id} deleted: {n} mirror rows removed` on `ch.nokillswit.flow.FlowConnectionService`, after the commit) — every connection mutation (`flow/FlowConnectionRoutes.kt`, ADMIN only); a rejected one (400/404/409) emits nothing of its own (a 403 is the central `authz.denied`) and the reads emit none. `FlowConnectionTest` and `AuditTest` assert the fields and that no audit line or log line of the whole interaction contains the token.
- `flow.connection_tested` (byUserId/connectionId/host/ok/failedProbes/`recorded` — one per Test connection, `POST /integrations/flow/connections/test` (ad hoc: `connectionId` null) and `…/{id}/test`, the `jira.connection_tested` shape: `host` is the Flow HOST only, `ok` the verdict, `recorded` whether it was stored on the connection, `failedProbes` the failed row names but not the `SKIPPED` ones (a Flow that rejects the token lists `["me"]` alone), `["stored_token"]` when the stored token cannot be decrypted;
  never the token or a URL; `flow/FlowTestRoutes.kt`, ADMIN only; emitted for a failing test too; a 400/403/404/429 emits nothing of its own, the 429 being the central `rate_limit.exceeded` on the `flow-test` bucket). `FlowTestConnectionTest` asserts that no log line of the whole interaction — the audit trail and the ROOT logger — contains a token.
- `flow.team_bound` (byUserId/bindingId/connectionId/teamId/flowTeamId/`via` = `link` or `match`; `POST /integrations/flow/team-bindings` and each link of "Link all suggested", `flow/FlowTeamBindingRoutes.kt`, emitted AFTER the commit; ids only - never a team's name or the Flow team's)
  / `flow.team_unbound` (byUserId/bindingId/connectionId/teamId/flowTeamId/`reason` = `UNLINKED` for `DELETE /integrations/flow/team-bindings/{id}`, `TEAM_GONE` for a binding released because its Astrolabe team was deleted - emitted before the `flow.team_bound` of the link that released it) / `flow.teams_matched` (byUserId/connectionId/`boundCount`/`bindingIds` (comma-separated)/`skippedNoMatch`/`skippedAlreadyBound`;
  `POST /integrations/flow/connections/{id}/team-bindings/match`, ADMIN only, one per call even when nothing was linked, plus one `flow.team_bound` per link). Tests: `AuditTest`, `FlowTeamMatchTest`, `FlowTeamBindingTest`.

### Flow capacity acknowledge

- `flow.capacity_deviation_acknowledged` (byUserId/bindingId/connectionId/teamId/flowTeamId/`sprintId` (the Flow sprint id, or `none` for the team's own `TEAM_GONE` row)/`kind`/`severity`/`fingerprint`; `POST /integrations/flow/team-bindings/{id}/acknowledge`, `flow/CapacityAcknowledgeRoutes.kt`, emitted AFTER the commit; ids and the hash only - never a team's or sprint's name) / `flow.capacity_deviations_acknowledged` (the batch line of `POST …/team-bindings/{id}/acknowledge-all`:
  byUserId/bindingId/connectionId/teamId/flowTeamId/`count`/`sprintIds` (the named rows in the request's order, comma-joined, `none` for the team's own row); emitted AFTER the commit and BEFORE the one `flow.capacity_deviation_acknowledged` line per row (the single write's fields), then the cleared line; a 400, 403, 404 or 409 emits none) / `flow.capacity_deviation_unacknowledged` (byUserId/bindingId/connectionId/teamId/flowTeamId/`sprintId`/`fingerprint` - the one cleared;
  `DELETE …/acknowledge?sprintId=`, no `kind`/`severity`: the withdrawal recomputes nothing) / `flow.capacity_deviations_unacknowledged` (the batch line of `POST …/team-bindings/{id}/unacknowledge-all`: byUserId/bindingId/connectionId/teamId/flowTeamId/`count`/`sprintIds` (the named rows in the request's order, comma-joined, `none` for the team's own row); emitted AFTER the commit and BEFORE the one `flow.capacity_deviation_unacknowledged` line per row (the single withdrawal's fields:
  `sprintId`/`fingerprint` - the one cleared); no cleared line, nothing is pruned; a 400, 403, 404 or 409 emits none; tests `CapacityUnacknowledgeAllTest`) / `flow.capacity_acknowledgements_cleared` (byUserId (the acknowledging caller for `via=acknowledge`; for `via=capacity` the login whose capacity write brought the rows in line;
  for `via=run` the login that asked for the run, NULL for a scheduled one)/bindingId/connectionId/`count`/`sprintIds` (the Flow sprint ids of the rows that lost their acknowledgement because they are no longer listed, ascending, comma-joined, `none` for the team's own `TEAM_GONE` row)/`via` = `run`, `acknowledge` or `capacity`/`runId` (a run only);
  ONE line per binding that lost rows, emitted AFTER the commit - after the acknowledge's own line, after the run's mirror replace, or (`via=capacity`, the listener `configureFlow` registers on `teams/`'s capacity-write seam) after the capacity write's own audit line (`team.capacity_period_*` or `team.capacity_imported`) and before its response; none when nothing was pruned; ids only).
- A capacity write whose listener fails logs one WARN on `ch.nokillswit.teams.CapacityWriteListeners` (team id and exception class, never a message).
- A 400, 403, 404 or 409 emits none of its own (a 403 is the central `authz.denied`).
- Tests: `CapacityAcknowledgeTest` (every field, the silence of a refused request), `CapacityAcknowledgePruneTest` (the cleared event's fields for a requested run, a scheduled run, an acknowledge, a capacity PUT and the import apply), `CapacityAcknowledgeRaceTest`; `TeamCapacityTest` the failing listener's WARN.

### Sync requests

- `jira.sync_requested` (byUserId/connectionId/runId; `POST /integrations/sync/runs`, `sync/SyncRoutes.kt`, emitted after the claim committed and before the run starts - the ONE audit event of the sync; a refused request (400/403/409) emits none of its own, a 403 is the central `authz.denied`, and a throttled one (429, the per-user `sync-run` bucket) is only the coalesced `rate_limit.exceeded`).
- A run's OUTCOME is deliberately not an audit event: it is the `sync_runs` row and a log line on `ch.nokillswit.sync` (operational, like the telemetry sampler; `sync.md` "The runner").
- The run's node sweep reuses `jira.binding_released` (the fields above plus `runId`; `byUserId` is the login that asked for the run, null for a scheduled one; `reason` = `NODE_GONE`), emitted after the sweep's transaction committed, one per released binding. `JiraRunTest` asserts both.
- `flow.sync_requested` (byUserId/connectionId/runId; the SAME `POST /integrations/sync/runs` route with `kind` FLOW - `sync/SyncRoutes.kt` emits `"${kind.lowercase()}.sync_requested"`, so Jira's name is unchanged - after the claim committed and before the run starts; a refused or throttled request emits none of its own, and a scheduled run audits nothing). A Flow run's outcome is, like Jira's, the `sync_runs` row and a log line on `ch.nokillswit.sync` (`sync.md` "The runner"); `SyncRunRoutesTest` asserts the event.

### Platform

- `bootstrap.admin_password_rotated` (userId/email — the fixed seed-admin email, never the password or
  its hash; `infra/db/Bootstrap.kt`, only when `ADMIN_INITIAL_PASSWORD` actually replaced the seed
  hash, so an idempotent re-boot emits nothing) — the boot-time credential event, so an admin-password reset leaves a trail beyond a log line
  (`crypto.reencrypted`, below, is the other).
- `crypto.reencrypted` (rows/label/rotating — the boot-time encryption-at-rest backfill, `infra/db/Bootstrap.kt`: `rows` the rows wrapped or, with `rotating` true, re-encrypted under the current key, `label` the owning service's noun (`Jira API token`); only when a pass touched rows, so an idempotent re-boot emits nothing; counts and a noun, never a value; `security.md` "Encryption at rest").
- `authz.denied` (every 403, from the `ForbiddenException` handler in `plugins/ErrorHandling.kt`,
  with method/path/byUserId/detail — `path` is the request path only, never the query string).
- `rate_limit.exceeded` (bucket/method/path/suppressed, plus `byUserId` on the per-USER buckets — a token bucket (`plugins/RateLimits.kt`: per-IP login, sso, sso-callback, refresh,
  password-reset, password-reset-confirm, mfa, ready, jira-test, flow-test; per-user telemetry, jira-bind, jira-import, password-change, sync-run, schedule-proposal-save, schedule-proposal-run) rejected the request with a 429, emitted from the 429 status handler in
  `plugins/ErrorHandling.kt`; `bucket` is stamped by the bucket's own `requestKey`. **Coalesced**
  (`RateLimitAuditThrottle`): at most ONE event per bucket per 60 s, `suppressed` counting the rejections folded into it
  since the previous event (0 on the first), so an unauthenticated flood writes a line a minute per bucket instead of one
  per request; keyed by bucket only (per-IP buckets), so memory is bounded whoever floods. The per-USER buckets are keyed by
  `<bucket>:<userId>` instead and carry `byUserId` -- the server-minted claim of a verified token, never client text; only a signed-in
  account reaches that key, so the key space is the account count. The client address is deliberately NOT a field
  (behind a proxy it is `X-Forwarded-For`-derived, i.e. attacker-chosen text; the ingress log has it), nor is the
  query string. The per-account lockout's 429s are their own `login.lockout`/`login.rejected_locked` events and do not
  emit this).
- `outbound.blocked` (scheme/host ONLY — never the full URL) — a rejection by `infra/outbound/OutboundGuard.kt`'s host
  allow-list or address-range check ONLY, emitted by `GuardedDns` and the origin interceptor (`auditBlockedOutbound`) on the guarded client's every outbound call (the Jira sync, the Flow sync, `flow/Flow.kt`, and the SSO provider transport, `auth/sso/SsoHttp.kt`, are the consumers; `security.md` "Outbound HTTP calls"). The SSO consumer also emits it, scheme and host only, for a URL off the issuer origin that its own check refuses (`auditSsoOriginRefusal`). A DNS failure (the resolver throwing, or an empty answer, for an allow-listed host) is
  not a rejection and emits no audit event: `GuardedDns` logs a WARN per attempt, `DNS resolution failed for allow-listed outbound host
  <host>` (logger `ch.nokillswit.outbound`, host only) and the call is retried like any other IO failure.

## OpenTelemetry

Files: `plugins/OpenTelemetry.kt`, `core/.../OpenTelemetry.kt`.

`plugins/OpenTelemetry.kt` installs `KtorServerTelemetry` and obtains the SDK via
`getOpenTelemetry("astrolabe")` from the `core` module.
The SDK is also wired for **logs**: a
Logback `OpenTelemetryAppender` (`server/src/main/resources/logback.xml`, the sole root appender
— re-adding STDOUT would double every line, since the interim `console` logs exporter already
prints to System.out) bridges every SLF4J log into the OTel logs SDK, and
`configureOpenTelemetry` (`plugins/OpenTelemetry.kt`) installs the appender (flushing the
pre-install boot-log buffer) while `getOpenTelemetry` (`core/.../OpenTelemetry.kt`) sets the
interim exporter to `console`. Defaults are set via `addPropertiesSupplier` (the lowest-precedence
config tier) on purpose, so the sink can be redirected to a collector by env alone with no
code change — set `OTEL_LOGS_EXPORTER=otlp` + `OTEL_EXPORTER_OTLP_ENDPOINT` (the
`opentelemetry-exporter-otlp` dep is already on the classpath); `OTEL_TRACES_EXPORTER` likewise.
Metrics and traces exporters default to `none` (`otel.metrics.exporter`/`otel.traces.exporter`).

### Shutdown ordering

JVM shutdown hooks run concurrently and unordered. The
OpenTelemetry autoconfigure SDK registers its own hook (flush + close the logs pipeline) and Ktor's
`start(wait = true)` registers another (it fires `ApplicationStopping`, where a component may audit a final event); with both live, the SDK often closed first and every audit line
emitted during Ktor's stop was silently dropped (the DB release still happened; only the log line
vanished). So `getOpenTelemetry` (`core`) calls `disableShutdownHook()` and `configureOpenTelemetry`
registers `TelemetryShutdown`'s hook instead: it waits (bounded, 20 s) for `ApplicationStopped` — the end of
Ktor's stop — and only then closes the SDK. Ktor raises an event's handlers in subscription order, so the
latch handler is subscribed from inside the `ApplicationStarted` handler (after every module has subscribed its
own `ApplicationStopped` work — the pool dispose) and therefore runs last. The 20 s sits
in a budget: Ktor grace + timeout ≈ 11 s by default, and 20 s + the SDK's ≤10 s `close()`
equals the Kubernetes default `terminationGracePeriodSeconds` (30 s), so `k8s/app-deployment.yaml` sets 45 s
(`JvmMemoryFlagsTest` asserts it is at least `STOP_WAIT_SECONDS` + 10 s + 15 s; compose's `app` sets `stop_grace_period: 45s` against the same bound, its 10 s default would SIGKILL mid-flush) — raising Ktor's shutdown timeout or
lowering the pod's grace must revisit `STOP_WAIT_SECONDS`; if the application never finished starting (a boot failure)
there is no Ktor stop to wait for and it flushes at once, so the failure's own lines export. Pinned by `ShutdownAuditTest`: a forked child JVM (a real Netty
server + the real `configureOpenTelemetry`) gets `kill -TERM` and its stdout must hold the line its
`ApplicationStopping` handler audited (not `Process.destroy()`, which closes the child's pipes first).

## Health probes

Files: `plugins/Health.kt`.

`GET /api/v1/health` answers `{status: ok}` whenever the
process serves requests (the image's `HEALTHCHECK`, the compose healthcheck, the k8s liveness
probe); `GET /api/v1/ready` additionally round-trips the database (one `SELECT` on `users`, 3 s
budget) and answers a `503` problem while it fails (the k8s readiness probe and the e2e global
setup wait on it). Both are public and unaudited (called every few seconds, disclosing
nothing). `/ready` alone rides a per-IP bucket (`ready`, 60/min, security.md; the kubelet needs 12/min), so an over-limit caller gets a `429` (the generic `rate_limit.exceeded` audit, bucket `ready`); `/health` does no I/O and is unbucketed. Tests: `HealthTest` (the `ReadinessProbeKey` seam swaps the database probe for a failing one).

## Telemetry

`telemetry/` (the `ops` schema, `persistence.md` "Telemetry") is how Astrolabe measures itself: **the process samples itself into
Postgres, and the ADMIN read API ("Read API" below) and the panel read the rows.** Astrolabe is ONE process (no worker; the process `role` is the constant `app`), but the
design is multi-process-safe (two replicas, a rolling deploy) and kept so. `configureTelemetry` runs after the database and monitoring seams (`application.yaml`); `telemetry.enabled` (env
`TELEMETRY_ENABLED`, default true) switches the sampler off, the suite sets it false (`TestEnvironment.configureApp`). The
`telemetry.*` block is validated on every boot, enabled or not: `sampleIntervalSeconds` 60..1800 and a divisor of 3600 (default 300; it is the stored raw `resolution`; validated by
`plugins/Monitoring.kt`, which needs it for the timers' window) and `storageIntervalSeconds` 900..86400 (3600), the cadence of the storage collector below; env `TELEMETRY_*` (README).

### What is sampled

- **Per process, every tick** (`TelemetrySampler`, a `SupervisorJob` scope on `Dispatchers.IO`; the first tick 5 s after
  `ApplicationStarted`, then aligned to the interval; cancelled on `ApplicationStopping`, before the pool is disposed): `JvmProbe` —
  heap used/committed, the old generation's peak since the previous tick (`MemoryPoolMXBean` peak, reset after each read), non-heap, direct
  buffers, process CPU as a fraction of the available processors (CPU-time delta over wall delta), `ThreadMXBean.threadCount` (never a
  thread dump), GC count and time per collector as deltas; `CgroupProbe` — `/proc/self/status` `VmRSS`, and the memory of the process's OWN cgroup (from `/proc/self/cgroup`, joined under
  the mount root, falling back to the root itself; v2 `memory.current`, `memory.stat` `anon` and `inactive_file`, `memory.peak` — a LIFETIME peak, unlike the per-interval `mem.old_gen_peak` — `memory.max`; v1 fallback; "working set" =
  current − inactive_file, the figure the kubelet evicts on); the connection pool (`PoolStatsKey`: acquired, idle, pending, allocated); and `LatencyCollector` (below). A missing
  file (macOS, no memory controller, an old kernel without `memory.peak`) is a null figure and no row, not an error. The metric
  registry (names ≤ 48 chars, kind GAUGE|DELTA|PERCENTILE, unit, group) is `TelemetryMetrics.kt` — a new metric needs no migration.
- **Cluster section, one process per interval.** After its own samples a tick tries `pg_try_advisory_xact_lock(TELEMETRY_LOCK_KEY)`
  (`persistence.md`); the holder runs the cluster collectors in ONE transaction, each in a savepoint (a
  failing collector is undone alone and the rest still run), and commits their readings with a `telemetry.cluster_ms` marker row. A process that
  loses the try-lock, or finds the marker already at this interval's bucket, skips, so two replicas do the work
  once. The cluster collectors (`ClusterCollector`; per-process ones are `ProcessCollector`): **retention** (the hourly rollup, below, and the prune); the storage collector is the heavy one.
- **Requests (`LatencyCollector.kt`, `LatencyCollectorTest`).** Every tick it reads Ktor's Dropwizard TIMERS and status METERS from the registry (`MetricRegistryKey`;
  never its gauges) and writes, per normalised route (label `/api/v1/users/{id}`) and for `*` (every `/api/` route except `/api/v1/telemetry` and the `/api/v1/health` / `/api/v1/ready` probes),
  `http.count` (delta of the timer count against the value kept in memory; the first tick counts since process start), `http.p50`/`http.p95` (ms; the windowed snapshots of the
  timers that saw a request, merged into one set of observations per label, so `*` is a real percentile) and `http.5xx`/`http.429` (deltas of the per-status meters). A label has
  rows only in an interval it saw something (a 5xx/429 row only when non-zero). Series names are `ktor.calls.<route>.timer|meter|<status>` with `<route>` the whole selector chain
  (`/(authenticate "default")/api/v1/users/{id}/(method:GET)`); `normaliseRoute` strips every parenthesised selector (pinned by a test against the
  names Ktor 3.6 writes). Only ROUTED series are read: a `.<status>` meter counts when its route also has a `.timer` (the timer is stopped in the same hook that marks the
  status meter; the all-status `.meter` is marked earlier, when the routed call starts, and unused), and a name containing `?` (Ktor's fallback name for a
  response it did not route: the URI, query included) is ignored. **Ktor marks a response each time the response pipeline runs**, and `ErrorHandling`'s `status(429)`
  handler answers the RateLimit plugin's bodiless 429 a second time: on a route with wrapping selectors that second mark lands under the URI-named fallback (ignored), on
  a bare route it lands twice in the `429` meter, so the surplus of a route's status meters over its timer delta is taken off its 429 count (a thrown exception counts
  once; a 5xx needs no correction). `previous` keeps only the names seen in the latest tick.

### Storage and retention

- **Heavy collector: storage (cluster, outside the lock transaction).** The cluster transaction does only the cheap work
  (retention) and DECIDES whether the heavy collector is due (its marker, `telemetry.storage_ms`, is at least its interval older than the
  current bucket); a due one is CLAIMED by a marker row of value 0 committed with the cheap readings, so a heavy run is attempted at most once per interval whatever its
  outcome (a failure is not retried before the next interval, a rollback of the light phase claims nothing). After that commit the heavy phase runs under
  its own budget (`TelemetryConfig.heavyBudgetMillis` = 2/5 of the interval, so light + heavy fit in an interval), every statement in a SHORT transaction of its own
  (`HeavyReader`; `queryTimeout` 30 s, at most 3/4 of the heavy budget - 18 s at a 60 s interval), the readings inserted in one more transaction, and the marker set to the run's
  duration in milliseconds (at least 1; a marker still at 0 is a claim that did not complete). A failure is one WARN per collector then "recovered"; the heavy phase
  overrunning its budget is the collector `heavy`. No lock or long transaction spans the scans, so a deploy's `ALTER` never queues behind them.
  **Storage** (every `storageIntervalSeconds`): `db.size` (`pg_database_size`) and `db.schema.size` per `public`/`ops` (and every schema a later migration adds): the sum of
  `pg_total_relation_size` (heap + TOAST + indexes) over relations of kind r/m. Catalog reads only. `StorageReadingsTest`.

- **Resolution and retention.** A raw sample (`resolution` = the sample interval in seconds, so any value below 3600) is `(ts = the interval bucket, process, metric, label, n = 1, avg = max =
  value)`, written with `ON CONFLICT DO NOTHING` (a repeated tick in a bucket adds nothing). Once an hour ended at least `max(10 minutes, interval / 2)` ago, the
  next cluster section folds every complete hour after the newest hourly row into hourly rows (`resolution` 3600: `n` = sum of the samples,
  `avg` = their n-weighted mean, `max` = the largest max, so a 5-minute peak survives; for a DELTA metric `avg * n` is the hour's total) — one idempotent
  `INSERT … SELECT … GROUP BY … ON CONFLICT DO NOTHING`. Raw rows are deleted after 7 days, hourly rows after 90, and a process unseen for 90 days
  with its samples (`ON DELETE CASCADE`). The prune runs only after a rollup that INSERTED rows (about once an hour); a failing rollup throws before it, so raw rows are never pruned while it keeps failing.

### Failure isolation

- Every collector runs in `catchingFailures` and is
  independent of the others; the whole tick runs under `withTimeoutOrNull(interval / 2)`; every statement under the transaction's
  `queryTimeout` (a quarter of the interval, 15..60 s; the only way a statement timeout may be set). Per collector, the FIRST failure is one WARN
  (`Telemetry collector <name> failed: <exception toString>`, no stack), repeats are DEBUG, and the first success afterwards one INFO
  `Telemetry collector <name> recovered` (logger `ch.nokillswit.telemetry.TelemetrySampler`; the tick budget is the collector `tick`). It touches neither
  `/ready` nor any other probe, and emits no audit event (no user action). Pinned by `TelemetrySamplerTest`.

### The process row

- A process
  row holds the role, the instance (`HOSTNAME`, else the resolver's host name, ≤ 100 chars), the JVM start, the build version and commit
  (the image's `ASTROLABE_BUILD_VERSION`/`ASTROLABE_BUILD_COMMIT`, stamped with `--build-arg`; null outside the image), the available processors,
  the heap maximum and the container memory limit. The `ops` tables hold only numbers and these labels.

### Seams

- Lower layers publish, `telemetry/` reads; nothing imports it (`PackageBoundaryTest`): `plugins/Monitoring.kt`'s `MetricRegistryKey`
  and `infra/db/ConnectionPool.kt`'s `PoolStatsKey` (pinned present for r2dbc-pool 1.0.2 by `PoolStatsTest`); the test seams are
  `TelemetryOverridesKey` (clock, probes, identity, first-tick delay) and `TelemetrySamplerKey` (the running sampler).
- **Registry bound:** the `TelemetryRegistry` never registers a `ktor.calls.` name containing `?` and registers at most 2,000 `ktor.calls.` names (security.md "Telemetry"); the Slf4jReporter filters `?` names.

### Read API

ADMIN only (`authorization.md`). Files: `TelemetryRoutes.kt`, `TelemetryReads.kt`, `TelemetryCurrent.kt`, `TelemetryHistory.kt`, `TelemetryWire.kt`.

Two GETs, registered with the feature
  routes, every statement under the telemetry `queryTimeout` (a quarter of the sample interval, 15..60 s; `persistence.md`). `GET /api/v1/telemetry/current` answers `{generatedAt, sampleIntervalSeconds, processes[], storage, requests, sync}`:
  `processes` = every process seen in the last 24 h that is live, every stale one seen within the last hour (a wedged replica, a just-replaced pod), plus per role the newest older stale one when none is alive (`stale` = no tick, or no sample, for more than 3 sample intervals: `last_seen` or the newest sample's bucket that old, or no sample at all for a process older than that), each with the figures of ITS newest raw
  bucket (a figure that bucket did not write is null, never carried over): the `memory` block (heap used/committed/max, old-gen peak, non-heap, direct, rss, cgroup current/anon/working set/peak,
  `containerLimitBytes`, `percentOfLimit` = working set / limit in percent, one decimal, null without a limit) and the `jvm` block (cpu ratio, threads, GC count/time summed over collectors, the four pool figures);
  `storage` = the newest `db.size` / `db.schema.size` measurement; `requests` = the newest bucket of the live processes (counts and errors add up, p50 weighted by the requests of the processes that wrote one, p95 the largest): the `*` total and the 15 busiest routes; `windowSeconds` is the counts' window (the sample interval), `percentileWindowSeconds` the p50/p95 window (the interval capped at 300 s, the timers' reservoir); **`sync` (`TelemetrySync.kt`)** is always present:
  `{schedulerEnabled, tickSeconds, connections[{kind, connectionId, name, pollIntervalMinutes, ready, status}]}` - whether THIS process runs the scheduler (`SyncSchedulerKey` is published only when it does, so an absent key reads `false`), the configured `sync.tickSeconds` either way, and every active connection of every registered connector with its `SyncStatus` (`sync.md` "Connection status"), derived by the SAME `SyncStatusKernels.derive` the registry and the Deviations page use, against the telemetry clock;
  `connections` is empty when no connector is registered. Its reads run under the telemetry `queryTimeout` (15..60 s; `Connector.connections(queryTimeoutSeconds)`, `SyncRunService.recentRuns(…, queryTimeoutSeconds)`), and a failure of them never fails the report: the block answers empty `connections` (the scheduler fields stay) and a `FailureLog` WARN with the exception class only (DEBUG while it repeats, INFO on recovery).
  It carries no site, email or token and is ADMIN-only like the rest (`TelemetryRoutesTest`, `TelemetrySyncReport` over bare attributes). `telemetry/` imports `sync/` for it (`PackageBoundaryTest` constrains only who names `telemetry`). `GET /api/v1/telemetry/history?group=memory|storage|requests|jvm&range=24h|7d|90d`
  (both required, a `400` otherwise) answers `{group, range, bucketSeconds, from, to, historyFrom, truncated, series[{key, metric, label, role, connectionId, unit, kind, points[{t, avg, max}]}]}`.
  Buckets: 24h = the sample interval (widened to a whole multiple of it only if 24 h would exceed 400 points, i.e. under 216 s), 7d = 3600 s (hourly rows PLUS the raw rows after the newest hourly row, so the
  current hours are never missing and nothing is counted twice), 90d = 21600 s (hourly rows grouped to six hours in SQL). Per-process groups (memory, jvm, requests) merge the processes of one `role` into one series
  (`key` = `<role>:<metric>[:<label>]`) so a trend survives a restart; `requests` series merge ALL serving roles per route (`key` = `<metric>:<route>`, `role` null); storage is cluster-wide (`role` null). A GAUGE/PERCENTILE point is the n-weighted mean and the largest sample; a DELTA point's `avg` is the bucket's
  TOTAL and `max` the largest single interval. `requests` keeps `*` (all five metrics) and the ten busiest routes of the range (count, p50, p95 only: the series cap).
  At most 400 points per series and 40 series (`truncated` when more matched, in registry then label order). `historyFrom` = the oldest instant the range can hold, clipped to the range (the first process start). Both reads ride the per-user `telemetry` bucket (30/min, security.md). Pinned by `TelemetryRoutesTest` (clock pinned through `TelemetryOverridesKey`).

### Tests

- `CgroupProbeTest`, `JvmProbeTest`, `TelemetryConfigTest`, `TelemetryStoreTest` (insert, rollup, prune boundaries, cascade, the lock),
  `LatencyCollectorTest`, `StorageReadingsTest`, `TelemetrySamplerTest`, `TelemetryRoutesTest` (the read API), `PoolStatsTest`, `TelemetryRegistryTest` (the sliding window, no JVM gauge sets).

## Not yet ported

Flow's sync-job and data-source audit events (`data_source.*`, `sync_job.*`, `metrics_*`, `team.jira_membership_*`,
`team.capacity_*`, `team.work_category_targets_updated`) were dropped with their features and are not ported; a per-stream progress counter is an operational signal, NOT an audit event.
