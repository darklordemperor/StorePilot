# How recent is a recoverable copy?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

The scheduler defaults to a 24-hour interval and a seven-day drill interval. Failures can retry after 900 seconds.

```mermaid
flowchart TD
    A["Backup schedule"] --> B["Copy and drill"] --> C["Overdue alert"]
```

## Follow the implementation

[backup.sh · L22–24](../../scripts/backup.sh#L22-L24)

```sh
interval=$((${BACKUP_INTERVAL_HOURS:-24} * 3600))
drill_interval=$((${BACKUP_DRILL_DAYS:-7} * 86400))
retry=900
```

Monitoring compares success age with the configured interval. A successful local run alone cannot prove the second copy is usable.

[prometheus-alerts.yml · L94–99](../../monitoring/prometheus-alerts.yml#L94-L99)

```yaml
      - alert: StorePilotBackupOverdue
        expr: time() - storepilot_backup_last_success_timestamp_seconds > 1.5 * storepilot_backup_interval_seconds
        for: 30m
        labels:
          severity: critical
        annotations:
```

## Check the outcome

Inspect the last successful drill and copy indicators before estimating recoverability. Follow the README backup procedure only against isolated targets. No recovery duration follows from the schedule.

Related · [What does a green build establish?](quality.md)

---

Previous · [Which services are optional?](containers.md) · Next · [How do we check competing registers?](race-tests.md)
