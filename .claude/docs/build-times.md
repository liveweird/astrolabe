# Build, test and CI times

Astrolabe is a small app: a tiny database, no external integration in the tests, a few hundred source files. **Everything should be blazing fast.** When a build, test or CI
job is not, the job is to find out WHY — not to raise a timeout. This doc is the measuring kit, the
budgets and the investigation log. Read it before you change a gate, a CI job, the
test harness (fixtures, forks, Kover) or anything that makes a gate slower.

> **Restart at v0.1.0.** Flow's history (its WHY investigations, status checks and measured figures, ~350 KB) was not carried over: the numbers described a different app and
> would mislead here. The method and the budget mechanics below are kept. **The budgets in `scripts/timings/budgets.json` were measured at the 1.0.0 re-baseline** ("Astrolabe WHY 1" below) and **re-baselined on 2026-11-24** ("Astrolabe WHY 3"); each row's `why` holds its figure. Flow's `~/Sources/flow/.claude/docs/build-times.md` is the donor for any technique (statement-timeout cache, batched inserts,
> fork balancing, the ESLint cache, AppCDS): read its WHY before re-inventing one, port it when the same symptom shows up.
>
> **"WHY n" in a code or workflow comment** means this file's own series, cited as `Astrolabe WHY n` (the series below: 1 to 5). Flow's numbering (its WHY 27, 48, 51 ...) is never cited from code here: a comment gives the one-line reason, and the donor entry is read in Flow's file when a technique is ported.

## Rules

- **Never just a raised budget.** A `TREND` flag or a budget breach becomes a dated entry in "Investigation log" (the symptom, the evidence, the cause, the outcome), keyed by a running WHY number so a code comment can point at it (`Astrolabe WHY n`).
- **A budget changes only with the measurement that justifies it**, in the same commit as the edit to `scripts/timings/budgets.json` and to the "Budgets" table.
- **A new gate or CI job gets a budget row before it lands.**
- **A target is a claim about the app** ("tiny DB, no integrations, so this cheap"); a miss is a question to answer, not a number to adjust.
- **The re-baseline rule** ("Review cadence" below; its first use is "Astrolabe WHY 3"): at least ten green master runs on the final workflow, bucketed by runner speed; target = their median rounded up to 30 s; alarm = the larger of 1.5 x target and 1.2 x the slowest run, rounded up to a minute.

## How to measure

Three tools, node built-ins only (no dependency; `scripts/` is outside the `web/` and `e2e/`
workspaces, so knip and eslint never see it). Budgets live in ONE place, `scripts/timings/budgets.json`.

**Remote — `node scripts/timings/ci-times.mjs`** (needs an authenticated `gh`; read-only calls):

```
node scripts/timings/ci-times.mjs --limit 20            # last 20 successful runs per workflow (ci, e2e)
node scripts/timings/ci-times.mjs --branch master       # the trunk only (PR noise excluded)
node scripts/timings/ci-times.mjs --steps web           # + the slowest steps of that job's latest run
node scripts/timings/ci-times.mjs --workflows e2e --steps e2e   # the nightly's per-step rows (build / start / specs)
node scripts/timings/ci-times.mjs --tsv                 # raw rows: created, sha, event, branch, job, seconds
node scripts/timings/ci-times.mjs --by-cpu --branch master   # + the medians per job AND runner CPU bucket (below)
```

`--steps JOB` also shows each step's target/alarm and an `over target`/`OVER ALARM` flag when the step has a
row under `ci-steps` in `budgets.json` (keys `<job>/<step name>`, the names the workflow gives its steps; today
the nightly `e2e` job's seven steps and three `ci` ones).

Per job: latest, median of the last 5, median of the 5 before, min/max, the budget, and flags —
`TREND +N%` (recent median more than 25 % above the previous one and, once the median is 60 s or more, by at least 10 s too — below that the rule is relative-only),
`over target`, `OVER ALARM`. A `(run wall)` row is the time to green. Runs that were not successful
are listed separately (cancelled/failed counts, and `TIMEOUT?` for a job stopped right at a
`timeout-minutes` value — those never enter the medians).

**`--by-cpu`** (Astrolabe WHY 4) answers "was it the code or the runner?": every job's log has a "Runner facts" line with the CPU, and the same job runs on CPUs up to 1.6 times apart, so a median over a mixed draw can move with the draw alone.
The flag reads that line once per job (`gh run view --job <id> --log`, 6 in flight, cached in `${XDG_CACHE_HOME:-~/.cache}/astrolabe/ci-runner-cpu.json`, so only a new job costs a call; a log past its retention is cached as gone) and adds a second table per workflow, rows per job and bucket, with the usual median, previous, min, max and flags computed WITHIN the bucket, so a `TREND` there compares like with like.
The buckets are `CPU_CLASSES` in `scripts/timings/runner-cpu.mjs`: `fast` (Xeon 6975P/6973P), `mid` (Xeon 8370C/8573C, EPYC 9V45/9V74), `slow` (EPYC 7763); a CPU no class knows is a bucket named by its model, so a new runner type shows up. The legend lists the models behind each bucket, `--tsv` gains a `cpu` column, and `(run wall)` has no single runner and is not split. A re-baseline (Rules) takes its ten runs per bucket from this.

**Local — `node scripts/timings/local-times.mjs`:**

```
node scripts/timings/local-times.mjs record server-build -- ./gradlew cleanTest check :server:installDist -Pforks=1
node scripts/timings/local-times.mjs record web-gates -- sh -c 'cd web && npm run lint:api && npm run check:api && npm run lint && npm run knip && npm run knip:production && npm run test:coverage && npm run build'
node scripts/timings/local-times.mjs report                       # latest / median 5 / previous 5 / flags
node scripts/timings/local-times.mjs slow-tests                   # top classes + cases from server/build/test-results/test
node scripts/timings/local-times.mjs slow-tests --forks 2 --weights server/test-weights.tsv   # + the fork-balance block (span vs the ideal sum / N, weights drift)
node scripts/timings/local-times.mjs test-weights                 # per-class weights of a full green run -> server/test-weights.tsv (committed)
```

**The one entry point — `scripts/gates.sh [server|web|e2e|all]`** (default `all`) runs the gates the way CI does,
each wrapped in `record`: `server-build` (`./gradlew cleanTest check :server:installDist`, with `JAVA_HOME=$(mise where java)` and the
OrbStack `DOCKER_HOST` set only when unset and the socket exists), `web-gates`, `e2e-static`. It stops at the first
failing gate with that gate's exit code, prints one line per gate and ends with `local-times.mjs report`. Prefer it
to typing the commands above, so every pre-commit run lands in the series. (Playwright is not part of it — it needs
a running stack.)

`record` runs the command, appends one row (ISO time, git short sha, branch, worktree, activity,
seconds, exit code, host cores) to `${XDG_DATA_HOME:-~/.local/share}/astrolabe/timings.tsv` — outside the
repo, **shared by every worktree** — prints the verdict against the budget and exits with the
command's own code. Non-zero exits are recorded but excluded from the medians. Activity names are
free-form; the ones with budgets are `server-build`, `server-test`, `web-gates`, `e2e-static`,
`e2e-playwright` (anything else gets trend flags but no budget; the in-test targets below are not
`record` activities — Gradle and JVM start-up would swamp them). Record a full-gate run whenever you run one anyway (the pre-commit
`server-build`, `web-gates`) — the point is a series, not a benchmark session.
`slow-tests` also takes `--wall <s>` (the Gradle-reported total), `--top-classes`, `--top-tests`,
`--budget ci.server-tests` and `--summary-file`. Suite span and the sum of class times are both shown
(they agree with one fork; with `-Pforks=N` the span is the wall and the sum is N forks' CPU time, fixtures included).

**In CI** the `server` job ends its build with a "Test time report (job summary)" step (`if: always()`,
`continue-on-error`, never a gate): the top 15 slowest classes and top 10 cases go to the run's job
summary, and a `::warning::` annotation appears when the test time exceeds the `ci.server-tests` alarm (the test task's own budget; `ci.server` stays the whole job's).
It uses the runner's preinstalled `node` (the scripts need node >= 18; ubuntu-24.04 ships 20+).

Since 1.24.0 every job also opens with a "Runner facts" step (CPU model, logical CPUs, memory, to the log and the job summary: it tells a slow run from a slow runner).
The `web` job ends its coverage run with a "Vitest time report (job summary)" step (`if: always()`, `continue-on-error`, never a gate): `node scripts/timings/vitest-times.mjs test-results/vitest.json` reads the JSON report vitest wrote beside its default output.
It prints the wall, the sum of the file times, their ratio (the workers kept busy), the 15 slowest files and the 10 slowest tests.
The Gradle and `npm ci` steps are named ("Build and test (Gradle)", "Install dependencies") so a `ci-steps` row can carry a budget.

## Budgets

The ONE place for the numbers is `scripts/timings/budgets.json` (`target` = what it SHOULD take for this app; `alarm` = the hard ceiling; a `why` per row; `ci`, `ci-steps` and
`local` sections). A target is a claim about the app ("tiny DB, no integrations → this cheap"), and a miss is a question to answer, not a number to adjust. CI runners are
public-repo `ubuntu-24.04` (4 vCPU, 16 GB, on CPUs of two speeds: WHY 3); local figures are for the dev machine. The rows (the JSON is the source of truth, this table only orients you):

| Activity | Target | Alarm |
|---|---|---|
| CI `changes` | 15 s | 30 s |
| CI `server-tests` (the test span; the CI warning compares it with this) | 7 min | 13 min |
| CI `server` (compile + detekt + tests at two forks + Kover) | 10 min | 18 min |
| CI `web` | 3.5 min | 6 min |
| CI `e2e-static` | 1.5 min | 3 min |
| CI `gradle-vulnerability-scan` | 1 min | 2 min |
| CI `images` (plain `docker compose build`, no layer cache, + Trivy) | 3.5 min | 6 min |
| CI `k8s-static` | 20 s | 45 s |
| CI steps: `server/Build and test (Gradle)`; `web/Install dependencies`; `e2e-static/Install dependencies` | 10 min; 30 s; 30 s | 18 min; 1 min; 1 min |
| CI `e2e` (nightly) and its first five steps (`ci-steps`): the 1.0.0 figures, waiting for ten green nights (the job row does not count the two SSO steps yet: WHY 5) | 8 min | 15 min |
| CI step `e2e/Start the SSO stack`; `e2e/Run SSO E2E` (2.3.1; the Okta browser test on its disposable stack, `ci.md`): estimates until ten green nights exist | 1.5 min; 30 s | 4 min; 2 min |
| local `server-build` (`cleanTest check :server:installDist`, `-Pforks=2` by `gates.sh`) | 4 min | 6 min |
| local `server-test` | 3 min | 5 min |
| local `web-gates` | 45 s | 1.5 min |
| local `e2e-static` | 15 s | 30 s |
| local `e2e-playwright` | 3 min | 6 min |

The rule for changing one is in "Rules" above.

## Fork balancing

Ported after 1.4.0, measured 2026-11-07 (Apple M5 Max, 18 cores, `scripts/gates.sh server`).
It is Flow's weight-balanced class order (`balancedCandidateOrder` in `server/build.gradle.kts`, `server/test-weights.tsv`, `local-times.mjs test-weights`; `test-fixtures.md` "Fork balancing" is the how) with `ForkWarmup3Test` added.
The suite is flat (224 classes, the heaviest `RequestReadTimeoutTest` 12 s of 204 s), so the LPT deal is near-perfect: the span exceeded the ideal `sum / N` by 0.3 to 1.3 %.
The whole `server-build` gate (1,760 tests, tests + Kover + detekt + `installDist`), two to three runs each, no other test JVM or gate on the machine (background load average 2 to 6 from idle agents):

| `-Pforks` | `server-build` | test span | sum of class time | excess over ideal |
|---|---|---|---|---|
| 1 | 3m35s, 3m34s | 3m28s, 3m30s | 3m28s | 0.1 % |
| 2 | 2m07s, 2m03s | 1m54s, 1m57s | 3m48s, 3m52s | 0.3 %, 0.6 % |
| 3 | 1m38s, 1m37s | 1m31s, 1m30s | 4m29s, 4m26s | 1.3 %, 1.2 % |

- Two forks bring the gate under its 3 min target (a speed-up of 1.7x, the rest being the serial tail of detekt, Kover and `installDist` plus a second Postgres and boot per fork, 4 s + 2 s).
- The third fork buys another 30 s for a third Postgres container, a third JVM and 17 % more total CPU time (the sum grows with the forks: contention and the per-fork fixtures).
- **`gates.sh` defaults to 2** (`ASTROLABE_FORKS`); the Gradle property stays at 1.
- **CI runs 2 since 1.24.0 (G2)**: `TEST_FORKS: "2"` in `ci.yml` after `server/test-weights.tsv` was refreshed from one green single-fork run, the fork-balance block of the job summary read on each run, and kept after the trial judged in Astrolabe WHY 3 below (the weights drift check already runs there).
- The balanced order also moved `BaselineCopyTest` after classes that soft-delete projects, which failed it in five of six multi-fork runs until its expected-rows query was restricted to the plan's active projects (`test-fixtures.md`).

## Fixtures that add start-up cost

### Jira stub

Measured 2026-11-06 (1.1.0 C1), Apple M5 Max, Docker via OrbStack.
`JiraStubFixture.warm()` starts the in-JVM WireMock over `sample-data/jira-stub` and makes its first two requests: **0.74 s per fork in the full `build`** (0.90 s in a focused run), printed as `fixture-cost jira-stub` and subtracted from the suite that paid it by `local-times.mjs`.
- Size: 1,360 mappings, 1,334 bodies, about 7 MB when measured. 1.2.0 adds the `IMP` project and the single-key import scopes: 1,612 mappings, 1,567 bodies, 26.8 MB of file bytes, 36 MB by `du` on disk; the stub's RSS was re-measured at that size, about 146 MiB, but this start-up time was not re-timed.
- It is paid once per fork by the first class that reads the stub (today `JiraStubFixtureTest`), in a `@BeforeClass`, never inside `testApplication`'s 60 s.
- The step's new server classes add 39 tests and about 8 s of class time, 5.8 s of it `OutboundTransportTest` (local sockets only: the negative control waits out a 700 ms client timeout, the leak cases wait for the client's connection close); every other new class runs under 1.2 s.
- A full `./gradlew build` from an empty `GRADLE_USER_HOME` (1,148 tests, `check`, `installDist`) took 3m18s including the downloads.
- The stub dataset is generated in 0.2 s; `e2e-static` gains the generator's self-test and the generate-twice `diff` (both under 1 s).
- No budget row moved: the CI `server-tests` target (3 min) is the figure to re-read after the first CI run on this commit.

### Flow stub

Measured 2026-11-08 (1.5.0 C2), same machine.
`FlowStubFixture.warm()` starts a second in-JVM WireMock (9 mappings, 6 bodies, 0.26 MB; one `me` and one `teams` call).
`fixture-cost flow-stub` was **0.93 s when it was the fork's first WireMock and 0.35 s (Jira's) when it came second** in a focused run, so the pair costs about 1 s per fork once; `FlowStubFixtureTest` runs in well under a second after that.
The `flow-stub` image idles at ~115 MiB RSS (`ci.md`).

### Jira import apply, the plan-lock hold

Measured 2026-11-07 (1.2.0 C5), Apple M5 Max, Docker via OrbStack.
`JiraImportScaleTest` runs `JiraImportService.apply` over a scripted MockEngine site, every milestone dated: **869-956 ms for 20 programs / 100 projects / 1,000 milestones (1,120 nodes, each created and bound), 1,692-2,005 ms at the 2,000-item cap** (three runs) (20 / 100 / 1,880), from the plan-lock request to the commit - the time every other plan writer waits, once.
- About 0.85 ms a node (a node insert, the binding's two locking selects and two inserts); the milestones' dates are a few multi-row statements. The Jira browse is outside it.
- The test asserts a loose 10 s tripwire (at least 5x the figure) and prints the figures as `scale-figure` lines (`ScaleFigures`); it removes its 1,120 / 2,000 nodes and bindings in a `NonCancellable` `finally`.
- The two tests add about 4 s of class time.

### Jira flags at scale

Measured 2026-11-07 (1.3.0 C5).
`JiraFlagsScaleTest` builds ONE sample-plan-sized world through the same MockEngine import (20/100/1,000, all bound, 15 teams), reads the four views plain and with `?baseline=` and with the connection disabled, and prints the `scale-figure` lines of `timeline.md` "Measured figures".
**6.0 s in the full gate (12.5 s when run alone, cold)**; with the 21 other new 1.3 C5 tests the class additions cost about 11 s of the 3m27s server gate (the CDS, Kover and detekt steps unchanged).

### Baselines, saved proposals and the team chain at scale

Measured 2026-11-25 (1.27; single-fork run, 2,912 tests, 7m27s): `SavedProposalReadScaleTest` 2.3 s, `BaselineScaleTest` 1.0 s, `CrossTeamProposalSizeTest` 0.7 s, `TeamChainScaleTest` 0.5 s; the two-fork server gate is 3m54s.

### Jira flags at scale with roll-ups

Measured 2026-11-07 (1.4.0 C6), Apple M5 Max.
`JiraFlagsScaleTest` now also seeds five census children under each of the 1,000 bound epics (5,000 `jira_issues` rows through `JiraIssueStore.upsert`, 500-row chunks, removed by `removeScaleRows`) and asserts every Platform link carries the roll-up: **7.0 s in the full gate** (6.0 s before the seed; 8.8 s when run alone with its two sibling classes, cold), so the 5,000-row seed costs about 1 s.
The C6 step as a whole (that seed, the 3 new `JiraFlagSourceTest` cases, the new `TimelineJiraFlagsTest` case) is about +1.5 s of the 3m39s server gate (1,753 tests; `JiraFlagSourceTest` 2.0 s, `TimelineJiraFlagsTest` 3.5 s). Figures: `timeline.md` "Measured figures".

## The server suite over time

`scripts/gates.sh` runs on the Apple M5 Max; every row is against the 3 min target and 6 min alarm of local `server-build` (`cleanTest check :server:installDist`: tests, Kover, detekt, CDS, `installDist`). A next server increment re-reads the latest row first.

| Release | Measured | Tests | `server-build` | Forks | Against target | Last five median / previous five / max |
|---|---|---|---|---|---|---|
| 1.1.0 | 2026-11-07, `gates.sh server` | 1,468 | 2m58s (2m56s in the full `all` run) | 1 | inside | 2m47s / 2m42s / 2m59s |
| 1.3.0 | 2026-11-07, `gates.sh server` | 1,713 | 3m28s | 1 | over by 28 s | 3m28s / 3m08s / 3m37s |
| 1.4.0 | 2026-11-07, `gates.sh all` | 1,753 | 3m36s | 1 | over by 36 s | 3m36s / 3m40s / 3m43s |
| 1.5.0 | 2026-11-08, `gates.sh all`, `-Pforks=2` | 2,008 | 2m44s | 2 | inside | 2m33s / 2m22s / - |

- **1.1.0.** The Jira sync (C1 to C11) took the suite from about 2m05s (the 1.0.0 median) to the edge of the target; no budget moved. `web-gates` 20s (1,857 tests), `e2e-static` 5.6s. The Kover floors held (line 98.53%, branch 86.57%, no raise possible).
- **1.3.0.** The additions are the scheduler (`SyncSchedulerTest`: a real registry, an injected clock, two instances), the status and acknowledge classes and the flag tests (`JiraFlagsScaleTest` 6.0 s in the full gate, 12.5 s alone; the roughly 11 s of the C5 step), so the 245 tests added since the 1.1.0 row (1.2 and 1.3) cost about 30 s in total; none adds a fixture with start-up cost beyond the existing Jira stub warm-up.
- **1.4.0.** 8 s slower than the 1.3.0 row for the 40 tests added since (the V23 store and census classes, the coverage loaders, the kernels' vectors, the fold and the roll-up seed in `JiraFlagsScaleTest`; "Jira flags at scale with roll-ups" above has the per-step costs).
  The target breach is the standing one; fork balancing ("Fork balancing" above) is the lever. `web-gates` 21s (2,138 tests), `e2e-static` 6.6s (the stub generator's self-test and generate-twice diff, 2,278 mappings).
- **1.5.0.** Measured with `-Pforks=2` as `gates.sh` sets it, while the user's own compose and Kubernetes stacks were running on the machine.
  The 1.4.0 row (3m36s) was one fork; the two-fork figure measured after the fork balancing was 2m03s-2m07s for 1,760 tests, so the 248 tests added since (the Flow server classes of C1-C8, among them a second in-JVM WireMock per fork, about 1 s per fork once: "Fixtures that add start-up cost" above) cost roughly 35 s of wall clock; the per-class split was not re-measured, and `server/test-weights.tsv` was not refreshed (the fork-balance block is the cue). No budget moved.
  `web-gates` 34s (2,337 vitest tests; the report flags `TREND +63%` against a previous-five median of 20s, not investigated), `e2e-static` 6.6s (both stub generators' self-tests and generate-twice diffs).
  The Playwright suite against a throwaway compose project built from the checkout: 174 tests in 2.9 minutes on 4 workers, against `e2e-playwright`'s 3 min target and 6 min alarm; the new `flow-sync.spec.ts` is 3 tests in about 13 s alone and the accessibility Flow describe 6 tests in about 8 s.
  `node scripts/cds-classlist.mjs` (own project `astrolabe-cds-train`, ports 8590/5941/8534/8600/8601) now also trains the Flow path against a Flow stub of its own: the list grew from 12,063 to 12,463 classes (398 of the 574 added lines are `ch/nokillswit/flow/` ones).

## Investigation log

A TREND flag or budget breach gets a dated entry here (the symptom, the evidence, the cause, the outcome), keyed by a running WHY number so a code comment can point at it (`Astrolabe WHY n`).

### Astrolabe WHY 1: the re-baseline (status check, 2026-11-05)

**Symptom.** The first budgets were Flow's claims scaled down, never measured. `ci-times.mjs --branch master` flagged `web` at 3m12s over its 3 min alarm with TREND +44%, `e2e-static` at 1m10s over its 1 min alarm, `gradle-vulnerability-scan` TREND +53%, `k8s-static` TREND +43%; `server`, `images` and the nightly `e2e` sat over target.

**Evidence** (14 successful `ci` runs on master, 2026-10-31 to 2026-11-04, `1deb921`..`abed03f`; 4 nightlies; local `timings.tsv`, Apple M5 Max):

| Job | Median | Range | Latest (`abed03f`) |
|---|---|---|---|
| `server` | 5m16s | 3m18s-7m22s | 5m16s; the test task 2m55s for 1,109 tests |
| `web` | 1m45s | 1m02s-3m12s | 3m12s: tests 1m18s, `npm ci` 56 s, lint 28 s, build 13 s |
| `e2e-static` | 47 s | 19-70 s | 1m10s: `npm ci` 42 s |
| `images` | 3m21s (last five) | 2m33s-3m41s | 3m31s: build 2m45s, Trivy 39 s |
| `gradle-vulnerability-scan` | 55 s (last five) | 32 s-1m16s | 1m10s: the plugin audit 50 s |
| `k8s-static` | about 8 s | 4-28 s | 8 s |
| `e2e` (nightly) | 7m32s | 6m03s-9m56s | 9m56s at `6953b44`: specs 4m48s, build 2m40s |

Local (`local-times.mjs report`): `server-build` last five median 2m05s (previous five 2m29s, max 2m59s), `web-gates` 22 s (max 41 s), `e2e-static` 4.2 s (max 6.5 s). One-offs: `:server:test --rerun` 2m40s, the Playwright suite 2m24s for 123 tests.

**Cause.**
- `web` at 3m12s: `abed03f` was the first run after `3296492` changed `web/package-lock.json` and the ESLint config, and its log reads "Cache not found" for the ESLint cache and saves a NEW npm cache. The previous run (`6953b44`), with both caches hit, took 1m20s. So this is one cold run, not a trend; the earlier 3m01s at `4b10ab6` was not investigated.
- `e2e-static` at 1m10s: its log shows a cache HIT and `npm ci` still took 42 s; the whole job took 28 s at `6953b44`, also on a hit, with the same steps. So the 19-70 s spread looks like the runner rather than the commits (the job holds only `npm ci`, lint, knip, typecheck, the audit and small self-tests), though the runner itself was not measured.
- The other TREND flags are small absolute moves on noisy jobs (`k8s-static` 7 -> 10 s); nothing in them was attributed. `gradle-vulnerability-scan` spends 50 of its 70 s on the settings-plugin audit in a `--no-daemon` JVM.
- `server`, `images` and `e2e` are simply larger than the provisional claims: the suite grew from the foundation to 1,109 tests and the e2e suite to 113, then 123.

**Outcome.** Budgets set from these figures (`budgets.json`; each `why` holds its figure).
Tightened: the local `web-gates`, `e2e-static` and `e2e-playwright`, which were far looser than measured. Raised: the CI `server`, `web`, `e2e-static`, `images`, `e2e` targets, and the `web`, `e2e-static` and `images` alarms, so one cold-cache run does not alarm.
`ci.server-tests` stays 3 min against the measured 2m55s on purpose: its next breach is the cue for fork balancing. The `ci-steps` rows and the two one-off local rows rest on a single run each, so treat them as weaker. The Kover and vitest floors were re-measured the same day (`server/build.gradle.kts`, `web/vite.config.ts`).

### Astrolabe WHY 2: the server gate beside the running compose stack (status check, 2026-11-15)

**Symptom.** One local `server-build` run was red at `b43bb95` (2026-11-14 11:56 UTC, after 190.9 s, the length of a full run) while the compose stack ran and web and e2e gates ran within minutes of it; its report was not kept. The guess was that the gate "needs 127.0.0.1:8096", the port of the stack's `astrolabe-jira-stub`.

**Evidence.** Nothing in the server suite binds 8096: `StubServer.kt` starts every in-JVM WireMock on `.dynamicPort()`, and the only `8096` literals (`JiraBootTest`, `JiraClientTest`) are strings for a host that is never dialled. The gate was green at `0ae59bc` (2026-11-14 00:17 UTC) with the stack up. Tonight, with `astrolabe-jira-stub` holding 127.0.0.1:8096 and nothing else heavy running, `scripts/gates.sh server` at `71313e1` passed twice, exit 0: 3m40s (219.9 s) and 3m14s (194.6 s).

**Cause.** Not reproduced. The one red run is best explained by the load of the neighbouring gates, and was not the port.

**Outcome.** No harness change. `StubPortGuardTest` pins the premise (the shared stub takes `dynamicPort()`, no other test source builds a WireMock server, no `ServerSocket` on a literal port other than 0), and `testing.md`, `test-fixtures.md` and `ci.md` say the gate runs beside the stack. A next unexplained red run gets its failing classes and first exception lines recorded here at once.

### Astrolabe WHY 3: why CI is over its budgets (status check, 2026-11-15)

#### Symptom and sample

At `d4e3c74` (the 1.23.0 release; `ci` run #237) `node scripts/timings/ci-times.mjs --branch master --limit 12 --steps web` flags `server` OVER ALARM (last-five median 14m16s against 6m00s / 10m00s) and `web` OVER ALARM (5m00s against 2m00s / 4m00s); `e2e-static` is over target (1m08s against 1m00s) and the nightly `e2e` over target (13m38s against 8m00s / 15m00s).
The rows are the 1.0.0 re-baseline of "Astrolabe WHY 1" (2026-11-05), set when the server suite held 1,109 tests; the rule in "Rules" ("never just a raised budget") makes this entry due. WHY 1 explained one slow `web` run by a cold cache; the breaches since were not investigated.

The sample is the fourteen successful `ci` runs on master, #224 to #237 (`gh run list --workflow ci.yml --branch master --status success --limit 14`, all 2026-11-15, `cf9e2cd`..`d4e3c74`); step times are `completedAt - startedAt` of `gh run view <id> --json jobs`; run #237's job logs are `gh run view --job <id> --log`.

#### Evidence: the server job

1. **The server job is its test task.** Run #237: the Gradle step (`check :server:installDist`, `TEST_FORKS: "1"`, `ci.yml:71`) took 12m30s of the job's 12m47s; the test task 9m58s of it (the Test time report step: 321 classes, 2,794 test cases, sum of class times 9m57s, span 9m58s, span / sum 1.002, so one fork is saturated and nothing is unbalanced). The same step took 652 to 1,100 s over the fourteen runs (median 756 s); the job 664 to 1,120 s (median 770 s).
   The budget row for the test task (`ci.server-tests`, 3 min) was measured at 2m55s for 1,109 tests: the suite has grown 2.5 times in tests and the task 3.4 times in time. The cost per test went up too (0.16 s then, 0.21 s now); that part is not attributed.

#### Evidence: the web job

2. **The web job is vitest, and vitest on the runner is CPU-bound, not misconfigured.** Run #237: `Test Files 290 passed`, `Tests 3607 passed`, `Duration 208.86s (tests 83%, environment 14%, transform 1%, setup 1%, import 1%)`: the time is in the test bodies, not in module loading or the DOM. The per-file times of that log (the 290 `✓ src/….test.tsx (N tests) Nms` lines) sum to 580.7 s, so 580.7 / 208.9 = 2.8 workers were busy (a 4 vCPU runner's default pool is 3).
   The same seed on the dev machine (Apple M5 Max, 2026-11-15, replayed with `npx vitest run --coverage --sequence.shuffle --sequence.seed=268739076`): **22.6 s** with the default pool and **56.7 s** with `--maxWorkers=3` (three workers, the pool a 4 vCPU runner gets), the file times summing to 153.4 s, so the same 2.7 workers were busy there: the shape is identical and the difference is the speed of one thread.
   File by file (the runner's time for a file over the local `--maxWorkers=3` time of the same file) the runner is **4.7 times slower at the median (p10 1.9, p90 10.3)**; the ratio barely moves over the run (4.0 over the first fifth of the run, 4.9 over the last), so no leak, no cold cache, no growing heap. The files near 1.0 are the ones that wait on real timers (`pages/ScheduleProposals.test.tsx`, `pages/headingOutline.test.tsx` and their kind), which is why the totals (580.7 / 153.4 = 3.8 times) sit under the median file (4.7 times).
   Flow measured the same shape twice and rejected the cheap levers (`~/Sources/flow/.claude/docs/build-times.md` WHY 6 and WHY 20: a fourth worker, `pool: 'forks'`, a cheaper coverage reporter), so none is tried here. Growth: 1,857 tests at 1.1.0, 3,607 at 1.23.0 (1.9 times).

#### Evidence: runner speeds and npm ci

3. **The runners come in two speeds, and a job does not say which it got.** The `web` job over the same fourteen runs:

   | Mode | Runs | `web` job | vitest step | `npm ci` | `npm run build` |
   |---|---|---|---|---|---|
   | fast | 5 (#225, #230, #232, #233, #235) | 183-210 s | 119-140 s | 31-36 s | 12-14 s |
   | slow | 9 (the rest) | 272-310 s | 178-213 s | 49-54 s | 18-20 s |

   Every step scales by about 1.5, so a budget set from one mode alarms on the other. The `server` job's Gradle step moves just as much between runs (652 to 1,100 s) and does not follow the web job's mode run for run (each job gets its own runner), so what it varies with is unknown: the logs do not name the CPU, the image is the same (`ubuntu24/20261111.127`), and no step prints `lscpu`.
4. **`npm ci` takes 31 to 54 s on a cache HIT.** Run #237's log shows `Cache hit for: node-cache-Linux-x64-npm-…` and `npm ci --legacy-peer-deps` still took 49 s (716 packages; the cache is npm's download cache, so `npm ci` unpacks every package and runs the install scripts each time). That is 16 % of the web job, and `e2e-static`'s `npm ci` (35 to 52 s of its 62 to 90 s job over the same runs, the e2e workspace) is more than half of that job.
   Flow's web job spent 9 to 10 s on its own `npm ci` when it recorded it (`~/Sources/flow/.claude/docs/build-times.md` WHY 6, WHY 20). Nobody has looked at why.

#### Cause, as far as measured

- `server` and `ci.server-tests`: the budget is mostly a count. The suite grew 2.5 times in tests (1,109 to 2,794) after the row was set, on one fork. Flow's CI already runs two forks on these runners (`~/Sources/flow/.github/workflows/ci.yml:74`, `TEST_FORKS: "2"`, its WHY 5) and Astrolabe's weight-balanced order is ported (`server/test-weights.tsv`, "Fork balancing" above, which says to try exactly this on CI and keep it only if the job gets faster). The trial was never run.
  `server/test-weights.tsv` (dated 2026-11-08, 272 rows for 323 classes) has no row for 51 classes, so a two-fork deal today would be only partly weighted.
- `web`: the suite grew 1.9 times since the row was set, and the runner's thread runs a test file about 4.7 times slower than the dev machine's. Fewer or smaller tests would help, a faster thread is not ours to give, and a fourth worker or a shard is not worth it (Flow's WHY 20; the web job is not on the critical path once `server` is). Over two speeds the job is 3m03s to 5m10s and no single target fits it.
- `e2e-static` and `web`: `npm ci` is a sixth to a half of each job on a cache hit, for a reason that is not known.
- The nightly `e2e` (13m38s against 8m00s / 15m00s) grew from 113 tests (when the row was set) to 254 on four workers; it is not investigated further here.

#### Outcome

No budget moved in the 2026-11-15 commit; the 1.24.0 plan closed the open items:
- G2 (2026-11-15): "Runner facts" in every budgeted job, vitest's JSON report and summary, named Gradle and `npm ci` steps, and `TEST_FORKS: "2"` after the weights refresh (trial judged below).
- G3 (2026-11-15): `npm ci --timing` on the web and e2e workspaces (4-CPU runners, cache hit) gave 34.6 s and 30.0 s, of which `reify:audit` 30.3 s and 29.4 s: the install waits on its built-in audit's advisory calculation for the typescript-eslint chain, not on install scripts or the lockfile.
  With `--no-audit --no-fund` web installs in 11.8 s and e2e in 2.2 s (the e2e audit step then takes 46.8 s, so that cost moved); the flags are on all four installs (`ci.yml`'s web and `e2e-static`, `e2e.yml`, the `Dockerfile`).
- G4: the coverage floors, after the last code commit.
- G5: the closing re-baseline, below.

#### Closing: the re-baseline (G5, 2026-11-24)

**Sample.** The last ten green master `ci` runs on the final workflow (`ci.yml` has comment edits only since `7c3642b`, the `--no-audit` fix): #280-#287, #289 (green on its re-run; its first attempt failed on a Maven Central 429) and #290, 2026-11-23 and 24, at `260aca8`, `d80445b`, `42104f5`, `c42867e`, `f6a6c3f`, `ffaa639`, `84961f3`, `f8574df`, `8f51403`, `06fb28a`.
Run ids 45289698488, 45289967710, 45292433612, 45293476642, 45293853827, 45293953460, 45301705569, 45306613628, 45307475382, 45308181176. Red #288 (`images`) is out. Times: `gh run view --json jobs`; CPU: each job's "Runner facts" line; test span: the Test time report's line.

**Buckets.** Slow: AMD EPYC 7763 (2 of 10 `server` runs) and the one Xeon 8573C; fast: Xeon 6975P-C (5 of 10) and EPYC 9V45/9V74. `server`: 9m04s-10m02s on 6975P, 9m39s and 10m37s on 9V45/9V74, 12m34s on 8573C, 13m28s and 14m36s on 7763; `web`: 3m03s-3m11s against 4m28s-4m29s on 7763; `images` and the test span show the same gap. The slow bucket runs about 1.5 times the fast one, and every job draws its own runner. Target = the whole mix's median; the slowest run (always a slow one) sets the alarm.

| Row | Median | Slowest | Was | Now |
|---|---|---|---|---|
| `server-tests` (test span) | 6m36s | 10m13s | 3m / 8m | 7m / 13m |
| `server` | 9m51s | 14m36s | 6m / 10m | 10m / 18m |
| step `server/Build and test (Gradle)` | 9m29s | 14m24s | new | 10m / 18m |
| `web` | 3m10s | 4m29s | 2m / 4m | 3.5m / 6m |
| step `web/Install dependencies` | 8.5 s | 16 s | new | 30 s / 1m |
| `e2e-static` | 70 s | 87 s | 1m / 2m | 1.5m / 3m |
| step `e2e-static/Install dependencies` | 2 s | 2 s | new | 30 s / 1m |
| `images` | 3m07s | 3m41s | 3.5m / 5m | 3.5m / 6m |
| `gradle-vulnerability-scan` | 52 s | 80 s | 1m / 2m | same |
| `changes`, `k8s-static` | 9 s, 10.5 s | 15 s, 16 s | 15 / 30 s, 20 / 45 s | kept |
| local `server-build` (10 `gates.sh` runs) | 3m34s | 4m29s | 3m / 6m | 4m / 6m |
| local `web-gates`, `e2e-static` | 36 s, 9 s | 53 s, 9.7 s | 45 / 90 s, 15 / 30 s | kept |

`e2e-static` run #287 took 6m06s, 300 s of it a stalled checkout fetch: it counts as 66 s. **Kept:** the rule would loosen the row and it was not breached. **Waiting:** the nightly `ci.e2e` and its five `e2e/` steps (7 green nightlies on the final workflow, 2026-11-16 to 23: median 12m31s, slowest 16m49s; three short), and the local `server-test` and `e2e-playwright` (no recorded series).

**The two-fork trial.** The `server` median of 9m51s is 31 % under the 14m16s of the 1.23.0 sample and no red run of the window failed in the `server` job, so two forks stay.

### Astrolabe WHY 4: web, e2e and server over their figures at 9588744 (status check, 2026-12-06)

**Symptom.** At `9588744`: `web` 5m45s (was 3m48s, +51%); nightly `e2e` 16m53s (was 12m17s, over the alarm); `server` 11m42s; `images` 3m40s; local `web-gates` 1m02s (previously 44s).

**Evidence.** The runner CPU is in each job's Runner facts step; fast Xeon 6975P against slow EPYC 7763.
- Web on the same CPU: 3,887 -> 5,192 tests, file-time sum 5m55s -> 10m11s (91 -> 118 ms a test), the pool, outline and proposal pages heaviest (ProjectView 18 -> 27 s, TeamDetails 12 -> 20 s, Roadmap 9.3 -> 17 s).
- e2e: `accessibility.spec.ts` was 7.2-11.7 min of a 7.8-12.3 min Playwright run (94-97%), 340 tests on 4 workers, EPYC 7763 ~1.6x slower than 9V45.
- Server: span/sum 0.507, weights drift 35 of 378 classes, ~3 min of compile before the tests.
- Local `web-gates`: 41-45 s when quiet.

**Cause.** Real growth in web per-test cost and in e2e count; the e2e critical path is one file; the rest is CPU-mix noise in medians of five.

**Outcome.** No budget was raised; e2e and web are re-baselined only after ten runs per CPU bucket (Rules; `ci-times.mjs --by-cpu` gives the buckets).
- **e2e:** the 119-test axe sweep is four files, `accessibility.spec.ts` (32), `-detail` (33), `-integrations` (28: Jira, Flow), `-baselines` (26), titles unchanged. Each describe owns its world, so four workers share what one carried; the critical path should drop to a third (read the next nightly).
- **CPU mix:** `ci-times.mjs --by-cpu` ("How to measure"), with the buckets in `scripts/timings/runner-cpu.mjs`.
- **Server compile:** `--build-cache` on the `server` job's Gradle step with an `actions/cache` archive of `~/gradle-build-cache` (outside `~/.gradle/caches`, which `setup-java` archives too; `ci.md`, `ci.yml` has the reasoning). Checked locally: with the build directories deleted, every compile and `detekt` task came `FROM-CACHE` (24 s against a cold 7m41s; not CI); `:server:test` reports "Caching disabled".
  NOT measured on CI: the saving is for runs that leave `core/` and `server/` alone (all compile and detekt tasks hit) and nil for one that changes server sources; judge it from the "Build and test (Gradle)" step of the next runs of each kind (`--steps server`) and drop it if it saves nothing.
- **Web tests:** the five heavy files (`ProjectView`, `TeamDetails`, `TeamDetails.proposal`, `Roadmap`, `Programs.saved`) were profiled and A/B-timed (six alternating `--maxWorkers=1` pairs on a loaded machine: only the paired direction counts).
  - Where the time goes (`ProjectView.test.tsx`): app code under 3 %; React's development build, Mantine's style props and happy-dom's `getByRole` cost the rest. A median test is a render, so only fewer renders or lighter components would cut it.
  - What changed: `userEvent.setup({ delay: null })` in four files (no assertion touched; the per-action `setTimeout(0)` waits for a fake clock's next tick). `Programs.saved` 9.9 s -> 7.3 s (6 of 6 pairs); the four together about 8 %. `ProjectView` showed no gain and is unchanged.

### Astrolabe WHY 5: the SSO steps of the nightly (2026-12-06, 2.3.1)

**Symptom.** None yet: `e2e.yml` gained "Start the SSO stack" and "Run SSO E2E" (`ci.md`), so the nightly takes longer by their sum.
**Cause and figure.** The two `ci-steps` rows are estimates (1.5 min and 30 s targets), not measurements; the job row `ci.e2e` (8 min / 15 min) is the 1.0.0 figure, already above its alarm (WHY 3: median 12m31s over seven nights).
**Outcome.** No raise: the job row waits for ten green nights on the final workflow, which now include the SSO steps; replace the two estimates and re-baseline `ci.e2e` then (the rule in "Rules"). Until then a nightly over `ci.e2e`'s alarm is not read as an SSO regression unless one of the two step rows is itself over its alarm.

## Review cadence

- Run `node scripts/timings/ci-times.mjs --branch master` at every milestone / PR, and in every checkup; run `local-times.mjs report` when a local gate feels slower.
- The `slow-tests` output of the CI job summary is the first stop when the `server` job regresses: a new class or case near the top of the list is almost always the cause.
- Refresh `server/test-weights.tsv` (after a full green run: `node scripts/timings/local-times.mjs test-weights`) whenever the fork-balance block of `slow-tests --forks N --weights server/test-weights.tsv` warns and at every milestone check; commit it with the run's date in its header.
- **Re-baselining a row** (first done in Astrolabe WHY 3) needs ten green master runs on the unchanged workflow (the nightly: ten green nights or dispatches; local: ten green `gates.sh` runs): target = their median rounded up to 30 s, alarm = the larger of 1.5 x target and 1.2 x the slowest run, rounded up to a minute.
  Bucket the runs by the CPU the "Runner facts" step logs (`ci-times.mjs --by-cpu`) and name the buckets in the entry: the whole mix's median sets the target, the slowest run the alarm. A row the rule would loosen but that was never breached keeps its numbers. A step stalled outside the job's work (a checkout waiting minutes on GitHub) counts net of the stall, said in the entry. With fewer than ten runs a row keeps its figures and its `why` says so.
