#!/bin/sh
set -eu
umask 077
cd_archive=/archive
case "$1" in
  archive)
    dest="$cd_archive/$3"
    if test -f "$dest"; then cmp "$2" "$dest"; exit; fi
    cp "$2" "$dest.partial"
    sync "$dest.partial"
    mv "$dest.partial" "$dest"
    sync "$cd_archive"
    ;;
  base)
    cd "$cd_archive"
    name=base-$(date -u +%Y%m%dT%H%M%SZ)
    mkdir "$name.partial"
    pg_basebackup -U "$POSTGRES_USER" -h /var/run/postgresql -D "$name.partial" -X stream --checkpoint=fast
    pg_verifybackup "$name.partial" >&2
    mv "$name.partial" "$name"
    echo "$name"
    ;;
  restore)
    cd "$cd_archive"
    echo "$2" | grep -Eq '^base-[0-9]{8}T[0-9]{6}Z$'
    echo "$3" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
    test "$(printf '%s' "$3" | wc -l)" = 0
    test -z "$(ls -A "$PGDATA")"
    pg_verifybackup "$2"
    cp -a "$2/." "$PGDATA/"
    chmod 700 "$PGDATA"
    cat >> "$PGDATA/postgresql.auto.conf" <<EOF
restore_command = 'cp /archive/%f %p'
recovery_target_time = '$(echo "$3" | sed 's/T/ /;s/Z/+00/')'
recovery_target_action = 'promote'
EOF
    touch "$PGDATA/recovery.signal"
    ;;
  *) exit 2 ;;
esac
