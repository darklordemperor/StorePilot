# What does a slow API warning measure?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

Timing starts before downstream handling and ends when the response finishes. Metrics and live event streams are excluded.

```mermaid
flowchart TD
    A["Completed requests"] --> B["Latency histogram"] --> C["Prometheus rule"]
```

## Follow the implementation

[metrics.middleware.ts · L9–26](../../nestbackend/src/metrics/metrics.middleware.ts#L9-L26)

```ts
  use(req: Request, res: Response, next: NextFunction): void {
    if (req.path.includes('/metrics') || req.path.includes('/events/stream')) {
      next();
      return;
    }

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const elapsedSec =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      const routePath = (req.route as { path?: string } | undefined)?.path
        ? `${req.baseUrl}${(req.route as { path: string }).path}`
        : req.originalUrl || req.url;
      this.metricsService.recordHttpRequest(
        req.method,
        routePath,
        res.statusCode,
        elapsedSec,
```

The high-latency rule examines the slow end of the distribution and must persist for three minutes. A stream outage can therefore escape this signal.

[prometheus-alerts.yml · L29–35](../../monitoring/prometheus-alerts.yml#L29-L35)

```yaml
      - alert: StorePilotHighP95Latency
        expr: |
          histogram_quantile(
            0.95,
            sum by (le) (rate(storepilot_http_request_duration_seconds_bucket[5m]))
          ) > 1.0
        for: 3m
```

## Check the outcome

Read the threshold and traffic conditions together. Check backend health and queue age separately. A firing rule does not prove notification delivery.

Related · [How recent is a recoverable copy?](backups.md)

---

Previous · [Which reference should support collect?](errors.md) · Next · [Which services are optional?](containers.md)
