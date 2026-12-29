# ARCH-02 — Connection budget and pool validation

Base e7388a0. Everything below used disposable databases. No production setting or database was changed on a live host.

## Before and after

| Concern | Before | After |
| --- | --- | --- |
| Demand | Per-process max (API 15, Compose worker 10) | API, worker and scheduled counts multiplied by their own limits, checked before startup |
| Reserve | Deployment had to calculate headroom by hand | Default 10 reserved slots, plus a startup check against real server capacity and its reserved slots |
| Invalid settings | Conversion could silently fall back or clamp | Invalid numbers, unknown roles, zero replicas for the active role and over-budget plans fail startup |
| Time bounds | 5 s acquisition, 30 s idle by default | Same defaults plus a configurable 30 s statement and idle-in-transaction timeout |
| Visibility | Total, idle and waiting gauges | Added checked-out, planned, reserved and capacity gauges, plus acquisition latency histogram including connection setup and failures |
| Shutdown | Prisma disconnect on Nest destruction | Same drain path, tested that the pool rejects acquisitions after shutdown |

[Configuration and calculations](../concepts/connections.md). Set consistent replica counts for all processes including deployment overlap. A declared budget cannot prevent an unconfigured replica or unrelated client from connecting. Count direct scripts in reserved capacity. Configuring 3 API pools of 4, 2 worker pools of 4 and 1 scheduled pool of 2 produced **22 distinct server sessions** verified via pg_stat_activity. This used six service instances in one process. The reserve was 10. The unit suite also checked an exact fit at 82 + 18 and rejected an extra replica.

## Direct soak

Run the built server code with DATABASE_URL and STOREPILOT_TEST_DATABASE_URL pointing to the same migrated 127.0.0.1 database ending in _test. Run node scripts/arch-pool.cjs --budget and node scripts/arch-pool.cjs --soak separately. The script overrides process settings for the test. It uses 500 ms acquisition, 2 s idle, a 3 s statement deadline and four clients.

A full pool rejected the fifth request in 509 ms. Subsequent queries succeeded. With four paced readers on the scale database, 27,399 reads completed in 1,800.20 seconds. Acquisition P95 was 0.160 ms and end-to-end SQL P95 was 2.155 ms. Peak connections were 4. No checked-out leases remained at the end. After a 3.5 second cooldown there were zero connections and zero waiters. Host CPU averaged 11.8%, peaked at 31.3% and free RAM stayed at or above 24.67 GiB in 1,786 samples. This is a connection lifecycle test, not a mixed HTTP capacity test.

## PgBouncer trial and deployment decision

Run node scripts/arch-pgbouncer.mjs from the repository root after building Nest. Docker hosts a temporary PostgreSQL 18 instance and PgBouncer 1.26.2 on separate loopback ports. Both runs use the same freshly migrated empty sales table, eight request loops, four clients and a 12 second interval. The probe runs direct first. The server sets UTC and both timeouts for the role. The transaction pool ignores the corresponding client startup options. Prisma checked timezone, statement timeout and matching server process IDs inside a transaction. Prisma migrations ran through the direct endpoint only. The trial containers and network were removed.

| Path | Reads | Reads/s | Acquisition P95 ms | Query P95 ms | Saturation rejection ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct | 56,735 | 4,727.6 | 1.227 | 2.500 | 514 |
| Transaction pool | 52,158 | 4,346.0 | 1.304 | 2.556 | 504 |

Both paths returned to zero after cooldown. Host CPU averaged 30.6%, peaked at 45.8% and free RAM stayed at or above 24.41 GiB. The extra hop reduced throughput by about 8.1% in this small comparison. Keep direct PostgreSQL as the default. This single run does not establish performance at larger replica counts. No PgBouncer dependency was added to the application or its deployment.

## Verification

Budget unit tests passed 8/8 and the PostgreSQL isolation suite passed 18/18. Repository verification passed with 442 backend and 38 frontend tests, typecheck, lint, builds and Compose rendering. The existing request logger warning remains. Windows host CPU averaged 23.5%, peaked at 95.1% and free RAM remained at or above 21.58 GiB over 248 samples.
