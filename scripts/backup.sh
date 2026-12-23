#!/bin/sh
# Backs up PostgreSQL on a schedule and proves that each backup restores. Runs in
# the `backup` service of docker-compose.yml, and Prometheus reads the results.
set -eu
umask 077

dir=/backups
result=/tmp/last-run-success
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

back_up() {
  partial="$dir/.auto-$PGDATABASE.partial"
  target="$dir/auto-$PGDATABASE-$(date -u +%Y%m%d-%H%M%S).dump"
  pg_dump --format=custom --file="$partial" &&
    dropdb --if-exists --force "$check_db" &&
    createdb --template=template0 "$check_db" &&
    pg_restore --exit-on-error --no-owner --dbname="$check_db" "$partial" &&
    [ "$(count_tables "$PGDATABASE")" = "$(count_tables "$check_db")" ] &&
    mv "$partial" "$target" &&
    echo "Backup saved and restored in a test: $(basename "$target")"
}

metrics() {
  file=$(newest)
  echo "storepilot_backup_last_success_timestamp_seconds $(last_success)"
  echo "storepilot_backup_interval_seconds $interval"
  if [ -n "$file" ]; then echo "storepilot_backup_size_bytes $(stat -c %s "$file")"; fi
  if [ -f "$result" ]; then echo "storepilot_backup_last_run_success $(cat "$result")"; fi
  # "docker" holds the database, and "backups" is the disk of the backups folder.
  for disk in "docker /" "backups $dir"; do
    df -Pk "${disk#* }" | awk -v disk="${disk%% *}" 'NR == 2 {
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
while :; do
  now=$(date +%s)
  if [ "$now" -ge "$next_try" ] && [ $((now - $(last_success))) -ge "$interval" ]; then
    if [ "$(count_tables "$PGDATABASE" || echo 0)" = 0 ] && [ -z "$(newest)" ]; then
      echo "Waiting for a database with tables to back up"
    elif back_up; then
      echo 1 >"$result"
      find "$dir" -maxdepth 1 -name "auto-$PGDATABASE-*.dump" -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
    else
      echo 0 >"$result"
      next_try=$((now + retry))
      echo "Backup failed. The next try is in $((retry / 60)) minutes" >&2
    fi
    rm -f "$dir/.auto-$PGDATABASE.partial"
    dropdb --if-exists --force "$check_db" || true
  fi
  sleep 30
done
