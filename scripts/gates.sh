#!/usr/bin/env bash
# The local gates, the way CI runs them, each timed into the shared timings TSV
# (scripts/timings/local-times.mjs record; see .claude/docs/build-times.md "How to measure").
#
#   scripts/gates.sh [server|web|e2e|all]      (default: all)
#
# Stops at the first failing gate and exits with its code.
#
# What the three stages cover beyond the build/test gates: web = API-contract, lint, knip (plain, then production mode: an export only a test uses fails), shuffled coverage,
# build; e2e = the Docker-free statics (lint, knip, typecheck, scenario parity, `test:setup`) plus the
# toolchain-pins drift check (scripts/check-toolchain-pins.mjs), the docs shape check (scripts/check-docs-shape.mjs: line, section and heading limits, `## Rules`, CLAUDE.md's table, anchors; its list of docs not yet restructured is NOT_YET) with its self-test, the class-list script's teardown self-test (scripts/cds-classlist-compose.test.mjs), and the sample-plan generator's and loader's `node --test` self-tests (one `node --test <file>` each: node skips a missing file when another argument matches, but a single missing file fails),
# plus the Jira stub generator's self-test and its determinism check: generate twice into scratch directories, `diff` the two, and `diff` a fresh run against the committed sample-data/jira-stub and expected.json;
# the Flow stub generator (sample-data/flow) gets the same self-test and generate-twice-and-diff against sample-data/flow-stub and its expected.json.
#
# CI-ONLY on purpose (.claude/docs/ci.md "Local gates vs CI"), none of them is a gate a code change can fail on its own:
#   - `npm audit` (web runtime deps, e2e full tree) and the HIGH/CRITICAL Gradle lockfile vulnerability scan: they
#     read a live advisory database, so the result changes overnight without a commit and needs the network;
#   - kubeconform over k8s/ (k8s-static): needs a downloaded, checksum-pinned binary and the schema repository;
#   - the Trivy image scan and the AppCDS archive check: need a built image (master only).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

which_gates="${1:-all}"
case "$which_gates" in
  server | web | e2e | all) ;;
  *)
    echo "usage: scripts/gates.sh [server|web|e2e|all]" >&2
    exit 2
    ;;
esac

record=(node "$root/scripts/timings/local-times.mjs" record)

# The fork count the server gate runs with (-Pforks, 1..3; default 2: the weight-balanced two-fork run, build-times.md "Budgets"; ASTROLABE_FORKS=1 is CI's single test JVM).
server_forks="${ASTROLABE_FORKS:-2}"

server_build() {
  if [ -z "${JAVA_HOME:-}" ] && command -v mise > /dev/null 2>&1; then
    JAVA_HOME="$(mise where java)"
    export JAVA_HOME
  fi
  local orbstack="$HOME/.orbstack/run/docker.sock"
  if [ -z "${DOCKER_HOST:-}" ] && [ -S "$orbstack" ]; then
    export DOCKER_HOST="unix://$orbstack"
  fi
  # `|| return`: run_gate calls this in an `||` context, where bash ignores `set -e` inside the function, so without it a
  # failed build fell through to the `if` below and the function returned 0 — the gate printed PASS for a red build.
  "${record[@]}" server-build -- "$root/gradlew" cleanTest check :server:installDist :verifySettingsPluginAudit -Pforks="$server_forks" || return
  # The lockfile and verification-metadata check CI runs after its build (ci.yml "Confirm lockfiles and verification metadata match").
  git -C "$root" diff --exit-code -- gradle/verification-metadata.xml gradle.lockfile settings-gradle.lockfile buildscript-gradle.lockfile core/gradle.lockfile core/buildscript-gradle.lockfile server/gradle.lockfile server/buildscript-gradle.lockfile || return
}

web_gates() {
  # The shuffle seed is printed (CI writes it to the job summary), so a shuffle-order failure can be replayed with
  # `cd web && npm run test:coverage -- --sequence.shuffle --sequence.seed=<seed>`.
  local seed="$RANDOM$RANDOM"
  echo "vitest shuffle seed: $seed"
  "${record[@]}" web-gates -- bash -c \
    'cd "$1/web" && npm run lint:api && npm run check:api && npm run lint && npm run knip && npm run knip:production && npm run test:coverage -- --sequence.shuffle --sequence.seed="$2" && npm run build' \
    _ "$root" "$seed"
}

e2e_static() {
  "${record[@]}" e2e-static -- bash -c \
    'trap "rm -rf \"\$2\"" EXIT; cd "$1/e2e" && npm run lint && npm run knip && npm run typecheck && npm run check:scenarios && npm run test:setup && node "$1/scripts/check-toolchain-pins.mjs" && node "$1/scripts/check-docs-budget.mjs" && node "$1/scripts/check-docs-shape.mjs" && node --test "$1/scripts/sample-plan/generate.test.mjs" && node --test "$1/scripts/sample-plan/load.test.mjs" && node --test "$1/sample-data/jira/generate.test.mjs" && node "$1/sample-data/jira/generate.mjs" --out "$2/a" --expected "$2/a.json" && node "$1/sample-data/jira/generate.mjs" --out "$2/b" --expected "$2/b.json" && diff -r "$2/a" "$2/b" && diff "$2/a.json" "$2/b.json" && diff -r "$2/a/mappings" "$1/sample-data/jira-stub/mappings" && diff -r "$2/a/__files" "$1/sample-data/jira-stub/__files" && diff "$2/a.json" "$1/sample-data/jira/expected.json" && node --test "$1/scripts/check-docs-shape.test.mjs" && node --test "$1/scripts/cds-classlist-compose.test.mjs" && node --test "$1/sample-data/flow/generate.test.mjs" && node "$1/sample-data/flow/generate.mjs" --out "$2/fa" --expected "$2/fa.json" && node "$1/sample-data/flow/generate.mjs" --out "$2/fb" --expected "$2/fb.json" && diff -r "$2/fa" "$2/fb" && diff "$2/fa.json" "$2/fb.json" && diff -r "$2/fa/mappings" "$1/sample-data/flow-stub/mappings" && diff -r "$2/fa/__files" "$1/sample-data/flow-stub/__files" && diff "$2/fa.json" "$1/sample-data/flow/expected.json"' \
    _ "$root" "$(mktemp -d)"
}

summary=()
run_gate() { # <label> <function>
  local label="$1" fn="$2" start code=0
  start=$(date +%s)
  # `set -e` does not apply inside "$fn" here (it is the left side of `||`): each gate function must return its own
  # failing status explicitly (`|| return`) wherever a later command could mask it.
  "$fn" || code=$?
  local secs=$(($(date +%s) - start))
  if [ "$code" -ne 0 ]; then
    summary+=("FAIL  $label  ${secs}s  exit $code")
    printf '%s\n' "${summary[@]}"
    exit "$code"
  fi
  summary+=("PASS  $label  ${secs}s")
}

case "$which_gates" in
  server) run_gate server-build server_build ;;
  web) run_gate web-gates web_gates ;;
  e2e) run_gate e2e-static e2e_static ;;
  all)
    run_gate server-build server_build
    run_gate web-gates web_gates
    run_gate e2e-static e2e_static
    ;;
esac

printf '\n%s\n\n' "gates summary"
printf '%s\n' "${summary[@]}"
echo
node "$root/scripts/timings/local-times.mjs" report
