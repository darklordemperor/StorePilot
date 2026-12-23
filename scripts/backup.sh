#!/bin/sh
# Backs up PostgreSQL and the uploaded images on a schedule, encrypts the files, proves
# that each backup restores, and copies the files to BACKUP_COPY_DIR. Every
# BACKUP_DRILL_DAYS it also restores the newest saved files, as after losing the computer.
# Runs in the `backup` service of docker-compose.yml and compose.staging.yml, and
# Prometheus reads the results.
#
# Other uses: backup.sh once | drill | encrypt FILE | decrypt FILE.gpg
set -eu
set -o pipefail
umask 077

dir=/backups
images=/uploads
copy_dir=/copy
result=/tmp/last-run-success
copy_result=/tmp/last-copy-success
drill_result=/tmp/last-drill-success
check_db="${PGDATABASE}_backup_check"
drill_db="${PGDATABASE}_restore_drill"
drill_time="$dir/.auto-$PGDATABASE.drill"
interval=$((${BACKUP_INTERVAL_HOURS:-24} * 3600))
drill_interval=$((${BACKUP_DRILL_DAYS:-7} * 86400))
retry=900
suffix=${BACKUP_PASSWORD:+.gpg}

# --- Encryption ---

run_gpg() {
  export GNUPGHOME=/tmp/gnupg
  mkdir -p "$GNUPGHOME"
  # The password never appears in the list of processes.
  printf '%s' "${BACKUP_PASSWORD:-}" >"$GNUPGHOME/password"
  gpg --batch --yes --quiet --no-tty --no-symkey-cache --pinentry-mode loopback \
    --passphrase-file "$GNUPGHOME/password" "$@"
}

# Encrypts what it reads, or passes it on when there is no password.
seal() {
  if [ -n "$suffix" ]; then
    run_gpg --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --compress-algo none
  else
    cat
  fi
}

# Prints a backup file. It fails at the end if the file was changed or the password is wrong.
unseal() {
  case "$1" in
    *.gpg) run_gpg --decrypt "$1" ;;
    *) cat "$1" ;;
  esac
}

# --- Backup ---

# Only files of the current kind count: a first password makes a new backup at once.
newest() { { ls -t "${1:-$dir}/auto-$PGDATABASE-"*".dump$suffix" 2>/dev/null || true; } | head -n 1; }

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

# restore FILE DATABASE: into a new, empty database.
restore() {
  dropdb --if-exists --force "$2" &&
    createdb --template=template0 "$2" &&
    unseal "$1" | pg_restore --exit-on-error --no-owner --dbname="$2"
}

back_up() {
  # The name says how to read the file.
  partial="$dir/.auto-$PGDATABASE.partial$suffix"
  partial_images="$dir/.auto-$PGDATABASE.partial-images$suffix"
  target="$dir/auto-$PGDATABASE-$(date -u +%Y%m%d-%H%M%S)"
  pg_dump --format=custom | seal >"$partial" &&
    restore "$partial" "$check_db" &&
    has_all_tables &&
    # After the database, so every image that it mentions is in the archive.
    tar -cf - -C "$images" . | seal >"$partial_images" &&
    unseal "$partial_images" | tar -tf - >/dev/null &&
    mv "$partial_images" "$target-images.tar$suffix" &&
    mv "$partial" "$target.dump$suffix" &&
    echo "Backup saved and restored in a test: $(basename "$target").dump$suffix"
}

clean_up_backup() {
  rm -f "$dir/.auto-$PGDATABASE.partial"*
  dropdb --if-exists --force "$check_db" || true
}

delete_old() {
  find "$1" -maxdepth 1 -type f \( -name "auto-$PGDATABASE-*.dump*" -o -name "auto-$PGDATABASE-*-images.tar*" \) \
    -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
}

# Copies every backup that the second folder does not have yet, so it catches up
# after a time when the folder was not available. With a password, only encrypted files go there.
copy_out() {
  copying="$copy_dir/.auto-$PGDATABASE.partial"
  for file in "$dir/auto-$PGDATABASE-"*".dump$suffix" "$dir/auto-$PGDATABASE-"*"-images.tar$suffix"; do
    [ -f "$file" ] || continue
    copy="$copy_dir/$(basename "$file")"
    if [ -f "$copy" ] && [ "$(stat -c %s "$file")" = "$(stat -c %s "$copy")" ]; then continue; fi
    cp "$file" "$copying" && cmp "$file" "$copying" && mv "$copying" "$copy" || return 1
    echo "Copied to the second folder: $(basename "$file")"
  done
  delete_old "$copy_dir"
}

# --- Restore drill ---

# Every image that the restored database shows must be in the restored folder, and every
# restored image must equal the one in use. Images never change, they only get new names.
check_images() {
  missing=0
  psql -d "$drill_db" -tAc "
    SELECT \"imageUrl\" FROM \"Product\" WHERE \"imageUrl\" LIKE '/%'
    UNION SELECT \"avatarUrl\" FROM \"User\" WHERE \"avatarUrl\" LIKE '/%'" >"$1.urls" || return 1
  while read -r url; do
    name=$(basename "$url")
    [ -z "$(find "$1" -type f -name "$name")" ] || continue
    # An image that is gone from the app too was lost before this backup.
    [ -n "$(find "$images" -type f -name "$name")" ] || continue
    echo "The backup misses the image $name" >&2
    missing=1
  done <"$1.urls"
  [ "$missing" = 0 ] || return 1
  (cd "$1" && find . -type f) >"$1.files"
  while read -r name; do
    if [ -f "$images/$name" ] && ! cmp -s "$1/$name" "$images/$name"; then
      echo "The image $name in the backup is damaged" >&2
      return 1
    fi
  done <"$1.files"
}

drill() {
  # The second folder is what is left when this computer is lost.
  if [ -n "${BACKUP_COPY_DIR:-}" ]; then from=$copy_dir; else from=$dir; fi
  file=$(newest "$from")
  if [ -z "$file" ]; then
    echo "There is no backup to restore in ${BACKUP_COPY_DIR:-the backups folder}" >&2
    return 1
  fi
  folder=/tmp/drill
  rm -rf "$folder" "$folder.urls" "$folder.files"
  mkdir "$folder"
  restore "$file" "$drill_db" &&
    unseal "${file%.dump"$suffix"}-images.tar$suffix" | tar -xf - -C "$folder" &&
    counts=$(psql -d "$drill_db" -tA -F ' ' -c "
      SELECT count(*), coalesce(sum((xpath('/row/n/text()', query_to_xml(
        format('SELECT count(*) AS n FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint), 0)
      FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'") &&
    [ "${counts#* }" -gt 0 ] &&
    check_images "$folder" &&
    date +%s >"$drill_time" &&
    echo "Restore drill passed: $(basename "$file") from ${BACKUP_COPY_DIR:-the backups folder} has ${counts% *} tables, ${counts#* } rows and $(wc -l <"$folder.files") images"
}

run_drill() {
  passed=0
  if drill; then passed=1; fi
  echo "$passed" >"$drill_result"
  rm -rf /tmp/drill /tmp/drill.urls /tmp/drill.files
  dropdb --if-exists --force "$drill_db" || true
  [ "$passed" = 1 ]
}

last_drill() { cat "$drill_time" 2>/dev/null || echo 0; }

# --- Metrics ---

metrics() {
  file=$(newest)
  echo "storepilot_backup_last_success_timestamp_seconds $(last_success)"
  echo "storepilot_backup_interval_seconds $interval"
  echo "storepilot_backup_encrypted $([ -n "$suffix" ] && echo 1 || echo 0)"
  echo "storepilot_backup_copy_configured $([ -n "${BACKUP_COPY_DIR:-}" ] && echo 1 || echo 0)"
  echo "storepilot_backup_drill_interval_seconds $drill_interval"
  if [ -f "$drill_time" ]; then echo "storepilot_backup_drill_last_success_timestamp_seconds $(last_drill)"; fi
  if [ -f "$drill_result" ]; then echo "storepilot_backup_drill_success $(cat "$drill_result")"; fi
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

# --- Commands ---

case "${1:-}" in
  serve)
    # Skip the request headers, which end with an empty line.
    while read -r -t 5 line && [ -n "${line%?}" ]; do :; done
    printf 'HTTP/1.0 200 OK\r\nContent-Type: text/plain; version=0.0.4\r\n\r\n'
    metrics
    exit 0
    ;;
  once)
    passed=0
    if back_up; then passed=1; fi
    clean_up_backup
    [ "$passed" = 1 ]
    exit
    ;;
  drill)
    run_drill
    exit
    ;;
  encrypt)
    if [ -z "$suffix" ]; then
      echo "BACKUP_PASSWORD is not set, so the file is not encrypted: $(basename "$2")" >&2
      exit 0
    fi
    seal <"$2" >"$2.partial"
    mv "$2.partial" "$2.gpg"
    rm "$2"
    exit 0
    ;;
  decrypt)
    if ! unseal "$2" >"${2%.gpg}.partial"; then
      rm -f "${2%.gpg}.partial"
      echo "Could not decrypt $(basename "$2"). Is BACKUP_PASSWORD the one it was made with?" >&2
      exit 1
    fi
    mv "${2%.gpg}.partial" "${2%.gpg}"
    exit 0
    ;;
esac

nc -lk -p 9102 -e /bin/sh "$0" serve &

if [ -z "$suffix" ]; then
  echo "WARNING: BACKUP_PASSWORD is not set, so anyone who gets the backup files can read them" >&2
fi
if [ -z "${BACKUP_COPY_DIR:-}" ]; then
  echo "WARNING: BACKUP_COPY_DIR is not set, so the backups are lost together with this computer" >&2
fi

next_try=0
last_tables=
next_copy=0
next_drill=0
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
    clean_up_backup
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
  if [ "$drill_interval" -gt 0 ] && [ -n "$(newest)" ] && [ "$now" -ge "$next_drill" ] &&
    [ $((now - $(last_drill))) -ge "$drill_interval" ]; then
    if ! run_drill; then
      next_drill=$((now + retry))
      echo "The restore drill failed. The next try is in $((retry / 60)) minutes" >&2
    fi
  fi
  sleep 30
done
