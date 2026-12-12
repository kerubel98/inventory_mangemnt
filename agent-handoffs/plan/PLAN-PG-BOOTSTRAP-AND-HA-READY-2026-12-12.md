# Development Plan: PostgreSQL Seed Bootstrapping & Live Multi-Replica HA Parity

**Plan ID:** `PLAN-PG-BOOTSTRAP-AND-HA-READY-2026-12-12`
**Date:** `2026-12-12`
**Status:** `COMPLETED`
**Target Slice & Modules:** **Slice 6 HA Operations & Persistence** (`code/backend/src/infra/postgres_repo.ts`, `code/backend/src/server.ts`, `code/infra/postgres/seed.sql`, `code/docker-compose.yml`, `code/backend/test/eimps_infra.test.ts`)
**Governing Invariants & AC IDs:** `INV-2`, `INV-5`, `INV-6`, `INV-7` · `AC-HA-01..03`, `AC-INV-01`, `AC-CSH-01`

---

## 1. Objective & Requirements
Prepare EIMPS for zero-touch multi-replica PostgreSQL startup (`api-1`, `api-2`, `postgres-primary` in `code/docker-compose.yml`) and verify live cross-process worker failover on localhost:
1. Eliminate the operational prerequisite from [AUDIT-VERIFICATION-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-VERIFICATION-2026-12-12.md) §7 by adding deterministic parent-table seed bootstrapping (`merchants`, `shops`, `categories`, `locations`, `items`, `stock_levels`, `stock_batches`, `cashier_memberships`, `payment_integration_configs`) both as idempotent SQL (`code/infra/postgres/seed.sql`) and programmatic startup sync (`PostgresRepository.bootstrapSeedData()`).
2. Add shared `EIMPS_AUTH_SECRET` configuration to `api-1` and `api-2` in `code/docker-compose.yml` so Bearer tokens minted by one replica verify cleanly on all other replicas.
3. Verify live localhost HA failover across two real Node API processes (`api-1`, `api-2`) and a live Python `ocr-worker` sharing state via `SharedPgPool`, killing `api-1` mid-session and confirming `api-2` honors `api-1`'s Bearer token and serves committed sales.

## 2. Pre-Development Audit Check (`master-audit.md`)
- Checked [master-audit.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/master-audit.md): `0` open audit findings (`AUD-CODE-001..009` all **`RESOLVED (CLOSED)`** under `SO-TODO-001` & `SO-TODO-002`).

## 3. 7-Invariant Enforcement Plan
- **INV-2 & INV-5:** Share identical `EIMPS_AUTH_SECRET` across `api-1` and `api-2` in `docker-compose.yml`; keep `maskPhone()` and `AES-256-GCM` integration protections intact.
- **INV-6:** Seed parent tables with RFC-4122 deterministic UUIDs matching `toPgUuid(...)` inside a PostgreSQL `BEGIN ... COMMIT` transaction with `ON CONFLICT DO NOTHING`.
- **INV-7:** Boot backend entrypoint with idempotent DB bootstrap + graceful health readiness; test live process kill & failover from `api-1` to `api-2`.

## 4. Implementation Breakdown
- `code/backend/src/infra/postgres_repo.ts`: Add `PostgresRepository.bootstrapSeedData(seed)`.
- `code/backend/src/server.ts`: Invoke `ctx.pgRepo.bootstrapSeedData(...)` on startup when `DATABASE_URL` / `pgRepo` is active.
- `code/infra/postgres/seed.sql` & `code/docker-compose.yml`: Author deterministic `02-seed.sql`, mount into `postgres-primary`, and set `EIMPS_AUTH_SECRET` on `api-1`/`api-2`.
- `code/backend/test/eimps_infra.test.ts`: Add `bootstrapSeedData` + `seed.sql` consistency tests and live cross-process `api-1` -> `api-2` failover test.

## 5. Verification Commands
- `cd code; docker compose config -q`
- `cd code/ocr-worker; python -m unittest discover -s tests -v`
- `cd code/backend; npm test`
- `cd code/web-admin; npm run build`
- `cd code/mobile/eimps_mobile; flutter analyze; flutter test`

## 6. Audit Scope Definition
Files: `code/backend/src/infra/postgres_repo.ts`, `code/backend/src/server.ts`, `code/infra/postgres/seed.sql`, `code/docker-compose.yml`, `code/backend/test/eimps_infra.test.ts`.
Invariants: `INV-2`, `INV-5`, `INV-6`, `INV-7`.
