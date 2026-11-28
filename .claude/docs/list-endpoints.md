### List endpoint conventions

> **Ported** from Lettuce; `GET /api/v1/users` is the reference.

**The generic list rules are owned by `api-guidelines/API-GUIDELINES.md`** (cite the rule IDs):

- Offset pagination `page`/`pageSize` (1-based, default 20, max 100; out-of-range → `400`) in the
  `{items, page, pageSize, total}` envelope; `total` is computed after filters, before pagination,
  with count + page rows in the **same `suspendTransaction`**; cursor paging is a documented
  per-endpoint opt-in [API-LIST-001/002, API-STRUCT-004].
- Sorting: `sort=field`/`-field`, comma-separated multi-field, validated against a per-endpoint
  whitelist → `400`; `id` asc always appended as tiebreaker; default `id` asc documented
  [API-LIST-003].
- Filtering: whitelisted equality filters on the field's own name plus `field[gte|gt|lte|lt]`
  bracket operators only where needed; strict `true`/`false` booleans; enums by string name; a repeated
  scalar key is a `400` (never silent first-value-wins; unknown parameter *names* stay ignored) [API-LIST-004].
- Free text: `q` first, per-column substring only when a UI needs it [API-LIST-005].
- Naming: camelCase params; reusable `Page`/`PageSize`/`Sort` under `#/components/parameters`
  `$ref`'d from each list path; one `*Page` envelope schema per resource; sortable/filterable
  whitelists documented per path [API-NAME-001..004].

**Implementation shape:** `ApplicationCall.parsePaging(sortable = setOf(...))` parses
`page`/`pageSize`/`sort` from the query string against the per-endpoint whitelist into a
`PageRequest` (appending the `id`-asc tiebreaker); `Query.applyPaging(req, columns)` applies
`.orderBy(...)` + `.limit(...).offset(...)` to an Exposed `Query` via the service's file-level
`SORTABLE_COLUMNS` map (the two whitelists must agree — a missing column is an `error()`, a
500-grade invariant). Validation failures throw `BadRequestException` → `400` +
`ProblemDetail`. The service runs `count()` + the page rows on ONE shared predicate in ONE
`suspendTransaction` and returns an `XListResult(items, total)`; the route responds
`paging.toPage(items, total)` the DTO file declares `typealias XPageResponse = PageResponse<XResponse>`.
New list endpoints copy `users/` (service `list`, routes `get<X>`, OpenAPI `$ref`s to the shared
`Page`/`PageSize`/`Sort` parameters, a per-resource `*Page` schema).

**Substring filters:** every per-column substring filter must be case- AND accent-insensitive —
use `containsNormalized` (`infra/db/Sql.kt`, rendering
`LOWER(public.unaccent(col)) LIKE LOWER(public.unaccent(?))`); never
hand-roll `lowerCase() like containsPattern(...)`, and keep unaccent-before-LOWER (the reverse
breaks uppercase-diacritic input under a C-locale database). The SPA mirrors the rule via the
theme-level `foldedOptionsFilter` (`web/src/utils/text.ts`).

**Repeated keys (`IN`).** A scalar key repeated is a `400` (`singleValue`); `IN` semantics use the `repeatedValues` family (`repeatedLongs`/`repeatedStrings`, `infra/paging/QueryParams.kt`), declared as `type: array`, `style: form`, `explode: true`, `minItems`/`maxItems`, duplicates collapsed (`distinct()`) before the bound. No endpoint uses it yet; the first consumer adds its ledger line here.

**View endpoints are the one shape-exception.** Each answers one unpaged document:

- The plan view (`GET /views/plan`).
- The home view (`GET /views/home`), the team-load view (`/views/team-load`: ≤ 200 rows with `truncated`, week counts only) and the dependencies view (`/views/dependencies`: ≤ 1,000 rows, the ends named once, a `can` per row): each a `revision`, no parameter.
- The four timeline views (`/views/roadmap`, `/views/project/{id}`, `/views/team/{id}`, `/views/programs`) and `GET /views/baseline/{id}`.
- The integration views (`GET /views/deviations`, `GET /views/jira-links`, `GET /integrations/flow/teams`, `GET /views/capacity-deviations`).

Every view has capped sub-lists (the spec documents each cap) and, except the links reads (`GET /views/jira-links`, `GET /integrations/flow/teams`: no plan state), a `revision` and `can` flags; the timeline views take `?baseline=N` (the team view also `?criticalChain=true`). Ten of them answer through a validator (`ETag`, `If-None-Match`, `304`; `planning-model.md` "View validators"); shapes: `planning-model.md` "The view documents", `jira-sync.md`, `flow-sync.md`.

The outline reads (`GET /projects/{id}/outline`, `GET /outline-versions/{id}`, `GET /outline-versions/{id}/changes`: ≤ 2,000 changed nodes, ≤ 200 entries) are documents too, and `POST /projects/{id}/outline/apply` is a batch command (`outlines.md`).

Every ordinary resource list keeps the envelope; **work streams, programs, projects and milestones have a paged list**.

**Batch commands** (`…/milestone-schedules`, `/schedule-proposals[/accept|/check]`, the Jira import) answer one unpaged document; a per-item failure is data in `200` (shapes: `planning-model.md` "The view documents").

#### Sub-collections and facets

A record's own unbounded sub-collection is paged like any other list; the plain `{items}`
wrapper is reserved for bounded, curated sets — a team's capacity periods (`GET /teams/{id}/capacity`, a handful a year), the capacity pools (`GET /capacity-pools`, ≤ 20 active), the public-holiday dictionary (`GET
/public-holidays`, ≈ 14 a year), the teams whose moves one may accept (`GET /schedule-proposals/teams`, ≤1,000, `truncated`), the baselines (`GET /baselines` → `{items,
can}`, ≤ 100), a connection's sync runs (`GET /integrations/sync/runs`, newest first, ≤ 50), the saved cross-team proposals (`GET /saved-schedule-proposals` → `{items}`, newest first, ≤ 20, no document) and the Flow origins a connection may name (`GET
/integrations/flow/origins`, ADMIN, the operator's allow-list: a handful). No facet counts yet (port Covenant's pattern when a list needs them).
