# Development Plan: Full EIMPS Code Workspace (`code/`)

**Plan ID:** `PLAN-CODE-IMPLEMENTATION-2026-12-10`  
**Date:** 2026-12-10  
**Status:** `COMPLETED`  
**Target Slices:** `Slice 0` through `Slice 7` (including `Slice 4B`)  
**Target Folders:** `code/docker-compose.yml`, `code/infra/`, `code/backend/`, `code/web-admin/`, `code/mobile/eimps_mobile/`  
**Governing EIMPS Invariants:** `INV-1` through `INV-7`

## 1. Objective
Scaffold and implement the working, testable EIMPS platform under `code/` covering:
- Localhost HA Docker topology (`Nginx` LB, 2x stateless API replicas, `PgBouncer`, `PostgreSQL` primary/replica + ACID `schema.sql`, `Redis` AOF, `MinIO`, `web-admin`).
- Modular TypeScript backend (`Node 24` native TS, zero external dependency bloat) implementing all domain classes, state machines, `CashierMembership` activation, Order registration + camera item prompt, tips & service fees, SMS text-message -> `FinancialVoucher` OCR parser, `(destinationAccount, paidAt, amount)` + `transactionRef` verifier, Merchant Web Payment Integration Service (`AES-256-GCM`, SSRF guard, SMS relay), Two-Way Double-Entry `LedgerService`, FEFO `InventoryService`, `QrRouter`, `DailyClosing`, `InsightService`, and MoR `EInvoiceGateway` (`Outage Mode`).
- `Web Admin` SPA + `Flutter` mobile app (`eimps_mobile`) styled with the approved 6-color palette (`#99CDD8`, `#DAEBE3`, `#FDE8D3`, `#F3C3B2`, `#CFD6C4`, `#657166`).

## 2. Pre-Development Audit Check
- Checked `agent-handoffs/audit/master-audit.md`: `0` open code findings.

## 3. Verification Commands
- Backend AC Suite: `cd code/backend && npm test`
- Flutter Analyze & Tests: `cd code/mobile/eimps_mobile && flutter analyze && flutter test`
- Infra Validation: `cd code && docker compose config`

## 4. Audit Scope Definition
- Inspect `code/backend/src/**`, `code/backend/test/**`, `code/infra/postgres/schema.sql`, `code/web-admin/**`, `code/mobile/eimps_mobile/**`.
- Verify all `INV-1..7` and `AC-*` assertions.
