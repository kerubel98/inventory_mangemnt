# AI Agent Governance — Inventory & Mobile-Money Payment System (EIMPS)

> **Purpose**: This governance file directs every AI agent (coding, architecture, QA, frontend, DevOps) operating in this repository toward a single, coherent, production-grade implementation of the Ethiopian Inventory, Mobile-Money Payment (Telebirr / CBE), Embedded Camera OCR/QR, Localhost High-Availability, and MoR E-Invoice system defined in [OOD Template Inventory & Mobile-Money Payment System.docx](file:///c:/Users/hp/Desktop/inventory_mangemnt/OOD%20Template%20Inventory%20%26%20Mobile-Money%20Payment%20System.docx).

---

## 1. Prime Directive & Execution Order

1. **Read Before Building**: Before writing or modifying code for any module, consult:
   - [Project Specification](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PROJECT_SPEC.md)
   - [Architectural Flow & Localhost HA Blueprint](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/ARCHITECTURE_AND_HA.md)
   - [Item-Sliced Implementation Plan](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/ITEM_SLICED_PLAN.md)
   - [Class Acceptance Criteria & Test Matrix](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md)
   - [OCR, QR Router & Embedded Camera Pipeline](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/OCR_QR_CAMERA_SPEC.md)
   - [Merchant Web Payment Verification Integration Plan](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PAYMENT_VERIFICATION_INTEGRATION_PLAN.md)
   - [Agent Handoffs & Audit Hub](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/INDEX.md)
2. **Strict Vertical Slicing**: Implement features strictly slice-by-slice (`Slice 0` -> `Slice 8`, including `Slice 4B`) per `ITEM_SLICED_PLAN.md`. Do NOT build downstream slices until upstream slice Acceptance Criteria tests are green.
3. **Closed-Loop Session Discipline**: Follow `.agents/skills/development-workflow/SKILL.md` on every coding task — check `agent-handoffs/audit/master-audit.md` first, register a `PLAN-*.md` under `agent-handoffs/plan/`, implement with `AC-*` tests, and queue `TODO_AUDIT` in `agent-handoffs/audit/reports/INDEX.md` so `/audit` and `/sign-off` run cleanly.
4. **1:1 Acceptance Criteria Traceability**: Every domain, service, parser, validator, state, and adapter class MUST have automated tests mapped directly to its `AC-<CLASS>-<NN>` IDs in `CLASS_ACCEPTANCE_TESTS.md`. Never mark a task complete with skipped, mocked-away, or unverified AC assertions.

---

## 2. Non-Negotiable Domain & System Invariants

### 2.1 Zero-Trust Client & Receipt Integrity
- On-device Flutter OCR (ML Kit) and QR decoding are **UX accelerators only**.
- The backend **MUST** re-decode the QR and re-run server-side OCR on the uploaded `ReceiptImage`, compare with client-submitted values, compute `sha256` and `perceptualHash`, and execute the full `ValidationRule` chain + `PaymentVerifier`.
- Any conflict between QR data and OCR text **MUST** set `ReceiptQrMismatch` / `PaymentStatus.flagged` and block auto-verification.

### 2.2 Atomic Unit-of-Work & Two-Way Financial Immutability
- `SaleService.post()` (completing an `Order`/`Sale`) **MUST** execute inside a single PostgreSQL ACID transaction:
  1. Verify the `Cashier` holds an **`ACTIVE`** `CashierMembership` for the target `Merchant`/`Shop` (never `PENDING_ACTIVATION` or `DEACTIVATED`).
  2. Verify `Sale`/`Order` has registered items, `Reconciled` state (comparing `payment.amount` against `itemsSubtotal + serviceFee + serviceFeeVat + tipAmount`), and `PaymentRecord` is `Verified` (verified via `(destinationAccount, paidAt timestamp, amount)` + `transactionRef` uniqueness, or approved `ManualPayment`).
  3. Clear `SalesVoucher` (or record `Outage Mode` `manualPending` if MoR gateway is unreachable).
  4. Insert balanced **two-way double-entry `LedgerEntry`** rows (`SUM(debit) == SUM(credit)`):
     - **Inflow / Sale**: `MobileMoney/Cash (DR)` <-> `SalesRevenue (CR)` + `VATPayable (CR)` + `ServiceFeeRevenue (CR)` + `TipsPayable (CR)` and `COGS (DR)` <-> `Inventory (CR)`.
     - **Outflow / Reversal / Settlement**: Refunds, credit notes, supplier purchases, and staff tip payouts MUST post balanced contra two-way entries (`DR` <-> `CR`), maintaining two-way reconciliation between Order/Voucher totals and received funds.
  5. Deduct `StockBatch` quantities using **FEFO** (earliest `expiryDate` first, nulls last), decrement `StockLevel`, and insert immutable `StockMovement` rows.
  6. Transition `Sale.status = posted` and `PaymentRecord.status = reconciled`.
- `LedgerEntry`, `StockMovement`, `AuditRecord`, and cleared `SalesVoucher` are **append-only**. Never `UPDATE` or `DELETE` posted financial/inventory rows—create two-way reversing entries or credit notes.

### 2.3 Money, Timezone & Ethiopian Context
- **Money**: Represent ETB amounts as integer minor units (`santim`, `BIGINT`) or exact decimal (`NUMERIC(14, 2)`). **NEVER** use binary floating-point (`float`/`double`) for prices, totals, VAT, or ledger balances.
- **Time**: Store all timestamps in UTC (`TIMESTAMPTZ`). Normalize receipt dates and daily closing boundaries (`DailyClosing.businessDate`) to `Africa/Addis_Ababa` (UTC+3). Handle Ethiopian calendar conversion hooks where receipts supply EC dates.
- **Identity & Text**: Normalize Ethiopian phone numbers to E.164 `+2519xxxxxxxx` / `+2517xxxxxxxx`. Normalize Amharic (Ethiopic Unicode block `U+1200–U+137F`) and Latin strings using Unicode NFC and fuzzy similarity—never brittle exact string equality for payer names.

### 2.4 Idempotency, Replay Protection & Security
- Every state-mutating request from Flutter or Edge devices **MUST** carry a client-generated UUID `idempotencyKey`. Retries return the original committed response without double-deducting stock or double-posting ledger entries.
- Enforce a `UNIQUE (provider, transaction_ref)` constraint on `payments` and duplicate checks on `receipt_images.sha256` and Hamming-distance `perceptual_hash`.
- Treat all QR payloads as **untrusted input**: verify HMAC/checksum on internal `INV1|...` payloads; **never** auto-open external URLs on client devices; backend `PaymentVerifier` may fetch only allow-listed provider domains.

### 2.5 High Availability in Localhost Environment
- Every backend service must be **stateless** so at least 2 API worker instances run concurrently behind a local load balancer (`Nginx`/`Traefik`) on `localhost`.
- Stateful backing stores (`PostgreSQL`, `Redis`, `MinIO`) must use healthchecks, WAL/AOF durability, connection pooling (`PgBouncer`), and persistent local volumes.
- Offline-first resilience: Flutter clients persist sales, captured compressed receipt photos (200–500 KB), and demand/comment logs in local SQLite (`Drift`) and sync via exponential backoff.

### 2.6 Multi-Cashier Activation, Order Registration & SMS Voucher OCR
- **Multi-Cashier Onboarding**: A single `Merchant` supports **multiple** `Cashier` accounts (`1:N` / `M:N`). A newly installed Flutter Cashier app registers to a specific `Merchant`/`Shop` in `PENDING_ACTIVATION` state; only the `Merchant` can `activate` or `deactivate` the Cashier (audited via `AuditRecord`; deactivation immediately blocks checkout/capture with `403 Forbidden`).
- **Order Registration & Camera Item Prompt**: Cashiers register orders explicitly (`Order` / `Sale` lines). Whenever a Cashier takes a payment/receipt picture and items are not yet registered on the order, the client MUST immediately prompt the Cashier to register/scan item(s) onto that order.
- **Camera Text-Message (SMS) Financial Voucher Parsing**: The embedded camera + server OCR pipeline MUST parse photographed SMS/text payment messages (in addition to graphical receipts and QR codes) into structured financial vouchers tied to orders and received funds, retaining `customerName`, `customerPhone`, `destinationAccount`, `paidAt` timestamp, `amount`, `serviceFee`, and `tipAmount`.

### 2.7 Frontend Component Fault Isolation (Mandatory ErrorBoundary)
- Every newly created or consumed UI component (such as React section/layout panels, tables, modals, and root views) **MUST** be wrapped in an ErrorBoundary (`ComponentErrorBoundary` or `withErrorBoundary(...)` in `code/web-admin/src/components/ui/ErrorBoundary.tsx`).
- ErrorBoundary fallbacks MUST render an isolated alert card with a recovery action (`Retry Render`) inside the design system tokens and **NEVER** expose raw stack traces, auth tokens, or unmasked PII.

---

## 3. Role-Based Governance (RBAC)

| Role | Permitted | Strictly Forbidden |
| :--- | :--- | :--- |
| **Cashier / Seller** *(requires `ACTIVE` `CashierMembership`)* | Register to a Merchant (starts `PENDING`), register orders & items, scan QR, capture receipts & SMS text messages into vouchers, calculate order tips/service fees, enter manual payments (with reason & limits), log customer requests/comments | Operate while `PENDING`/`DEACTIVATED`, activate/deactivate cashiers, edit item prices, adjust stock levels, approve own manual payments, close/reopen business day, export full customer contact lists |
| **Manager** | Active Cashier capabilities + stock adjustments/transfers, approve/reject manual payments, run `DailyClosing` | Activate/deactivate cashiers (unless Merchant delegates), change tax categories/rates, delete/alter audit logs, reopen locked days without Merchant override |
| **Merchant (Owner)** | Full admin: **activate/deactivate Cashiers**, catalog, pricing, service-fee/tip policies, payment integrations, users/roles, audits, tax period sign-off, reopen closed days (audited) | Mutate immutable ledger/stock/audit records directly |

---

## 4. Mandatory Skill Routing for AI Agents

Activate and follow the relevant workspace skill in `.agents/skills/` before starting specialized work:

| Task Area | Required Skill Path |
| :--- | :--- |
| Domain classes, state machines, ledger, AC tests | `.agents/skills/domain-invariants-and-tdd/SKILL.md` |
| Camera UX, ML Kit + Server OCR, QR Router, Telebirr/CBE parsing | `.agents/skills/ocr-qr-camera-pipeline/SKILL.md` |
| Localhost HA Docker topology, Nginx LB, Postgres/Redis/MinIO | `.agents/skills/localhost-ha-ops/SKILL.md` |
| MoR Directive 1142/2026 E-Voucher, Outage Mode, VAT/Income reports | `.agents/skills/mor-einvoice-compliance/SKILL.md` |
| Web Admin & Flutter UI, Color Formula tokens, POS layouts | `.agents/skills/frontend-design-system/SKILL.md` |
| Feature planning, audit prep & closed-loop handoff | `.agents/skills/development-workflow/SKILL.md` |
| Scoped or context-free code & invariant audit (`/audit`) | `.agents/skills/audit/SKILL.md` & `.agents/skills/code-audit/SKILL.md` |
| Audit remediation & verification dossier (`/sign-off`) | `.agents/skills/sign-off/SKILL.md` |
| Session handoff summary (`/summarize`) & continuation (`/resume`) | `.agents/skills/summarize/SKILL.md` & `.agents/skills/resume/SKILL.md` |

---

## 5. Definition of Done (DoD) for Any Agent Task

An AI agent may ONLY declare a feature or slice complete when:
1. All code compiles cleanly with strict static analysis/linting enabled.
2. Every `AC-*` test for touched classes passes with zero skipped assertions.
3. No secrets, raw payer account numbers, or unmasked PII appear in logs.
4. `AuditRecord` entries are emitted for every privileged action (cashier activation/deactivation, price edit, stock adjustment, manual payment approval, day close/reopen, voucher cancel).
5. Localhost HA health endpoints (`/health/live`, `/health/ready`) and idempotency tests pass under simulated worker restart.
6. Every new or used Web UI component is wrapped in `ComponentErrorBoundary` / `withErrorBoundary` (`AGENTS.md §2.7`).
