# Which services are optional?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

A local operator can reach the API directly. The proxy profile adds nginx as a separate entry point.

```mermaid
flowchart TD
    A["Compose base"] --> B["Proxy profile"] --> C["Logging profile"]
```

## Follow the implementation

[docker-compose.yml · L201–209](../../docker-compose.yml#L201-L209)

```yaml
  nginx:
    image: nginx:1.27-alpine
    container_name: storepilot-nginx
    profiles:
      - proxy
    restart: unless-stopped
    ports:
      - "${NGINX_PORT:-8080}:80"
    volumes:
```

The logging profile includes Prometheus and other monitoring services. The scale profile separately enables PgBouncer and a worker.

[docker-compose.yml · L270–282](../../docker-compose.yml#L270-L282)

```yaml
  prometheus:
    image: prom/prometheus:v3.2.0
    container_name: storepilot-prometheus
    profiles:
      - logging
    restart: unless-stopped
    command:
      - --config.file=/etc/prometheus/prometheus.yml
      - --storage.tsdb.retention.time=7d
    ports:
      - "127.0.0.1:${PROMETHEUS_PORT:-9090}:9090"
    volumes:
      - ./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro
```

## Check the outcome

Run docker compose config --profiles from the root with local settings. Expect proxy, logging and scale. This lists configuration without proving container health.

Related · [How do we check competing registers?](race-tests.md)

---

Previous · [What does a slow API warning measure?](alerts.md) · Next · [How recent is a recoverable copy?](backups.md)
