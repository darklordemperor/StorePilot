#!/bin/sh
# Backs up PostgreSQL and the uploaded images on a schedule, proves that each backup
# restores, and copies the files to BACKUP_COPY_DIR. Runs in the `backup` service of
# docker-compose.yml and compose.staging.yml, and Prometheus reads the results.
set -eu
umask 077

dir=/backups
images=/uploads
copy_dir=/copy
result=/tmp/last-run-success
copy_result=/tmp/last-copy-success
check_db="${PGDATABASE}_backup_check"
interval=$((${BACKUP_INTERVAL_HOURS:-24} * 3600))
retry=900

newest() { ls -t "$dir/auto-$PGDATABASE-"*.dump 2>/dev/null | head -n 1; }

last_success() {
  file=$(newest)
  if [ -n "$file" ]; then stat -c %Y "$file"; else echo 0; fi
}

count_tables() {
  psql -d "$1" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
}

has_all_tables() {
  [ "$(count_tables "$PGDATABASE")" = "$(count_tables "$check_db")" ] && return
  echo "The restored backup does not have the same tables as the database" >&2
  return 1
}

back_up() {
  partial="$dir/.auto-$PGDATABASE.partial"
  target="$dir/auto-$PGDATABASE-$(date -u +%Y%m%d-%H%M%S)"
  pg_dump --format=custom --file="$partial" &&
    dropdb --if-exists --force "$check_db" &&
    createdb --template=template0 "$check_db" &&
    pg_restore --exit-on-error --no-owner --dbname="$check_db" "$partial" &&
    has_all_tables &&
    # After the database, so every image that it mentions is in the archive.
    tar -cf "$partial-images" -C "$images" . &&
    tar -tf "$partial-images" >/dev/null &&
    mv "$partial-images" "$target-images.tar" &&
    mv "$partial" "$target.dump" &&
    echo "Backup saved and restored in a test: $(basename "$target").dump"
}

delete_old() {
  find "$1" -maxdepth 1 -type f \( -name "auto-$PGDATABASE-*.dump" -o -name "auto-$PGDATABASE-*-images.tar" \) \
    -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
}

# Copies every backup that the second folder does not have yet, so it catches up
# after a time when the folder was not available.
copy_out() {
  partial="$copy_dir/.auto-$PGDATABASE.partial"
  for file in "$dir/auto-$PGDATABASE-"*.dump "$dir/auto-$PGDATABASE-"*-images.tar; do
    [ -f "$file" ] || continue
    target="$copy_dir/$(basename "$file")"
    if [ -f "$target" ] && [ "$(stat -c %s "$file")" = "$(stat -c %s "$target")" ]; then continue; fi
    cp "$file" "$partial" && cmp "$file" "$partial" && mv "$partial" "$target" || return 1
    echo "Copied to the second folder: $(basename "$file")"
  done
  delete_old "$copy_dir"
}

metrics() {
  file=$(newest)
  echo "storepilot_backup_last_success_timestamp_seconds $(last_success)"
  echo "storepilot_backup_interval_seconds $interval"
  if [ -n "$file" ]; then echo "storepilot_backup_size_bytes $(stat -c %s "$file")"; fi
  if [ -f "$result" ]; then echo "storepilot_backup_last_run_success $(cat "$result")"; fi
  if [ -f "$copy_result" ]; then echo "storepilot_backup_copy_success $(cat "$copy_result")"; fi
  # "docker" holds the database, and "backups" is the disk of the backups folder.
  disks="docker:/ backups:$dir"
  if [ -n "${BACKUP_COPY_DIR:-}" ]; then disks="$disks copy:$copy_dir"; fi
  for disk in $disks; do
    df -Pk "${disk#*:}" | awk -v disk="${disk%%:*}" 'NR == 2 {
      printf "storepilot_disk_size_bytes{disk=\"%s\"} %.0f\n", disk, $2 * 1024
      printf "storepilot_disk_free_bytes{disk=\"%s\"} %.0f\n", disk, $4 * 1024
    }'
  done
}

if [ "${1:-}" = "serve" ]; then
  # Skip the request headers, which end with an empty line.
  while read -r -t 5 line && [ -n "${line%?}" ]; do :; done
  printf 'HTTP/1.0 200 OK\r\nContent-Type: text/plain; version=0.0.4\r\n\r\n'
  metrics
  exit 0
fi

nc -lk -p 9102 -e /bin/sh "$0" serve &

next_try=0
last_tables=
next_copy=0
while :; do
  now=$(date +%s)
  if [ "$now" -ge "$next_try" ] && [ $((now - $(last_success))) -ge "$interval" ]; then
    tables=$(count_tables "$PGDATABASE" || echo 0)
    if [ "$tables" = 0 ] && [ -z "$(newest)" ]; then
      echo "Waiting for a database with tables to back up"
    elif [ "$tables" != "$last_tables" ]; then
      : # New tables are being added, or this is the first look. Look again in 30 seconds.
    elif back_up; then
      echo 1 >"$result"
      delete_old "$dir"
      next_copy=0
    else
      echo 0 >"$result"
      next_try=$((now + retry))
      echo "Backup failed. The next try is in $((retry / 60)) minutes" >&2
    fi
    last_tables=$tables
    rm -f "$dir/.auto-$PGDATABASE.partial" "$dir/.auto-$PGDATABASE.partial-images"
    dropdb --if-exists --force "$check_db" || true
  fi
  if [ -n "${BACKUP_COPY_DIR:-}" ] && [ "$now" -ge "$next_copy" ]; then
    if copy_out; then
      echo 1 >"$copy_result"
    else
      echo 0 >"$copy_result"
      echo "Copying the backups to $BACKUP_COPY_DIR failed. The next try is in $((retry / 60)) minutes" >&2
    fi
    next_copy=$((now + retry))
  fi
  sleep 30
done
