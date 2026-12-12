# EIMPS Development Plans & Implementation Index

## Development Protocol
Every coding session follows `.agents/skills/development-workflow/SKILL.md`:
1. Check `agent-handoffs/audit/master-audit.md` for open findings in the target module.
2. Author/register a scoped plan here (`PLAN-<FEATURE>-<YYYY-MM-DD>.md`) mapped to `ITEM_SLICED_PLAN.md` and `CLASS_ACCEPTANCE_TESTS.md`.
3. Implement enforcing the 7 EIMPS Invariants and `AC-*` tests.
4. Mark plan `COMPLETED` below and queue a `TODO_AUDIT` row in `agent-handoffs/audit/reports/INDEX.md`.

---

## Plan Catalog

| Plan ID / Document | Date | Target Slice & Modules | Target Invariants & AC IDs | Status | Audit Link |
| :--- | :---: | :--- | :--- | :---: | :--- |
| [PAYMENT_VERIFICATION_INTEGRATION_PLAN.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PAYMENT_VERIFICATION_INTEGRATION_PLAN.md) | 2026-12-10 | **Slice 4B**: Merchant Web Payment Verification Integration Console (`backend/payment/integration`, `web-admin`) | `INV-1, INV-2, INV-4, INV-5, INV-7` · `AC-INTG-01..06` | **PLANNED** | Pending implementation |
| [PLAN-CODE-IMPLEMENTATION-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-CODE-IMPLEMENTATION-2026-12-10.md) | 2026-12-10 | **Slices 0–7 (`code/`)**: HA Infra, Backend Modular Monolith, Web Admin SPA, Flutter POS App | `INV-1..7` · All `AC-*` suites | **COMPLETED** | Queued (`AUD-TODO-001`) |
| [PLAN-OCR-WORKER-PG-REACT-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-OCR-WORKER-PG-REACT-2026-12-10.md) | 2026-12-10 | **Hybrid Stack Upgrade**: Python OCR/pHash Worker, PostgreSQL ACID Repo Wiring, React+Vite Web Admin | `INV-1, INV-3, INV-5, INV-6, INV-7` | **COMPLETED** | Queued (`AUD-TODO-002`) |
| [PLAN-FULL-E2E-WIRING-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-FULL-E2E-WIRING-2026-12-10.md) | 2026-12-10 | **Production Wiring & E2E**: `pg` Pool, Live OCR Worker Wiring, Full REST Endpoints, Flutter `ApiClient`, Full E2E | `INV-1..7` · All `AC-*` | **COMPLETED** | Queued (`AUD-TODO-003`) |
| [PLAN-PG-BOOTSTRAP-AND-HA-READY-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-PG-BOOTSTRAP-AND-HA-READY-2026-12-12.md) | 2026-12-12 | **HA Operations & DB Bootstrap**: `PostgresRepository.bootstrapSeedData()`, `seed.sql`, `EIMPS_AUTH_SECRET` parity, Multi-Process Failover Test | `INV-2, INV-5, INV-6, INV-7` · `AC-HA-*` | **COMPLETED** | Queued (`AUD-TODO-006`) |

---

## Template for New Plan Documents (`PLAN-<SCOPE>-<YYYY-MM-DD>.md`)

```markdown
# Development Plan: <Feature Name>

**Plan ID:** `PLAN-<SCOPE>-<YYYY-MM-DD>`
**Date:** YYYY-MM-DD
**Status:** `PLANNED` | `IN_PROGRESS` | `COMPLETED`
**Target Slice & Modules:** e.g. Slice 2 (`backend/sale`, `backend/ledger`)
**Governing Invariants & AC IDs:** e.g. `INV-3`, `INV-6` · `AC-SALE-01..03`, `AC-LDG-01..02`

## 1. Objective & Requirements
## 2. Pre-Development Audit Check (`master-audit.md`)
## 3. 7-Invariant Enforcement Plan
## 4. Implementation Breakdown (Files, Classes, Endpoints, Migrations)
## 5. Verification & AC Test Commands
## 6. Audit Scope Definition (for `/audit`)
```
