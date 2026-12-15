#!/bin/sh
# Run inside the pinned PostgreSQL 19 Alpine image as its postgres user.
# Standard Astrolabe cluster only. Stdin is a custom pg_dump --create archive.
set -eu
umask 077

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

volume=/var/lib/postgresql
source="$volume/18/docker"
target="$volume/19/docker"
parent="$volume/19"
: "${POSTGRES_USER:?}" "${POSTGRES_PASSWORD:?}" "${POSTGRES_DB:?}"
[ "$(id -u)" = 70 ] || fail "Run as the Alpine image's postgres user (UID 70)."
[ "${PGDATA:-}" = "$target" ] || fail "Use the pinned PostgreSQL 19 image and its default PGDATA."
[ "$(cat "$source/PG_VERSION")" = 18 ] && [ -f "$source/global/pg_control" ] ||
    fail "The mounted volume must contain an initialized PostgreSQL 18 cluster."
[ ! -e "$source/postmaster.pid" ] || fail "Stop PostgreSQL 18 cleanly before restoring."

# The normal PG19 entrypoint can leave this directory empty when it refuses to start
# on the PG18 volume. Only an empty directory may be replaced during promotion.
mkdir -p "$parent"
lock="$parent/.astrolabe-restore-lock"
mkdir "$lock" || fail "A restore is running or needs inspection before retrying ($lock)."
work=
socket=
cleanup() {
    if [ -n "$work" ] && pg_ctl -D "$work/data" status >/dev/null 2>&1 &&
        ! pg_ctl -D "$work/data" -m fast -w stop >&2; then
        printf 'Staged server may still be running. Inspect %s before retrying.\n' "$work" >&2
        return 1
    fi
    [ -z "$socket" ] || rm -rf "$socket"
    [ -z "$work" ] || rm -rf "$work"
    rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
[ ! -e "$target" ] || rmdir "$target" ||
    fail "The PostgreSQL 19 data directory already exists and is not empty."

work=$(mktemp -d "$parent/.restore.XXXXXXXX")
socket=$(mktemp -d /tmp/astrolabe-pg19.XXXXXXXX)
printf '%s\n' "$POSTGRES_PASSWORD" > "$socket/password"
initdb --pgdata="$work/data" --username="$POSTGRES_USER" --pwfile="$socket/password" \
    --auth-local=trust --auth-host=scram-sha-256 >&2
rm "$socket/password"
# Match the official image's network authentication when the normal service starts.
printf '\nhost all all all scram-sha-256\n' >> "$work/data/pg_hba.conf"
export PGHOST="$socket" PGPORT=5432 PGUSER="$POSTGRES_USER"
pg_ctl -D "$work/data" -l "$socket/postgres.log" -o "-c listen_addresses='' -k $socket" -w start >&2 ||
    { cat "$socket/postgres.log" >&2; fail "Could not start the staged PostgreSQL 19 server."; }

pg_restore --exit-on-error --create --dbname=postgres
validated=$(psql -X -At --set ON_ERROR_STOP=1 --dbname="$POSTGRES_DB" \
    --command='SELECT count(*) > 0 AND bool_and(success) FROM public.flyway_schema_history')
[ "$validated" = t ] || fail "Restored database has no successful Flyway history."
vacuumdb --analyze-in-stages --dbname="$POSTGRES_DB" >&2
pg_ctl -D "$work/data" -m fast -w stop >&2

# Close and sync the staging cluster before the same-filesystem rename.
# Remove a freshly-created empty target if a failed normal startup left one behind.
[ ! -e "$target" ] || rmdir "$target" ||
    fail "The PostgreSQL 19 target changed during restore."
mv -T "$work/data" "$target"
printf 'PostgreSQL 19 restore promoted to %s.\n' "$target"
