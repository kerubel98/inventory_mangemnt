---
name: development-workflow
description: >-
  Governs the EIMPS 5-stage development lifecycle for all feature and bugfix tasks:
  checks pending audit items first, authors plan documents under agent-handoffs/plan/,
  links the 7 EIMPS invariants and AC-* test cases, executes slice-aligned implementation,
  queues TODO_AUDIT in agent-handoffs/audit/reports/INDEX.md, and enables context-free /audit.
---

# EIMPS Development Workflow Skill

Adapted from the closed-loop engineering system for the **Ethiopian Inventory, Mobile-Money Payment & MoR E-Invoice System (EIMPS)**.

## Core Principle
**Never build downstream slices on top of unresolved audit defects or compromised invariants.** Every coding task follows a strict 5-stage lifecycle.

---

## Fast-Path Navigation Hub
Avoid scanning the entire repository blindly. Navigate via:
1. **Master Handoff Hub**: [agent-handoffs/INDEX.md](../../../agent-handoffs/INDEX.md)
2. **Active Plans & Slice Roadmap**: [agent-handoffs/plan/INDEX.md](../../../agent-handoffs/plan/INDEX.md) & [ITEM_SLICED_PLAN.md](../../../docs/ITEM_SLICED_PLAN.md)
3. **Audit History & Open Findings**: [agent-handoffs/audit/master-audit.md](../../../agent-handoffs/audit/master-audit.md)
4. **Class AC Matrix**: [CLASS_ACCEPTANCE_TESTS.md](../../../docs/CLASS_ACCEPTANCE_TESTS.md)

---

## 5-Stage Development Lifecycle

```text
Stage 1: Pre-Development Audit Check (agent-handoffs/audit/master-audit.md)
  └── Stage 2: Author & Register Plan (agent-handoffs/plan/PLAN-<SCOPE>-<DATE>.md)
        └── Stage 3: Invariant & AC-Aligned Implementation + Tests
              └── Stage 4: Update Audit TODO Queue (agent-handoffs/audit/reports/INDEX.md)
                    └── Stage 5: Autonomous /audit Verification
```

### Stage 1: Pre-Development Audit Check
Before writing code:
1. Read `agent-handoffs/audit/master-audit.md`.
2. Check for `OPEN`, `PARTIALLY RESOLVED`, or `REGRESSION` findings in the target module (`catalog`, `inventory`, `payment`, `sale`, `ledger`, `qr`, `voucher`, `analytics`, `closing`, `mobile`, `web-admin`), or any `CRITICAL`/`HIGH` blockers.
3. If pending audit items exist in that module, remediate them first via `/sign-off` or incorporate them as Step 1 of the new plan.

### Stage 2: Plan Document Generation (`agent-handoffs/plan/`)
Author `agent-handoffs/plan/PLAN-<FEATURE>-<YYYY-MM-DD>.md` containing:
1. **Objective & Slice Mapping**: Which `Slice 0–8` in `ITEM_SLICED_PLAN.md` this implements.
2. **Pre-Development Audit Check**: Open findings in target modules.
3. **7 EIMPS Invariants Alignment**: Explicit enforcement strategy per applicable invariant (`INV-1` through `INV-7`).
4. **Implementation Breakdown**: Target files, domain classes, REST endpoints, DB migrations, UI components (following `design-system/COLOR_FORMULA.md`).
5. **Acceptance Criteria & Verification Commands**: Exact `AC-<CLASS>-<NN>` IDs from `CLASS_ACCEPTANCE_TESTS.md` and commands to run.
6. **Audit Scope Definition**: Exact files, endpoints, and invariants for `/audit` to inspect.
- Register the plan in `agent-handoffs/plan/INDEX.md` as `IN_PROGRESS`.

### Stage 3: Invariant-Compliant & AC-Aligned Implementation
Enforce the **7 EIMPS Non-Negotiable Invariants**:
- **INV-1 (Zero-Trust Client & Receipt Integrity)**: Backend re-decodes QR, re-runs server OCR (`PaddleOCR`/`Tesseract`), computes `sha256` + `perceptualHash`, and runs `ValidationRule` + `PaymentVerifier`; conflicts set `ReceiptQrMismatch` / `flagged`.
- **INV-2 (Destination & Beneficiary Lockdown)**: Shop receiving accounts come strictly from server-side `PaymentIntegrationConfig` / `Shop`, never client payloads; secrets encrypted (AES-256-GCM).
- **INV-3 (Authority of Price, Money & Tax)**: Server resolves `Item.price` and dated `TaxRate` (`15%`/exempt); all money in integer `santim` (`BIGINT`) or `NUMERIC(14,2)` — zero floats.
- **INV-4 (Signed QR & Untrusted Input Isolation)**: Verify `INV1|...` HMAC checksums; never auto-open QR URLs on clients; SSRF-guard backend lookups to allow-listed provider domains only.
- **INV-5 (RBAC Separation & Audit Immutability)**: Enforce Cashier/Manager/Merchant boundaries and emit append-only `AuditRecord` on every privileged mutation.
- **INV-6 (Atomic Unit-of-Work & Double-Entry Balance)**: `SaleService.post()` clears `SalesVoucher` (or audited `Outage Mode` `manualPending`), posts balanced `LedgerEntry` ($\sum \text{Debits} = \sum \text{Credits} \neq 0$), deducts FEFO `StockBatch`, decrements `StockLevel`, and inserts `StockMovement` in one ACID transaction with `idempotencyKey`.
- **INV-7 (Localhost HA & Offline Resilience)**: Stateless API replicas (`>=2`), PgBouncer + WAL Postgres, Redis AOF + `domain_outbox`, MinIO SSE, circuit breakers, and Drift offline queue.

### Stage 4: Update Plan & Queue `TODO_AUDIT`
Once implementation and all targeted `AC-*` tests pass:
1. Mark the plan `COMPLETED` in `agent-handoffs/plan/INDEX.md`.
2. Add a `TODO_AUDIT` row to `agent-handoffs/audit/reports/INDEX.md` (`## Audit TODO Queue`) listing exact modified files, endpoints, applicable invariants (`INV-1..7`), `AC-*` IDs, verification commands, and link to the plan.

### Stage 5: Ready for Context-Free `/audit`
Tell the user the session changes are complete and queued for `/audit` (or `/summarize` to hand off cleanly).
