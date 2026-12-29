#!/bin/sh
# Alertmanager cannot read environment variables, so its config is written at startup.
set -eu

config=/tmp/alertmanager.yml
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }

{
  echo "route:"
  echo "  receiver: storepilot"
  echo "  group_by: [alertname]"
  echo "  group_wait: ${ALERT_GROUP_WAIT:-30s}"
  echo "  group_interval: ${ALERT_GROUP_INTERVAL:-5m}"
  echo "  repeat_interval: 4h"
  echo "inhibit_rules:"
  echo '  - source_matchers: [alertname=StorePilotFastBurn]'
  echo '    target_matchers: [alertname=StorePilotSlowBurn]'
  echo '    equal: [service]'
  echo "receivers:"
  echo "  - name: storepilot"

  if [ -n "${SMTP_HOST:-}" ] && [ -n "${ALERT_EMAIL_TO:-}" ]; then
    port=587
    [ "${SMTP_SECURE:-}" = "true" ] && port=465
    echo "    email_configs:"
    echo "      - to: $(quote "$ALERT_EMAIL_TO")"
    echo "        from: $(quote "${SMTP_FROM:-${SMTP_USER:-storepilot@$SMTP_HOST}}")"
    echo "        smarthost: $(quote "$SMTP_HOST:${SMTP_PORT:-$port}")"
    echo "        send_resolved: true"
    if [ -n "${SMTP_USER:-}" ]; then
      echo "        auth_username: $(quote "$SMTP_USER")"
      echo "        auth_password: $(quote "${SMTP_PASSWORD:-}")"
    else
      # Without a login there is no secret to protect, and local mail servers have no TLS.
      echo "        require_tls: false"
    fi
  fi

  case "${ALERT_WEBHOOK_URL:-}" in
    "") ;;
    https://hooks.slack.com/*)
      echo "    slack_configs:"
      echo "      - api_url: $(quote "$ALERT_WEBHOOK_URL")"
      echo "        send_resolved: true"
      ;;
    https://discord.com/api/webhooks/*)
      echo "    discord_configs:"
      echo "      - webhook_url: $(quote "$ALERT_WEBHOOK_URL")"
      echo "        send_resolved: true"
      ;;
    *)
      echo "    webhook_configs:"
      echo "      - url: $(quote "$ALERT_WEBHOOK_URL")"
      echo "        send_resolved: true"
      ;;
  esac
} > "$config"

if ! grep -q "_configs:" "$config"; then
  echo "No alert destination is set. Alerts only appear in the Alertmanager page." >&2
fi

exec /bin/alertmanager --config.file="$config" --storage.path=/alertmanager
