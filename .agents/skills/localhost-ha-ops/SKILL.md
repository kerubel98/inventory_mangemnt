---
name: localhost-ha-ops
description: >-
  Use this skill when configuring Docker Compose, Nginx/Traefik load balancing,
  PgBouncer, PostgreSQL replication, Redis AOF, MinIO object storage, healthchecks,
  or running localhost failover and chaos verification tests.
---

# Localhost High-Availability (HA) Operations

Follow [ARCHITECTURE_AND_HA.md](../../../docs/ARCHITECTURE_AND_HA.md) to eliminate single points of failure in localhost/on-premise deployments.

## Steps

1. **Multi-Replica Stateless API**:
   - Run at least 2 API replicas (`api-1`, `api-2`) behind Nginx/Traefik with `proxy_next_upstream error timeout http_502 http_503 http_504`.
   - Expose `GET /health/live` (process loop) and `GET /health/ready` (PgBouncer + Redis + MinIO checks).
   - Implement `SIGTERM` graceful shutdown draining in-flight transactions (`<= 15s`).
2. **Durable Local Data Plane**:
   - Route API connections via `PgBouncer` (`transaction` pooling) to PostgreSQL Primary (`fsync=on`, `synchronous_commit=on`, `full_page_writes=on`, `wal_level=replica`).
   - Route heavy `ReportService` and `InsightService` reads to the streaming PostgreSQL Read Replica.
   - Enable Redis `appendonly yes` (`appendfsync everysec`) and back critical events with the PostgreSQL `domain_outbox` table.
   - Store all receipt images in persistent MinIO S3 volumes with encryption at rest.
3. **Resilience & Circuit Breakers**:
   - Wrap `TelebirrVerifier`, `CbeVerifier`, and `EInvoiceGateway` in timeouts (`<= 5s`) and circuit breakers so external outages degrade safely to `flagged` or `Outage Mode` (`manualPending`).
4. **Verify Localhost HA Failover**:
   - Verify `docker compose ps` shows all services `(healthy)`.
   - Run a simulated failover test: stop `api-1` while issuing concurrent `POST /sales` and `POST /qr/resolve` requests; verify zero HTTP 5xx responses and zero duplicate ledger/stock mutations.
