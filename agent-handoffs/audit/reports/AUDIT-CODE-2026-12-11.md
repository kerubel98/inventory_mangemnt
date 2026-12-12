# Audit Report: EIMPS Full Codebase & Hybrid Stack (`AUD-TODO-001..003`)

## 1. Audit Metadata & Scope
- **Audit ID:** `AUDIT-CODE-2026-12-11`
- **Date:** 2026-12-11
- **Queued TODOs Covered:** `AUD-TODO-001`, `AUD-TODO-002`, `AUD-TODO-003`
- **Source Plans:**
  - [PLAN-CODE-IMPLEMENTATION-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-CODE-IMPLEMENTATION-2026-12-10.md)
  - [PLAN-OCR-WORKER-PG-REACT-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-OCR-WORKER-PG-REACT-2026-12-10.md)
  - [PLAN-FULL-E2E-WIRING-2026-12-10.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/plan/PLAN-FULL-E2E-WIRING-2026-12-10.md)
- **Governing Standards:** 7 EIMPS Non-Negotiable Invariants (`INV-1`..`INV-7`), [AGENTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/AGENTS.md), and [CLASS_ACCEPTANCE_TESTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md).

## 2. Executive Summary & Verdict
- **Verdict:** **CONDITIONAL PASS (HARDENING REQUIRED BEFORE MULTI-REPLICA RUNTIME)**
- **Findings Count:** `CRITICAL: 2` | `HIGH: 2` | `MEDIUM: 2` | `LOW: 0` | **Total: 6** (`AUD-CODE-001`..`AUD-CODE-006`)
- **Summary:** All automated domain, unit, widget, build, and cross-process HTTP E2E tests pass (`18/18` across Python, Node.js, and Flutter; `tsc -b && vite build` clean; `docker compose config -q` valid). Core domain invariants—integer `santim` money, `CashierMembership` activation lifecycle, `Telebirr`/`CBE` receipt + SMS-text `FinancialVoucher` parsing, `(destinationAccount, paidAt, amount)` verification, FEFO batch selection, MoR Outage Mode, and Two-Way balanced `LedgerService`—are sound at the domain layer. However, the HTTP/runtime boundary currently relies on unauthenticated `X-Actor-*` headers, does not yet route live HTTP mutations through `PostgresUnitOfWork` / `pgPool` (limiting multi-replica statelessness), skips decoding `qrRaw` into `qrFields` over HTTP `POST /sales/:id/receipt`, returns unmasked phones in list endpoints, and leaves `POST /vouchers/:id/cancel` and `POST /ledger/tip-payouts` without RBAC/audit guards.

## 3. Previous Audit & Sign-Off Verification
- No prior `AUDIT-*.md` or `SIGN-OFF-*.md` dossiers exist (baseline audit of `code/`).

## 4. Files, Modules & Endpoints Examined
- **Infrastructure:** `code/docker-compose.yml`, `code/infra/nginx/nginx.conf`, `code/infra/postgres/schema.sql`
- **Backend (`code/backend/src/`):** `server.ts`, `app.ts`, `infra/postgres_repo.ts`, `shared/{money,ethiopian,crypto,audit}.ts`, `catalog/catalog.ts`, `inventory/inventory.ts`, `ledger/ledger.ts`, `payment/{parsers,integrations,validation,ocr_worker_client}.ts`, `sale/sale.ts`, `qr/qr_router.ts`, `voucher/voucher.ts`, `operations/operations.ts`
- **OCR Worker (`code/ocr-worker/`):** `pipeline.py`, `worker.py`, `Dockerfile`, `tests/test_ocr_worker.py`
- **Web Admin (`code/web-admin/`):** `src/App.tsx`, `src/styles.css`, `package.json`, `vite.config.ts`
- **Flutter Mobile (`code/mobile/eimps_mobile/`):** `lib/main.dart`, `lib/domain/pos_models.dart`, `lib/core/network/eimps_api_client.dart`, `lib/features/onboarding/cashier_register_screen.dart`, `lib/features/pos/unified_camera_pos_screen.dart`, `test/eimps_mobile_test.dart`

## 5. 7-Invariant & `AC-*` Coverage Matrix

| Invariant | Domain Status | HTTP/Runtime Status | Notes |
| :--- | :--- | :--- | :--- |
| **INV-1** Zero-Trust Receipt/SMS & OCR | ENFORCED | **PARTIAL** | Live `OcrWorkerClient` wired; HTTP `/receipt` doesn't parse `qrRaw` into `qrFields` (`AUD-CODE-003`) and throws 400 on worker failure (`AUD-CODE-005`) |
| **INV-2** Destination & Secret Lockdown | ENFORCED | **PARTIAL** | `AES-256-GCM` & `DestinationRule` enforced; unauthenticated `X-Actor-*` header trust allows RBAC bypass (`AUD-CODE-001`) |
| **INV-3** Price, Money & Dated Tax | **ENFORCED** | **ENFORCED** | Integer `santim` (`Money`) used everywhere; prices resolved server-side from catalog |
| **INV-4** Signed QR & SSRF Isolation | ENFORCED | **PARTIAL** | `ItemQrCode` HMAC & `assertAllowListedExternalUrl` work; SSRF throw not caught cleanly in `PaymentVerifierRegistry` (`AUD-CODE-005`) |
| **INV-5** Multi-Cashier RBAC & Audit | ENFORCED | **GAP** | `readActor()` spoofing (`AUD-CODE-001`), unmasked PII in list endpoints (`AUD-CODE-003`), missing RBAC/Audit on cancel/tip-payout (`AUD-CODE-004`) |
| **INV-6** Atomic Unit-of-Work & Two-Way Ledger | ENFORCED | **GAP** | `PostgresUnitOfWork` tested via mock pool, not wired into live `SaleService.post()` (`AUD-CODE-002`) |
| **INV-7** Localhost HA & Offline Resilience | DESIGNED | **GAP** | Compose/Nginx/Flutter queue ready; in-memory `Map` state prevents multi-replica HA across `api-1`/`api-2` (`AUD-CODE-002`) |

## 6. Findings Summary & Detailed Findings

| Finding ID | Severity | Status | Invariant | Location | Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `AUD-CODE-001` | **CRITICAL** | **REMEDIATED (SIGNED_OFF)** | `INV-5`, `INV-2` | `code/backend/src/server.ts:9-15` | Unauthenticated `X-Actor-Id`/`X-Actor-Role` headers trusted; defaults to `MERCHANT` |
| `AUD-CODE-002` | **CRITICAL** | **REMEDIATED (SIGNED_OFF)** | `INV-6`, `INV-7` | `code/backend/src/app.ts:54-67`, `sale.ts:387-457`, `server.ts:56-65` | `PostgresUnitOfWork` & `pgPool` unused in live HTTP runtime; state in memory |
| `AUD-CODE-003` | **HIGH** | **REMEDIATED (SIGNED_OFF)** | `INV-1`, `INV-5` | `code/backend/src/server.ts:82-86,120-123,162-180`, `sale.ts:303,364` | HTTP `/receipt` omits `qrRaw` -> `qrFields` decode; unmasked phones in list GETs |
| `AUD-CODE-004` | **HIGH** | **REMEDIATED (SIGNED_OFF)** | `INV-5`, `INV-6` | `code/backend/src/server.ts:315-333` | Missing RBAC + `AuditRecord` on `/vouchers/:id/cancel`, `/vouchers/sync`, `/ledger/tip-payouts`; missing `/reports/receipt-exceptions` |
| `AUD-CODE-005` | **MEDIUM** | **REMEDIATED (SIGNED_OFF)** | `INV-4`, `INV-7` | `code/backend/src/sale/sale.ts:282-288`, `integrations.ts:412-414` | OCR worker failure / SSRF exception throws uncaught error instead of graceful `flagged` routing |
| `AUD-CODE-006` | **MEDIUM** | **REMEDIATED (SIGNED_OFF)** | `INV-1`, `INV-7` | `code/web-admin/src/App.tsx:58-68`, `unified_camera_pos_screen.dart:26-48` | Flutter POS screen buttons not wired to `EimpsApiClient`; Web Admin lacks receipt diff & integration editor UI |

### Detailed Findings

#### `AUD-CODE-001` — Unauthenticated Caller-Supplied Actor Identity
- **Severity:** `CRITICAL` | **Status:** `NEW` | **Invariants:** `INV-5`, `INV-2`
- **Location:** `code/backend/src/server.ts:9-15`
- **Evidence:** `readActor(req)` reads `req.headers['x-actor-id']` and `req.headers['x-actor-role']` without signature/token verification and falls back to `{ userId: 'merchant-1', role: 'MERCHANT' }`.
- **Impact:** Any unauthenticated client can invoke Merchant-only endpoints (`/activate`, `/deactivate`, `/payment-integrations`, `/reopen`).
- **Remediation:** Add HMAC/JWT Bearer auth (`POST /api/v1/auth/token` or signed session tokens), require authentication on all `/api/v1/*` routes except registration/health/HMAC-signed SMS webhook, and derive `ActorContext` from verified claims.
- **Verification Criteria:** Unauthenticated requests to `/api/v1/merchants/*/cashiers/*/activate` return `401 Unauthorized`; forged role headers fail.

#### `AUD-CODE-002` — `PostgresUnitOfWork` & `pgPool` Not Invoked in Live Runtime
- **Severity:** `CRITICAL` | **Status:** `NEW` | **Invariants:** `INV-6`, `INV-7`
- **Location:** `code/backend/src/app.ts:54-67`, `code/backend/src/sale/sale.ts:387-457`, `code/backend/src/server.ts:56-65`
- **Evidence:** `pgPool` is created when `DATABASE_URL` is present (`app.ts:54-55`), yet `/health/ready` never executes `SELECT 1`, and `SaleService.post()` mutates only in-memory `Map`/`Array` collections rather than calling `PostgresUnitOfWork.postSaleAtomically()`.
- **Impact:** Multi-replica deployment (`api-1` + `api-2` behind Nginx) has split-brain state, and restarts lose financial/inventory records.
- **Remediation:** Wire `pgPool.query('SELECT 1')` into `/health/ready` (`503` on failure), wire `PostgresUnitOfWork.postSaleAtomically()` into `SaleService.post()` when `pgPool` is configured, and back core repository reads/writes with PostgreSQL queries.
- **Verification Criteria:** Integration test with `PostgresUnitOfWork` wired into `SaleService.post()` verifies atomic DB persistence and `/health/ready` failure when DB connection errors.

#### `AUD-CODE-003` — Missing `qrRaw` -> `qrFields` Decode Over HTTP & Unmasked PII in List Endpoints
- **Severity:** `HIGH` | **Status:** `NEW` | **Invariants:** `INV-1`, `INV-5`
- **Location:** `code/backend/src/server.ts:82-86,120-123,162-180`, `code/backend/src/sale/sale.ts:303,364`
- **Evidence:** `POST /api/v1/sales/:id/receipt` passes `qrRaw` as a string only, never parsing it into `qrFields` for `ReceiptMerger.merge()`; `finVoucher.rawText` stores `input.rawOcrText` instead of `effectiveOcrText`; `GET /api/v1/sales` and `GET /api/v1/merchants/:id/cashiers` serialize raw phone numbers without `maskPhone()`.
- **Impact:** Tampered OCR vs QR payloads submitted over HTTP are not cross-checked by `ReceiptMerger`; customer and cashier phone PII leaks in list responses.
- **Remediation:** Parse `effectiveQrRaw` into `QrReceiptFields` in `captureReceiptOrSms()`, record `effectiveOcrText` on `FinancialVoucher`, and apply `maskPhone()` to list responses.
- **Verification Criteria:** HTTP E2E test with conflicting `qrRaw` vs `rawOcrText` sets `PaymentStatus.flagged` (`ReceiptQrMismatch`); list endpoints return masked `+2519****...`.

#### `AUD-CODE-004` — Unprotected Voucher Cancel/Sync & Tip Payout Endpoints + Missing Receipt Exceptions Route
- **Severity:** `HIGH` | **Status:** `NEW` | **Invariants:** `INV-5`, `INV-6`
- **Location:** `code/backend/src/server.ts:315-333`
- **Evidence:** `POST /api/v1/vouchers/:id/cancel`, `POST /api/v1/vouchers/sync`, and `POST /api/v1/ledger/tip-payouts` have zero `assertRole` checks and emit zero `AuditRecord`s. `GET /api/v1/reports/receipt-exceptions` is not implemented in `server.ts`.
- **Impact:** A `CASHIER` can cancel cleared MoR vouchers or initiate tip payouts unaudited.
- **Remediation:** Gate those routes to `['MERCHANT', 'MANAGER']`, emit `AuditRecord`s on each mutation, and add `GET /api/v1/reports/receipt-exceptions`.
- **Verification Criteria:** `CASHIER` calling `/vouchers/:id/cancel` or `/ledger/tip-payouts` receives `403`; `MERCHANT` succeeds with `AuditRecord` recorded.

#### `AUD-CODE-005` — Uncaught OCR Worker & SSRF Exceptions Bypass Graceful `flagged` Routing
- **Severity:** `MEDIUM` | **Status:** `NEW` | **Invariants:** `INV-4`, `INV-7`
- **Location:** `code/backend/src/sale/sale.ts:282-288`, `code/backend/src/payment/integrations.ts:412-414`
- **Evidence:** Transport errors from `ocrWorker.processReceipt()` propagate out of `captureReceiptOrSms()` as HTTP `400`; `assertAllowListedExternalUrl` in `PaymentVerifierRegistry.verify()` is outside `try/catch`.
- **Impact:** Temporary `ocr-worker` unavailability breaks checkout instead of gracefully flagging (`OCR_WORKER_UNAVAILABLE`), and SSRF rejections skip structured `flagged` + audit logging.
- **Remediation:** Catch `OcrWorkerClient` transport failures in `captureReceiptOrSms()` (preserving `422` for `SecurityQuarantineError`) to route to `PaymentStatus.flagged`; catch SSRF errors in `PaymentVerifierRegistry.verify()` and return `{ verified: false, status: 'FLAGGED', reason: 'SSRF_BLOCKED' }`.
- **Verification Criteria:** Simulate down `ocr-worker` and untrusted QR `receiptUrl` -> payment cleanly records `flagged` with reason and audit entry.

#### `AUD-CODE-006` — Incomplete UI/Mobile Live Wiring & Missing Exceptions/Config Views
- **Severity:** `MEDIUM` | **Status:** `NEW` | **Invariants:** `INV-1`, `INV-7`
- **Location:** `code/web-admin/src/App.tsx:58-140`, `code/mobile/eimps_mobile/lib/features/pos/unified_camera_pos_screen.dart:26-48`
- **Evidence:** `UnifiedCameraPosScreen` buttons mutate only local `OrderDraft` without invoking `EimpsApiClient` or rendering a `Confirm & Post Sale` button; `web-admin` `App.tsx` has no integration edit form or receipt-exception `<dialog>` diff view.
- **Impact:** Mobile POS screen cannot trigger real HTTP order/receipt/post flows from UI controls, and Web Admin relies on read-only integration cards.
- **Remediation:** Inject `EimpsApiClient` (optional) into `UnifiedCameraPosScreen` with a `Confirm & Post Sale` action, and add `PaymentIntegrationConfig` save + receipt-exception inspection UI in `web-admin/src/App.tsx`.
- **Verification Criteria:** Flutter widget test verifies `Confirm & Post Sale` triggers `EimpsApiClient`; `web-admin` `npm run build` succeeds cleanly.

## 7. Empirical Build & Test Output (Observed 2026-12-11)
- `cd code && docker compose config -q` -> **Exit `0`** *(Docker daemon offline; container runtime not started)*.
- `cd code/ocr-worker && python -m unittest discover -s tests -v` -> **3/3 passed** (`0.494s`).
- `cd code/backend && npm test` -> **11/11 passed** across 3 suites (`eimps_ac.test.ts`, `eimps_infra.test.ts`, `e2e_fullstack.test.ts`, `1454.09ms`, `0` failed, `0` skipped).
- `cd code/web-admin && npm run build` -> `tsc -b && vite build` **passed** (`899ms`, `dist/` emitted).
- `cd code/mobile/eimps_mobile && flutter analyze && flutter test` -> **0 analyzer issues**, **4/4 tests passed**.

## 8. Prioritized Remediation Plan & Sign-Off Queue
1. **Priority 1 (CRITICAL):** Remediate `AUD-CODE-001` (signed Bearer auth replacing spoofable `X-Actor-*` headers) and `AUD-CODE-002` (wire `pgPool` healthcheck + `PostgresUnitOfWork` into `SaleService.post()`).
2. **Priority 2 (HIGH):** Remediate `AUD-CODE-003` (`qrRaw` -> `qrFields` decode + `maskPhone()` DTOs + `effectiveOcrText`) and `AUD-CODE-004` (RBAC + `AuditRecord` on cancel/sync/tip-payout + `/reports/receipt-exceptions`).
3. **Priority 3 (MEDIUM):** Remediate `AUD-CODE-005` (graceful `flagged` fallback on OCR worker outage & SSRF) and `AUD-CODE-006` (wire `EimpsApiClient` into `UnifiedCameraPosScreen` + `web-admin` exception/config modal).

Queued as **`SO-TODO-001`** in [agent-handoffs/audit/sign-off/INDEX.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/INDEX.md) -> **Remediated** in [SIGN-OFF-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-11.md) and queued as **`AUD-TODO-004` (`TODO_VERIFY_SIGN_OFF`)** for `/audit`.
