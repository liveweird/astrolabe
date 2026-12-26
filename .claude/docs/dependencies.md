# Dependency maintenance

Dependency declarations, lockfiles and `gradle/verification-metadata.xml` are the source of truth.
Keep Gradle and the two npm workspaces (`web/`, `e2e/`) independent; do not upgrade to the newest
major merely because it is available. `.claude/docs/dependency-reproducibility.md` describes the
Gradle lock/checksum mechanism itself (what is covered, the hard empty-`GRADLE_USER_HOME` rule for
regenerating verification metadata, and how to review a regenerated file) — this doc stays focused
on the maintenance workflow: grouping, compatibility pins, and acceptance checks.

## Rules

- **Locks and `gradle/verification-metadata.xml` are the source of truth.** Regenerate them per `dependency-reproducibility.md` (from an empty `GRADLE_USER_HOME`, then a strict cold build); never hand-edit a lock, except the documented `commons-lang3` restore.
- **A Dependabot PR is superseded by a hand-assembled change** on current master; its own checks are evidence for its commit only. A major is taken only after reading its breaking changes, else held with the concrete reason.
- **Pins that travel together move together:** the PostgreSQL image pins, the JDK pins, the Node pins (the table below); every image digest equals the registry's.
- **Every round adds one dated entry** at the top of "Dependency history": what was taken and held, the lock and metadata diff, the provenance.

## Update automation

`.github/dependabot.yml` checks Gradle, each npm workspace, GitHub Actions, Dockerfiles,
Kubernetes image references, and Compose weekly. Ordinary minor/patch updates are grouped by
workspace. Vitest and its coverage plugins form a separate group so their exact-version peers move
together. The Gradle bulk group excludes Exposed and the Netty/Reactor/OpenTelemetry families:
their pins need individual compatibility review before integration. Exclusion from a group does
not ignore an update or exempt it from review.

Dependabot vulnerability alerts and security update PRs are separate GitHub repository settings
from the version-update configuration, and both are currently **disabled** (Flow's state when checked, 2026-10-06; re-check on the new repository:
`gh api repos/liveweird/astrolabe --jq .security_and_analysis` reports `dependabot_security_updates:
disabled`, and the `vulnerability-alerts` endpoint answers 404); enabling them is the owner's call.
Once on, security updates still need the normal checks; never auto-merge a breaking migration to
clear an alert.

Dependabot does not cover every declaration here. At each monthly maintenance pass, inspect the
exact JDK pin in `mise.toml`, Ktor's imported catalog in `settings.gradle.kts`, and the runtime
versions actually used by cached images and local tools. Compare official release metadata, not
just open PRs. The CI toolchain pins (`.nvmrc`, the `java-version` in `ci.yml`, the wrapper checksum,
the kubeconform version/sha) are in that same manual list — see "CI toolchain pins and scans".

**The PostgreSQL image is pinned in THREE places that must move together:** `docker-compose.yaml`,
`k8s/postgres-deployment.yaml` and `PostgresTestSupport.IMAGE`
(`server/src/test/kotlin/PostgresTestSupport.kt`). Dependabot only sees the first two, and as
separate PRs (the `docker-compose` and `docker` ecosystems cannot share a group; the `postgres`
group in `dependabot.yml` merges the `/` and `/k8s` `docker` directories at most). So a Postgres
tag/digest bump lands in ONE hand-assembled PR touching all three literals — close or redo
Dependabot's split PRs into it, re-deriving the digest per the provenance rule below. The
Testcontainers literal is no longer a monthly manual inspection item: `PostgresImagePinTest`
asserts it equals the compose and k8s `image:` values, so a partial bump fails the build.

## Compatibility boundaries

- Keep TypeScript on the supported shared major across web and E2E. TypeScript 7 needs a
  coordinated migration: the current ESLint tooling requires TypeScript below 6.1, and
  `openapi-typescript` uses the compiler API and declares TypeScript 5. The existing web
  `--legacy-peer-deps` exception permits TypeScript 6; it is not permission to bypass arbitrary
  peer conflicts. In particular, all Mantine packages must use the same release.
- Match `@types/node` to the Node runtime major. Keep production on an LTS line; newer types can
  expose APIs missing at runtime even if the build passes.
- Upgrade React/React DOM and their type packages together. Upgrade Vitest and
  `@vitest/coverage-v8` together and validate coverage without lowering floors.
- Read the current rationale in `gradle/libs.versions.toml` before moving Exposed,
  Netty/Reactor Netty, or OpenTelemetry. Inspect published BOMs/POMs as well as release notes.
  `:server:checkDependencyAlignment` must pass, but alignment alone does not prove compatibility.

## Runtime and image verification

Keep PostgreSQL on the same tested major/minor across Compose, Kubernetes and Testcontainers.
External images use exact release tags and reviewed multi-platform digests where available;
refresh both together. The tag describes the intended version, while the digest selects bytes. A
local rebuild without an updated base digest does not pick up security fixes. Verify
`java -version`, `node --version`, and `postgres --version` inside the selected images when
changing runtime pins. A `mise` version identifier may differ from the Java version it installs;
record the actual binary version when verifying a JDK patch.

Use the build-specific local Kubernetes image workflow in `.claude/skills/run-stack/SKILL.md`. Do
not redeploy a mutable `latest` tag and assume every node has the same image. Never remove
development database volumes as part of an update.

## Acceptance checks

Refresh each changed workspace from its committed lockfile. For Gradle changes, regenerate the
project and buildscript locks with the command below and review their diff. Run each changed
workspace's documented lint, dead-code, type, test/coverage and build gates; regenerate frontend
API types and confirm there is no unexplained schema drift. Run `npm audit` in both workspaces and
distinguish runtime advisories from development-only exposure. For Gradle changes, run the
complete build and alignment gate on the pinned JDK; database changes need a fresh Testcontainers
database and the complete server suite, including concurrency cases.

Build the application image, verify health, and run the full Playwright journeys after
cross-stack updates. Existing Dependabot PR checks are evidence for their recorded commit only;
refresh against current master before merging. A version check or npm audit is not a comprehensive
JVM/container vulnerability scan.

Regenerate the Gradle project/buildscript/plugin lockfiles with:

```
./gradlew :verifySettingsPluginAudit :buildEnvironment :core:buildEnvironment :server:buildEnvironment \
  :dependencies :core:dependencies :server:dependencies --write-locks
```

then review the diff; do not hand-edit generated locks. `.github/workflows/ci.yml`'s
`gradle-vulnerability-scan` job scans all seven Gradle lockfiles (root/settings/core/server,
project + buildscript) with Trivy and fails on a HIGH or CRITICAL advisory; the Docker build
copies the locks before resolving server dependencies.

A dependency or plugin change also needs `gradle/verification-metadata.xml` regenerated in the
same commit — Gradle's separate SHA-256 checksum gate on every resolved artifact. This step has a
hard rule: it **must** run from an empty `GRADLE_USER_HOME` (a warm one silently omits checksums
for anything already cached), so it is a separate command from the plain `--write-locks` one above,
not an extra flag tacked onto it:

```
export JAVA_HOME=$(mise where java)
export DOCKER_HOST=unix://$HOME/.orbstack/run/docker.sock
GRADLE_USER_HOME=$(mktemp -d) ./gradlew --write-verification-metadata sha256 \
  :verifySettingsPluginAudit :buildEnvironment :core:buildEnvironment :server:buildEnvironment \
  :dependencies :core:dependencies :server:dependencies \
  build :server:installDist
```

A bump must also pass `:checkVerificationMetadata` (it rides `check`): prune what a clean regeneration drops, per
`dependency-reproducibility.md` "Pruning superseded entries".

Then validate from a second, also-empty `GRADLE_USER_HOME` with
`./gradlew --dependency-verification strict build` before committing. See
`.claude/docs/dependency-reproducibility.md` for what this covers, why the task list must resolve
every configuration CI and the Docker build resolve, and how to review the generated checksums.
`.github/workflows/ci.yml`'s `server` job checks `gradle/verification-metadata.xml` is present,
runs `--dependency-verification strict`, and diffs it (with the lockfiles) after the build; the
Docker build's `server` stage copies the whole `gradle/` directory, so it picks up the file
automatically once it exists.

## CI toolchain pins and scans

`.github/workflows/ci.yml` and `e2e.yml` run on the toolchain the repo was verified on, and scan what
ships. Dependabot covers none of the pins in the first three rows — bump them by hand, together.

| Pin / gate | Where | Bump rule |
|---|---|---|
| JDK `21.0.13` (`actions/setup-java` `java-version`, both Gradle jobs) | `ci.yml` | the exact patch of `mise.toml`'s `java` and the Dockerfile's `eclipse-temurin:21.0.13.1_2` tags: one PR moves all three. A respin is `temurin-21.0.13.1+2.0.LTS` in mise (older entries folded it into the build number, `temurin-21.0.12+101.0.LTS`; the guard reads both); `setup-java` resolves `21.0.13` to its newest respin, so `ci.yml` names the patch and the Dockerfile tag the respin. `node scripts/check-toolchain-pins.mjs` (an `e2e-static` step) fails with a line per mismatch if the JDK or node pins diverge |
| Node `24.24.0` (`node-version-file: .nvmrc`, web/e2e-static/e2e jobs) | `.nvmrc` | mirrors `mise.toml`'s `node` and the Dockerfile's `node:24.24.0-alpine` (guarded by the same script); `.nvmrc` holds the bare version, no `v` |
| Node `24.24.0` image of the SSO e2e stub provider (`image: node:24.24.0-alpine@sha256:…`) | `e2e/compose.sso.yaml` | Dependabot's `docker-compose` ecosystem watches `/` only, so this copy moves by hand with the Dockerfile's `node:` tag AND digest; `node scripts/check-toolchain-pins.mjs` fails on a tag or digest that differs from `mise.toml`'s node or the Dockerfile's digest |
| Gradle `distributionSha256Sum` | `gradle/wrapper/gradle-wrapper.properties` | the wrapper validates the downloaded distribution against it (CI, local, and the Docker build's `./gradlew --version`). On a Gradle bump take the value from `https://services.gradle.org/distributions/gradle-<version>-bin.zip.sha256` (the `bin` type the URL uses), confirm it against a `shasum -a 256` of the downloaded zip, and change URL and checksum in the same commit |
| `npm audit --omit=dev --audit-level=high` | `ci.yml` `web` | runtime dependencies only (a dev-tool advisory never reaches the bundle). The LAST step of the job, so an overnight advisory cannot hide the real gate results |
| `npm audit --audit-level=high` | `ci.yml` `e2e-static` | every e2e dependency is a dev tool, so the whole tree. Also the last step |
| `trivy image` (HIGH/CRITICAL, `--ignore-unfixed`, exit 1) | `ci.yml` `images` (master pushes) and `e2e.yml` (nightly, the last step) | the same digest-pinned `trivy:0.74.0` as the Gradle lockfile scan — three copies of the pin, bump them together; run against the compose-built `flow-app`. The nightly copy catches an advisory published between merges. A red step is a fixable OS-package or JAR advisory: refresh the base-image digests (see "Runtime and image verification") or the dependency. It cannot be waived per-CVE without a `.trivyignore` with a dated justification — there is none |
| `kubeconform v0.8.0` (`-strict`, Kubernetes 1.33.0) | `ci.yml` `k8s-static` | the tarball is pinned by sha256 in the workflow (`CHECKSUMS` file of the release); bump version and sha together. Kubernetes version follows the local OrbStack cluster |
| `actions/cache` | `ci.yml` `web` (the ESLint cache), `e2e.yml` (the Playwright browsers) — the BuildKit layer cache and `docker/setup-buildx-action` are not used by either image build | SHA-pinned like every action; Dependabot's `github-actions` ecosystem updates it |
| `kubeconform -schema-location` (`yannh/kubernetes-json-schema@8df8a883…`) | `ci.yml` `k8s-static` (`KUBECONFORM_SCHEMAS`) | the schema repo is pinned to a commit so an upstream schema change cannot redden the job; move it with the kubeconform version |

The npm audits are a moving gate: a newly published advisory can turn an unrelated PR red. That is the
point — fix the dependency, or (if it is a false positive for how the package is used) record a
justified, dated exception here and adapt the audit step in the same PR (`npm audit` has no built-in
allow-list); never lower `--audit-level` to get green. Measured state on 2026-09-30: `npm audit` reports 0 vulnerabilities in
`web` (full and `--omit=dev`) and in `e2e`; the locally built image scans clean (no fixable
HIGH/CRITICAL) — those are the baselines the gates started from.

**Image build cache: none.** Both image builds (`ci.yml` `images` on master pushes, the nightly `e2e`) are a plain
`docker compose build`. A BuildKit `type=local` layer cache persisted with `actions/cache` was tried in Flow and removed: it cost more than it saved, and each ~1 GB cache entry pushed
the repository over GitHub's 10 GB cache quota and evicted the Playwright browser cache. Do not re-add one without re-measuring both.

## Buildscript advisory follow-up (inherited from Flow, 2026-09-26)

CI scans reported CVE-2026-84939 in the root plugin classpath's transitive
`org.freemarker:freemarker` 2.3.32 (caught in Covenant first). A root buildscript constraint selects
Apache FreeMarker 2.3.35, and the regenerated root buildscript lockfile records that version. This is a
build-time dependency; it is not packaged in the application runtime.

## Lessons ported from Toadie's Dependabot rounds (2026-09-26)

Sibling project Toadie hit these in its own weekly Dependabot rounds; they generalize to any
workspace here running the same tools:

- **A `knip` bump can add or drop findings with no change to this repo's code.** Toadie's 6.36
  started counting an export used only inside its own declaring file as unused, and separately
  raised a "Configuration hint … Remove from ignore" finding for an `ignore` entry that no longer
  suppressed anything. Read the whole `npm run knip` output on a Dependabot `knip` bump, not just
  a `grep knip` on the CI log — the failure can hide behind an unrelated-looking hint line. Fix by
  dropping the now-needless `export` keyword or `knip.json` ignore entry; do not silence the new
  rule. Flow's own `knip.json` carried exactly this stale entry (`ignore: ["src/api/schema.ts"]`)
  by the time this section was written — `schema.ts` is now fully consumed, so the entry was
  removed rather than kept as a no-op.
- **A required "Quality gate" style status check makes Dependabot PR merges serial, not
  parallel.** If branch protection requires every PR to contain the target branch's current HEAD,
  update-branch a Dependabot PR, wait for its checks, merge, then update-branch the next one —
  merging cheapest/most-likely-green first keeps a later red PR attributable to its own diff
  rather than a stale base. A config-only PR (`.github/**`) that doesn't change a Docker image can
  have its downstream image rebuild run in parallel with its own CI, since nothing about the image
  input changed.

## Dependency history

Flow's batch-by-batch bump log (2026-09 .. 2026-10) is not carried over: Astrolabe starts from the dependency set Flow resolved at `e9c3b726` (minus WireMock and the
Jira/GitLab-only clients), and its own rounds are recorded below, newest first, as they happen. The v0.1.0 lockfiles and `gradle/verification-metadata.xml` were
regenerated from an empty `GRADLE_USER_HOME` per `dependency-reproducibility.md`.

- 2026-12-26 (after 2.10.0; Dependabot PRs #79 to #82, #87 to #89, #91 and #92 superseded by one hand-assembled change, #90 held). **Taken:** `login` 1:4.13+dfsg1-4ubuntu3.4 as a runtime-stage upgrade floor
  (`0c408665`, a HIGH shadow-utils advisory in the Temurin base failed every PR's `images` job); Flyway 13.15.0, logback 1.6.10, r2dbc-postgresql 1.1.4 (fixes the leaked socket upstream, so
  `LeakedSocketGuard` finds nothing to close and its test now pins the driver's own close), r2dbc-pool 1.0.3, the Reactor 2026.0.1 train (reactor-netty 1.4.1 on Netty 4.2.22), Exposed 1.6.2
  (the 1.6.1 heap growth is by design, held by the 1 GB test heap), the Ktor catalog 3.6.3, Jackson 2.23.1, kotlinx-datetime 0.9.1-0.6.x-compat (bytecode scan: only exposed-core references it, every
  reference resolves), WireMock 3.13.3 with both stub images, Gradle 9.9.4 (checksum equal to the published `.sha256`); PostgreSQL 19.0's new digest `6b82e2d3…` in its three pins, Node 24.24.0's
  `deb5d667…` in its two image pins, Mailpit 1.35.1, the web and e2e minor-patch groups (one Mantine 9.9.1, react-virtual 3.15.4 exact) plus `npm audit fix` (postcss-selector-parser 7.2.1, semver 6.3.2).
  **Held:** OpenTelemetry 1.69.1 (#90): no instrumentation line pairs with it yet (2.34.0 imports 1.68.0). **Locks and metadata:** server, server buildscript and settings locks; 567 components, 140 added,
  140 dropped, no existing checksum changed; commons-lang3 restored to 3.21.0. **Provenance:** the 216 new artifacts equal Maven Central's (41 `.sha256`, 172 `.sha1`) and the Plugin Portal's (3) checksum
  files; every image digest equals the registry's. **Audit:** `web` and `e2e` 0.
- 2026-12-16 (2.10.0; ported from Toadie). **Taken:** `react-joyride` 3.2.0 as an exact web pin and its npm lock resolution. No Gradle dependency, lock or verification-metadata change.
- 2026-12-15 (after 2.9.0; Dependabot PR #51 superseded by one hand-assembled change). **Taken:** PostgreSQL 19.0 in the Compose, Kubernetes and Testcontainers pins; the multi-platform digest `5ff02674…` was read from the registry and the image reports PostgreSQL 19.0, uid/gid 70 and
  `PGDATA=/var/lib/postgresql/19/docker`. The existing PostgreSQL 18 directory stays in the same volume or PVC; `scripts/restore-postgres-19.sh` restores a stopped-writer custom-format dump into a new sibling directory, and `scripts/postgres-19-upgrade.md` gives the Compose and Kubernetes cutovers
  and pre-write rollback. No Gradle dependency, lock or verification-metadata change.
- 2026-12-13 (2.7.0; Dependabot PR #76 superseded). **Taken:** `@tanstack/react-virtual` 3.14.34 (exact pin) and `@types/node` ^24.19.5 (web). No Gradle or image change.
- 2026-12-13 (2.6.1; Dependabot PR #75 superseded). **Taken:** `@testing-library/user-event` ^14.6.15 (web dev dependency). No Gradle or image change.
- 2026-12-13 (2.5.1; Dependabot PRs #69 and #74 superseded by one hand-assembled change). **Taken:** Node 24.24.0 in its four pins (the Dockerfile and SSO stub digest `0b019592…` read from
  the registry, equal to the PR's) and react-virtual 3.14.33 (virtual-core 3.19.18; still an exact pin). **Held:** PostgreSQL 19 (#51). No Gradle change, so no lock or metadata change.
- 2026-12-13 (2.4.1; Dependabot PRs #69 to #73 superseded by one hand-assembled change). **Taken:** Netty 4.2.22.Final (the catalog's `netty` BOM), plexus-utils 4.3.0 (the `server` buildscript floor),
  Node 24.23.0 in its four pins (the Dockerfile and SSO stub digest `c20202e3…` read from the registry, equal to the PR's), the web-minor-patch group (every `@mantine/*` on 9.9.1, one version in the
  lockfile; Tabler icons 3.58, TanStack Query 5.108.7, react-virtual 3.14.32, i18next 27.2.12, knip 6.55, typescript-eslint 8.75, Vite 8.4.2) and the e2e group (knip, typescript-eslint). **Code:**
  `useDeleteConfirm` counts the deleted row's kebab as Mantine's return focus (9.9's `Menu` focuses its trigger on an item click). **Held:** PostgreSQL 19 (#51). **Locks and metadata:** the `server`
  lock moves the Netty family only, the buildscript lock plexus-utils only (`commons-lang3` 3.22.0 put back to 3.21.0 again); a clean regeneration (file deleted, empty `GRADLE_USER_HOME`; the locks were
  written with `--dependency-verification lenient`, as the new artifacts had no checksums yet) swaps 30 components (Netty 4.2.21 → 4.2.22, `plexus` 27 → 28, plexus-utils 4.2.0 → 4.3.0), adds and drops
  nothing else and changes no existing checksum; a strict cold build passes. `npm audit`: runtime 0, e2e 0, the web dev-tree `glob` advisory unchanged.

### Rounds of early 2026-12 (2.3.1 to 2.3.3)

- 2026-12-11 (2.3.3). **Taken:** glibc 2.39-0ubuntu8.13 (`libc6`, `libc-bin`, `locales`) as runtime-stage upgrade floors in the root `Dockerfile`: a HIGH glibc advisory in the pinned Temurin base failed the nightly Trivy scan. No lock or metadata change; the base digest is unchanged.
- 2026-12-06 (after 2.3.1; PR #67 superseded). **Taken:** the web-minor-patch group, all 23 updates at the PR's versions: every `@mantine/*` on 9.8.3 (the lockfile holds one Mantine version,
  `@mantine/store` too), `@tabler/icons-react` 3.55.0, `@tanstack/react-query` 5.108.4, `@tanstack/react-virtual` 3.14.31, `i18next` 27.2.10, `react-router-dom` 7.18.7, `recharts` 3.11.3,
  `vite` 8.4.1 and the dev-tool patches. **Held:** nothing. **Our code:** none, no test changed. **Audit:** `web` 0 runtime, 4 moderate in the full tree (the `glob` chain below); `e2e` 0.
- 2026-12-06 (PR #68 superseded): Kotlin 2.5.0 (three plugins); detekt 1.23.8, Kover, Ktor, Exposed and `core` unchanged, no code change. Metadata: 38 components added, 36 dropped, no checksum changed; the 74 new artifacts equal Central's `.sha1`. AppCDS list kept.
- 2026-12-06 (after 2.3.1; PRs #63, #58, #50 superseded). **Taken:** Ktor 3.6.2 (catalog and plugin; moves `java-jwt` 4.6.2, `jwks-rsa` 0.24.2, `config` 1.4.10, `kotlinx-io` 0.9.3,
  `slf4j-api` 2.0.20, test-only `httpclient5` 5.6.5/`httpcore5` 5.4.4), `postgresql` 42.7.15, Gradle 9.9.3 (both checksums equal the official files), the **Reactor train 2026.0.0** (a major: core 3.9.0,
  netty 1.4.0 on Netty 4.2.20 under our 4.2.21 pin, pool 1.3.0; r2dbc and Exposed unchanged, one version per family, the whole suite green) and **Temurin 21.0.13.1+2** in every pin (`mise.toml`,
  Dockerfile digests, `CLAUDE.md`, run-stack skill; `check-toolchain-pins.mjs` reads the new mise spelling; `ci.yml` keeps `21.0.13`). AppCDS list regenerated on the new image (it also gained
  the 2.3.0 sign-in classes), archive valid. **Held:** PostgreSQL 19 (#51, #49): it cannot start on the PG18 volumes (compose, k8s) without a dump-and-restore or `pg_upgrade` (BACKLOG). Open: trivy 0.76.2,
  `commons-lang3` 3.22.0 (put back to 3.21.0). **Code:** none. **Locks and metadata** (clean regeneration, strict cold build): `server` 123 lock lines, the buildscript and settings locks one family each;
  565 components, 130 added, 130 dropped, no existing checksum changed. **Provenance:** the 198 new artifacts equal Central's checksum files, the three plugin files the Plugin Portal's; image digests equal
  the registry's (Dependabot's were the tag's earlier build).
- 2026-12-06 (after 2.3.1; PRs #54, #55, #56, #59, #60, #61, #65 superseded). **Taken:** the e2e group (`@axe-core/playwright` 4.14.1, `@playwright/test` 1.65.2, `@types/node` 24.19.4, `eslint` 10.16.0,
  `globals` 17.15.0, `knip` 6.50.0, `typescript-eslint` 8.74.0), vitest 5.1.2, `@testing-library/jest-dom` 8.0.0 (drops vitest < 5 only), `i18next` 27.2.9 TOGETHER with `react-i18next` 18.0.3 (one copy each;
  its changed defaults miss us: `fallbackLng` and `escapeValue: false` are set, no empty translation, `Trans` with `components` only), `actions/setup-node` 7.2.0 (`8fccf151…`, the tag's commit) and
  Mailpit 1.34.1 (its one pin, `docker-compose.yaml`; digest equal to the registry's). **Held:** nothing. **Our code:** none. **Audit:** `e2e` 0, `web --omit=dev` 0, `web` full tree 4 moderate (the `glob` chain below).
- 2026-12-06 (2.3.1, the red CI). `npm audit fix` without `--force`, lockfiles only, no major bump. `e2e/`: `cross-spawn` (critical, three new advisories, dev-only through eslint) and `minimatch` (through `eslint-plugin-sonarjs`) moved; 0 vulnerabilities, the `e2e-static` gate green again. `web/`: the same plus `fast-uri` and `ws`; `--omit=dev` stays 0, the full tree falls from 9 to 4 moderate, one chain (`glob` under spectral-cli's rollup bundler, offered only as a `--force` downgrade; BACKLOG). The Gradle plugin-portal retries moved no dependency (`ci.md`).

### Rounds of 2026-11

- 2026-11-25 (after 1.27.0; Dependabot PRs #34 and #42 to #47 superseded by hand-assembled commits). **Taken:** PostgreSQL 18.7 in the three pins, the two Temurin 21.0.13_9 digests, Netty 4.2.21
  (undoes 4.2.20's accidental glibc 2.33 requirement in the native transports), Flyway 13.13.0, logback 1.6.8, Gradle 9.9.2 (`distributionSha256Sum` equal to `gradle-9.9.2-bin.zip.sha256`; the wrapper
  jar already equals `gradle-9.9.2-wrapper.jar.sha256`), knip 6.47 in both workspaces and the web group with every `@mantine/*` on 9.8.2. **Why four PRs were red:** #34 and #43 each move one of the
  pins `PostgresImagePinTest` compares, #45 and #47 carry no locks and no metadata; no library broke anything. **Our code:** none, only `keptSuperseded`: `netty-bom` 4.2.20 is new there and
  `opentelemetry-bom` 1.67.0 stays, both imported by flyway-parent 13.13.0; the other lines keep their referrer.
  **Locks and metadata** from a clean regeneration: exactly the three families, 35 components added, 34 dropped, no checksum changed for an existing coordinate. `commons-lang3` 3.22.0 left out again.
  **Provenance:** all 71 artifacts gained equal Maven Central's own checksum file (64 by `.sha256`, 7 by `.sha1`); each image digest equals the registry's.
- 2026-11-25 (1.26.1; Dependabot PRs #29, #30, #31 and #40 superseded by one hand-assembled change). **Taken:** Flyway 13.12.2, logback 1.6.7, Jackson 2.23.0 (catalog plus the `server` buildscript
  constraints; `jackson-annotations` 2.23 is versioned by minor), swagger-parser-v3 2.1.49 (swagger-core 2.2.55 and, on the test classpaths, snakeyaml 2.7), `plexus-utils` 4.2.0, Gradle 9.9.1 and
  OpenTelemetry 1.68.0 **together with** the instrumentation line 2.34.0-alpha (PR #29 alone bumped the SDK; the BOM POMs pair 2.33.1 with 1.67.0 and 2.34.0 with 1.68.0). **Held back: Exposed 1.6.1
  (PR #21).** Its red CI was no compile error, only missing `verification-metadata.xml` entries. With them it compiles and all 2,870 tests pass, but the test JVMs' live heap grows by about a fifth and
  the Kover agent runs out of memory at the default 512 MiB (four runs out of four on 1.6.1, none on 1.6.0 with everything else bumped; the catalog note has the numbers; `-Xmx1g` passes).
  1.6.1 still asks `kotlinx-datetime-jvm` 0.7.1-0.6.x-compat, so the constraint below stays.
  **Our code:** only `keptSuperseded` (its keys became `"group:name@version"`, `dependency-reproducibility.md` "Pruning superseded entries"). **Locks and metadata** from a clean regeneration, then a
  strict cold build: the requested families plus `okhttp` 5.5.1 in `core` (asked by OpenTelemetry 1.68.0), `snakeyaml` 2.7 and `kotlin-stdlib` 2.4.21 in the buildscript locks (Gradle 9.9.1 embeds
  it). **Provenance:** all 101 artifacts gained equal Maven Central's own checksum file (94 by `.sha256`, 7 by `.sha1`).
  **Images and npm in the same round:** PostgreSQL 18.6-alpine keeps its tag and moves its digest in the three pins (PRs #34, #36), Node 24.22.3 with its pins and Dockerfile digest (#35), Mailpit 1.34.0 (#37), `setup-java` 6.3.0 (#32), the vitest pair 5.1.1 (#33), the e2e group (#38) and the web group with every `@mantine/*` on 9.8.1 (#39); each digest equals the registry's (`docker buildx imagetools inspect`).
- 2026-11 (1.14, kotlinx-datetime skew): `kotlinx-datetime` is transitive only and resolved to 0.7.1-0.6.x-compat on the compile classpath but 0.8.0-0.6.x-compat at runtime. Cause: Exposed 1.6.0 declares
  `kotlinx-datetime-jvm` 0.7.1 in its API scope, while `ktor-openapi-schema` 3.6.1 (via `ktor-serialization-kotlinx`) declares 0.8.0 in its runtime scope only, so only the runtime graph sees the higher request. Fixed with a
  `server` `implementation` constraint on both coordinates (`kotlinx-datetime`, `kotlinx-datetime-jvm`) at the 0.8.0 the runtime already ran (catalog key `kotlinx-datetime`, rationale there), and `checkDependencyAlignment`
  now has a kotlinx-datetime family checked across the compile AND runtime classpaths (the only family that reads both). The lock diff is the two `server/gradle.lockfile` lines collapsing into one and the metadata diff is the dropped 0.7.1 `kotlinx-datetime-jvm` entry (the file equals a clean regeneration from an empty `GRADLE_USER_HOME`). Drop the constraint once Exposed asks for 0.8.0+.
  Lock regeneration note: `--write-locks` also re-resolves the server buildscript classpath, which now picks `commons-lang3` 3.22.0 (3.21.0 locked): put that line back by hand unless the bump is the point.
- 2026-11 (v1.1.0 C1, the Jira sync's transport and stub): two **test-only** dependencies added to `server/` (`testImplementation`): `org.wiremock:wiremock-standalone` 3.13.2 (catalog key `wiremock`, `libs.wiremock.standalone`) and
  `io.ktor:ktor-client-mock` 3.6.0 (`ktorLibs.client.mock`, the Ktor catalog's version). Locks and `gradle/verification-metadata.xml` were regenerated from an empty `GRADLE_USER_HOME` (the dependency-report tasks of the
  command above with `--write-locks` and `--write-verification-metadata sha256` together, then the documented build-driven pass and the strict check from a second empty home); the lock diff is exactly the three
  `server/gradle.lockfile` lines (`ktor-client-mock`, `ktor-client-mock-jvm`, `wiremock-standalone`, test classpaths only). The metadata diff is those artifacts plus the POM/module files of the transitive versions that lose
  conflict resolution (Gradle verifies every metadata file it reads). **Provenance** (not just "what Gradle fetched"): the `wiremock-standalone-3.13.2` jar and pom sha256 equal the `.sha256` files Maven Central publishes next to
  them AND the entries Flow's own metadata recorded independently (Flow runs the same pin); `ktor-client-mock-jvm-3.6.0` jar and module equal Flow's entries too. `:server:checkDependencyAlignment` reads the runtime classpath only,
  where neither appears (the standalone artifact shades its Jackson/Jetty, so it adds no second family to the test classpath either).
- 2026-11 (v1.0.0 checkup C7): `eslint-plugin-jsx-a11y` `^6.10.2` added to `web/` devDependencies (`npm install --legacy-peer-deps --save-dev`; lockfile purely additive: 20 dev packages, no removals).
  Its declared `eslint` peer stops at `^9` while the SPA is on ESLint 10 — the `--legacy-peer-deps` exception tolerates it, the flat config (`jsxA11y.flatConfigs.recommended`) loads and lints
  cleanly; revisit when a 6.x/7.x release declares ESLint 10.

Dependencies kept for a future consumer (Ktor's OkHttp client engine with `infra/outbound/OutboundGuard.kt`'s guarded `OkHttpClient`) stay on the classpath
only while a test or source file uses them; knip/dependency analysis flags an orphan, and a consumer-less one is deleted and re-added with the sync. `ktor-client-mock` was re-added with the sync's transport
(`infra/fetch/SourceHttp`'s suites drive it through a `MockEngine`).

## WireMock (the Jira and Flow stubs; test-only)

One engine, three carriers, **one version**: the in-JVM stub servers (`JiraStubServer`, `FlowStubServer`; the `wiremock` entry of `gradle/libs.versions.toml`, test classpath only) and the `jira-stub` and `flow-stub` images (`sample-data/jira-stub/Dockerfile`, `sample-data/flow-stub/Dockerfile`, the SAME tag and digest line:
`FROM wiremock/wiremock:<tag>@sha256:<index digest>`, served on the compose and Kubernetes stacks) must run the same WireMock, so the mappings behave identically in the suite and on the stacks.
Dependabot sees both (the Gradle catalog entry, and the `docker` ecosystem has `/sample-data/jira-stub` and `/sample-data/flow-stub` in its `directories`) but as separate PRs, like the Postgres pins: land ONE hand-assembled PR moving the catalog
version, both Dockerfiles' tag and digest (re-derive the multi-platform index digest with `docker buildx imagetools inspect wiremock/wiremock:<tag>`), and regenerate locks and verification metadata per
`dependency-reproducibility.md`. `JiraStubFixtureTest` asserts the catalog version equals the Dockerfile tag (and that a digest is pinned) and `FlowStubFixtureTest` that the Flow Dockerfile's `FROM` line equals the Jira one's, so a partial bump fails the build. The mapping/response format is the engine's:
after a bump re-run `JiraStubFixtureTest` and `FlowStubFixtureTest` (they replay every request shape against the committed `sample-data/jira-stub` and `sample-data/flow-stub`).

## Web runtime dependencies with a pairing rule

Installed with `npm install --legacy-peer-deps` (the existing web exception: recharts' React peers are tolerated the same way `openapi-typescript`'s TypeScript peer is).

- `@mantine/charts` (**exact**) — the telemetry panel's charts (and any later chart). Pinned to `@mantine/core`'s release, exactly like `@mantine/spotlight` and `@mantine/dates`:
  **every `@mantine/*` package must sit on one version** — a chart/date package a minor behind core renders unstyled or throws on a changed prop contract. The
  `web-minor-patch` Dependabot group batches every `@mantine/*` bump into one PR; check the resulting lockfile diff shows one Mantine version.
- `recharts` — `@mantine/charts`' rendering engine (a peer it does not bundle). ~400 kB: it must only ever enter **lazy chunks** (`npm run build` shows it as its own chunk, and the main
  `index-*.js` stays free of it). Each chart component imports `@mantine/charts/styles.css` itself — without it the tooltip renders unstyled.
- `@mantine/dates` (**exact**) and `dayjs` — the date pickers (the Polish calendar locale is `dayjs/locale/pl`; a third UI language would need its dayjs locale added there too). The planning
  increments' schedule and target-window editors use them.
- **`react-is` override** (`web/package.json` `"overrides": { "react-is": "^19" }`): under React 19 the tree otherwise keeps `react-is@17` (pulled by `@testing-library/dom`'s
  `pretty-format` and `prop-types`), and recharts imports `isFragment` from `react-is` — which must match React's major. `npm ls react-is` must show one version; keep the
  override matched to React's major when React moves.
- `@dnd-kit/core` 6.3.1, `@dnd-kit/utilities` 3.2.2 (**both exact**, `npm install --legacy-peer-deps --save-exact`) — the shared `Timeline*` component's bar, row and draw drags (`timeline.md`; the project, team and roadmap pages). `utilities` is shared by `core`'s
  consumers, so **move the two together and check the lockfile resolves one copy of each** (`npm ls @dnd-kit/core @dnd-kit/utilities`). `@dnd-kit/sortable` was removed in v0.6.0 with the Roadmap's sortable list: the timeline's row drag is its own (`kind: "row"`, no row transform, `timeline.md` "Row drag"),
  so do not add it back. The 0.x `@dnd-kit/dom`/`@dnd-kit/react` rewrite is a different, incompatible API and is NOT what these are — do not mix it in. They ride only the lazy chunks of the pages that use the Timeline (`npm run build`; the main `index-*.js` stays free of them).
- `@tanstack/react-virtual` 3.15.4 (**exact**, `npm install --legacy-peer-deps --save-exact`) — row virtualisation of the shared `Timeline*` component (`components/Timeline.tsx`, `timeline.md`), active only above `virtualizeFrom` rows (default 80).
  It brings `@tanstack/virtual-core` (resolved by its own pin in the lockfile). It rides only the chunk of the page that imports `Timeline` (lazy, like every page): `npm run build` must show no `react-virtual` code in
  `index-*.js`. Its `useVirtualizer` is flagged by `react-hooks/incompatible-library`; the one disable in `Timeline.tsx` carries the reason.
