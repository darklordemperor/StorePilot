#!/bin/sh
# Run only against an empty pilot database and an empty upload volume.
set -eu
set -o pipefail
umask 077
test "$PGDATABASE" = pilot
test "$(psql -XAtc "select count(*) from pg_tables where schemaname='public'")" = 0
test -z "$(ls -A /recovered)"
set -- /pair/auto-pilot-*.dump.gpg
test "$#" = 1 && test -s "$1"
db=$1
images=${db%.dump.gpg}-images.tar.gpg
test -s "$images"
export GNUPGHOME=$(mktemp -d)
trap 'rm -rf "$GNUPGHOME"' EXIT
printf '%s' "$BACKUP_PASSWORD" > "$GNUPGHOME/pass"
decode() { gpg --quiet --batch --no-tty --pinentry-mode loopback --passphrase-file "$GNUPGHOME/pass" --decrypt "$1"; }
decode "$db" >/dev/null
decode "$images" | tar -tf - >/dev/null
decode "$images" | tar -xf - -C /recovered
chown -R 1000:1000 /recovered
decode "$db" | pg_restore --no-owner --no-acl --single-transaction --exit-on-error -d "$PGDATABASE"
