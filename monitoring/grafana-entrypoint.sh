#!/bin/sh
# Grafana reads GF_SECURITY_ADMIN_PASSWORD only when it creates its database, so
# this also applies the password to a database that already exists.
set -eu

case "${GF_SECURITY_ADMIN_PASSWORD:-}" in
  "" | admin | storepilot)
    echo "Set GRAFANA_ADMIN_PASSWORD in .env to a password of your own" >&2
    exit 1
    ;;
esac

if [ -f /var/lib/grafana/grafana.db ]; then
  printf '%s' "$GF_SECURITY_ADMIN_PASSWORD" |
    grafana cli --homepath /usr/share/grafana admin reset-admin-password --password-from-stdin
fi
exec /run.sh "$@"
