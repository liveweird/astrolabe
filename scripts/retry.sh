#!/bin/sh
# Bounded retry for a step that fails only when a remote repository blips (the Gradle Plugin Portal answered "could not resolve
# plugin artifact" for a few minutes on 2026-12-05 and, earlier, in the 2.2.0 gradle-vulnerability-scan job; Maven Central answered 429
# on 2026-12-13; ci.md "Transient download failures"). Use it for the resolution steps (`./gradlew help resolveDependencies`,
# `:verifySettingsPluginAudit`), never around a
# build or a test run: a deterministic failure there would run every attempt.
#
#   sh scripts/retry.sh <attempts> <seconds> <command> [args...]   waits <seconds>, then 2x, 3x ... between attempts; exit = the last attempt's
set -u
attempts=${1:?usage: retry.sh <attempts> <seconds> <command> [args...]}
delay=${2:?usage: retry.sh <attempts> <seconds> <command> [args...]}
shift 2
case $attempts in ''|*[!0-9]*) echo "retry.sh: <attempts> must be a whole number, got '$attempts'" >&2; exit 2 ;; esac
case $delay in ''|*[!0-9]*) echo "retry.sh: <seconds> must be a whole number, got '$delay'" >&2; exit 2 ;; esac
[ "$#" -ge 1 ] || { echo "retry.sh: no command given" >&2; exit 2; }
n=1
while :; do
  "$@" && exit 0
  status=$?
  if [ "$n" -ge "$attempts" ]; then
    echo "retry.sh: attempt $n of $attempts failed (exit $status), giving up" >&2
    exit "$status"
  fi
  wait=$((delay * n))
  echo "retry.sh: attempt $n of $attempts failed (exit $status), retrying in ${wait}s" >&2
  sleep "$wait"
  n=$((n + 1))
done
