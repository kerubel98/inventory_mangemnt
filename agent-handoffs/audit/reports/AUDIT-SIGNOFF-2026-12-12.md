# Audit Report: EIMPS Sign-Off Verification (`AUD-TODO-004` / `SO-TODO-001`)

## 1. Audit Metadata & Scope
- **Audit ID:** `AUDIT-SIGNOFF-2026-12-12`
- **Date:** `2026-12-12`
- **Queued TODOs Covered:** `AUD-TODO-004` (`TODO_VERIFY_SIGN_OFF` for `SO-TODO-001`)
- **Sign-Off Dossier Verified:** [SIGN-OFF-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-11.md)
- **Prior Audit:** [AUDIT-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-CODE-2026-12-11.md)
- **Governing Standards:** 7 EIMPS Non-Negotiable Invariants (`INV-1`..`INV-7`), [AGENTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/AGENTS.md), and [CLASS_ACCEPTANCE_TESTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md)

## 2. Executive Summary & Verdict
- **Verdict:** **CONDITIONAL PASS (`SO-TODO-001` CLOSED — 3 FOLLOW-UP HARDENING ITEMS QUEUED AS `SO-TODO-002`)**
- **Previous Findings (`AUD-CODE-001..006`):** **6 / 6 RESOLVED & CLOSED**
- **New Findings Count:** `CRITICAL: 0` | `HIGH: 2` | `MEDIUM: 1` | `LOW: 0` | **Total New: 3** (`AUD-CODE-007`..`AUD-CODE-009`)
- **Summary:** Independent code inspection and fresh automated test execution confirm that all 6 remediations in `SIGN-OFF-CODE-2026-12-11.md` (`AUD-CODE-001` through `AUD-CODE-006`) are genuinely implemented and covered by passing positive and negative assertions (`15/15` backend tests, `3/3` OCR worker tests, `tsc -b && vite build` clean, `0` Flutter analyzer issues and `4/4` Flutter tests, `docker compose config -q` Exit `0`). Accordingly, `SO-TODO-001` is formally **CLOSED**. Deep inspection of authentication (`server.ts:74-94`), live PostgreSQL schema constraints (`schema.sql`), and list DTO serialization uncovered 3 follow-up items (`AUD-CODE-007..009`) queued as `SO-TODO-002`.

---

## 3. Verification of Prior Sign-Off (`SO-TODO-001` / `AUD-CODE-001..006`)

| Finding ID | Prior Severity | Verification Verdict | Inspected Source Evidence & Test Proof |
| :--- | :---: | :---: | :--- |
| **`AUD-CODE-001`** | CRITICAL | **RESOLVED (`CLOSED`)** | `code/backend/src/shared/auth.ts:13-57` implements HMAC-SHA256 Bearer signing and `timingSafeEqual` + expiry checks; `server.ts:132` enforces `verifyBearerHeader()` across `/api/v1/*`; `web-admin/src/App.tsx:94-119` and `eimps_api_client.dart:27,167-169` attach Bearer tokens. `e2e_fullstack.test.ts` & `eimps_ac.test.ts` verify `401` on missing/spoofed headers. *(Follow-up on login credentials tracked separately as `AUD-CODE-007`.)* |
| **`AUD-CODE-002`** | CRITICAL | **RESOLVED (`CLOSED`)** | `code/backend/src/app.ts:56-70` accepts optional `pgPool` and instantiates `PostgresUnitOfWork`; `sale.ts:481-494` calls `pgUnitOfWork.postSaleAtomically(...)`; `server.ts:49-62` probes `SELECT 1` and returns `503 DB_UNAVAILABLE` on DB error. Verified with `MockPgClient` and failing pool mock in `eimps_infra.test.ts`. *(Live `schema.sql` UUID/bootstrap & cross-replica reads tracked separately as `AUD-CODE-008`.)* |
| **`AUD-CODE-003`** | HIGH | **RESOLVED (`CLOSED`)** | `code/backend/src/payment/parsers.ts:252-268` (`parseQrPayloadToReceiptFields`) decodes `TB_RCPT\|...` and `CBE_RCPT\|...`; `sale.ts:331-332,396` feeds `ReceiptMerger.merge()` and stores `effectiveOcrText`; `server.ts:107,139,152,180-182` applies `maskPhone()`. Verified via `ReceiptQrMismatch` (`flagged`) and masked phones in `eimps_ac.test.ts` & `e2e_fullstack.test.ts`. *(Nested `financialVouchers[].customerPhone` masking tracked as `AUD-CODE-009`.)* |
| **`AUD-CODE-004`** | HIGH | **RESOLVED (`CLOSED`)** | `code/backend/src/server.ts:268-285,380-431,469-473` enforces `assertRole(actor, ['MERCHANT', 'MANAGER'])` and writes `AuditRecord`s (`VOUCHERS_OUTAGE_SYNCED`, `VOUCHER_CANCELLED`, `TIP_PAYOUT_POSTED`), and exposes `GET /api/v1/reports/receipt-exceptions`. Verified `403` for `CASHIER` and `200` + `AuditRecord` for `MERCHANT` in `eimps_ac.test.ts`. |
| **`AUD-CODE-005`** | MEDIUM | **RESOLVED (`CLOSED`)** | `code/backend/src/sale/sale.ts:288-327` catches `OcrWorkerClient` transport failures into `flagged` (`OCR_WORKER_UNAVAILABLE`) while preserving HTTP `422` for security quarantine; `code/backend/src/payment/integrations.ts:424-433` catches `assertAllowListedExternalUrl()`, emits `SSRF_BLOCKED` `AuditRecord`, and returns `FLAGGED`. Verified in `eimps_infra.test.ts` & `eimps_ac.test.ts`. |
| **`AUD-CODE-006`** | MEDIUM | **RESOLVED (`CLOSED`)** | `code/mobile/eimps_mobile/lib/main.dart:11-13,64` & `unified_camera_pos_screen.dart:41-58,246-249` wire `EimpsApiClient` + `Confirm & Post Sale`; `code/web-admin/src/App.tsx:128-129,205-225,284-288` add `Exceptions` modal and `Save Channel` config editor. Verified via `eimps_mobile_test.dart` (`4/4`) and Vite production build (`npm run build`). |

---

## 4. Files, Modules & Endpoints Examined
- **Backend (`code/backend/src/`):** `shared/auth.ts`, `server.ts`, `app.ts`, `sale/sale.ts`, `infra/postgres_repo.ts`, `payment/{parsers,integrations}.ts`
- **Database Schema (`code/infra/postgres/`):** `schema.sql`
- **Tests (`code/backend/test/`):** `e2e_fullstack.test.ts`, `eimps_ac.test.ts`, `eimps_infra.test.ts`
- **Web Admin (`code/web-admin/src/`):** `App.tsx`
- **Flutter Mobile (`code/mobile/eimps_mobile/`):** `lib/main.dart`, `lib/core/network/eimps_api_client.dart`, `lib/features/pos/unified_camera_pos_screen.dart`, `test/eimps_mobile_test.dart`

---

## 5. 7-Invariant & `AC-*` Coverage Matrix

| Invariant | Domain Status | HTTP/Runtime Status | Notes |
| :--- | :---: | :---: | :--- |
| **INV-1** Zero-Trust Receipt/SMS & OCR | ENFORCED | **ENFORCED** | `parseQrPayloadToReceiptFields()` + `ReceiptMerger` + `OCR_WORKER_UNAVAILABLE` graceful `flagged` routing verified (`eimps_ac.test.ts`, `eimps_infra.test.ts`) |
| **INV-2** Destination & Secret Lockdown | ENFORCED | **PARTIAL** | Signed Bearer token & `DestinationRule` / `AES-256-GCM` enforced; `/api/v1/auth/login` lacks password/PIN credential verification (`AUD-CODE-007`) |
| **INV-3** Price, Money & Dated Tax | ENFORCED | **ENFORCED** | Integer `santim` (`Money`) and server catalog pricing verified |
| **INV-4** Signed QR & SSRF Isolation | ENFORCED | **ENFORCED** | `ItemQrCode` HMAC, `QrRouter` (`autoOpenUrl: false`), and audited `SSRF_BLOCKED` -> `FLAGGED` return verified |
| **INV-5** Multi-Cashier RBAC & Audit | ENFORCED | **PARTIAL** | Bearer RBAC + privileged voucher/ledger/exception guards & `maskPhone()` verified; passwordless `/auth/login` (`AUD-CODE-007`) & unmasked nested `financialVouchers[].customerPhone` (`AUD-CODE-009`) remain |
| **INV-6** Atomic Unit-of-Work & Two-Way Ledger | ENFORCED | **PARTIAL** | `PostgresUnitOfWork.postSaleAtomically()` wired into `SaleService.post()`; mock-DB verified only—in-memory pre-mutation rollback, UUID seed alignment & `sales` insert before `postSaleAtomically` remain (`AUD-CODE-008`) |
| **INV-7** Localhost HA & Offline Resilience | DESIGNED | **PARTIAL** | `/health/ready` checks `SELECT 1` (`503` on failure) and Flutter offline queue works; read paths use in-memory `Map` stores and Docker daemon is offline on host (`AUD-CODE-008`, `AUD-CODE-009`) |

---

## 6. New Findings (`AUD-CODE-007..009` -> `SO-TODO-002`)

| Finding ID | Severity | Status | Invariant | Location | Summary |
| :--- | :---: | :---: | :---: | :--- | :--- |
| `AUD-CODE-007` | **HIGH** | **REMEDIATED (SIGNED_OFF)** | `INV-5`, `INV-2` | `code/backend/src/server.ts:74-94`, `shared/auth.ts:4` | `POST /api/v1/auth/login` issues signed `MERCHANT`/`MANAGER` Bearer tokens without password/PIN verification; default HMAC secret hardcoded |
| `AUD-CODE-008` | **HIGH** | **REMEDIATED (SIGNED_OFF)** | `INV-6`, `INV-7` | `sale.ts:448-494`, `app.ts:76-93`, `postgres_repo.ts:68-156`, `schema.sql:4-216` | In-memory pre-mutations lack rollback if `PostgresUnitOfWork` fails; seed IDs not UUIDs & `sales`/`sale_lines`/reads not persisted to Postgres |
| `AUD-CODE-009` | **MEDIUM** | **REMEDIATED (SIGNED_OFF)** | `INV-5`, `INV-1` | `server.ts:178-184`, `unified_camera_pos_screen.dart:49-54` | Nested `financialVouchers[].customerPhone` unmasked in `GET /api/v1/sales`; Flutter `_confirmAndPostSale()` sends hardcoded `'active-order'` ID |

### Detailed New Findings

#### `AUD-CODE-007` — Passwordless Token Minting on `POST /api/v1/auth/login` & Default Auth Secret
- **Severity:** `HIGH` | **Status:** `NEW` | **Invariants:** `INV-5`, `INV-2`
- **Location:** `code/backend/src/server.ts:74-94`, `code/backend/src/shared/auth.ts:4`
- **Evidence:** `POST /api/v1/auth/login` validates only that `userId` is non-empty and `role` is one of `CASHIER | MANAGER | MERCHANT` (and for `CASHIER`, membership existence), then mints a valid HMAC Bearer token via `issueAuthToken(actor)` without checking any password, PIN, or client secret. `AUTH_SECRET` also falls back to `'dev-eimps-auth-hmac-secret-local-ha'` (`auth.ts:4`).
- **Impact:** Any reachable client can obtain a privileged `MERCHANT` token for `'merchant-1'` without credentials, bypassing RBAC separation (`INV-5`).
- **Remediation:** Verify salted/hashed password or PIN credentials for Merchant/Manager/Cashier accounts during `/api/v1/auth/login`, fail closed if `EIMPS_AUTH_SECRET` is unset in non-dev/test environments, and add negative `401` invalid-credential tests.
- **Verification Criteria:** `POST /api/v1/auth/login` without a valid credential/PIN returns `401`; valid credentials issue a signed token.

#### `AUD-CODE-008` — Live PostgreSQL `schema.sql` Compatibility, Missing In-Memory Rollback & Read Split-Brain
- **Severity:** `HIGH` | **Status:** `NEW` | **Invariants:** `INV-6`, `INV-7`
- **Location:** `code/backend/src/sale/sale.ts:448-494`, `code/backend/src/app.ts:76-93`, `code/backend/src/infra/postgres_repo.ts:68-156`, `code/infra/postgres/schema.sql:4-216`
- **Evidence:**
  1. `SaleService.post()` mutates `this.inventory.deductFefo`, `this.vouchers.clearOrQueueOutage`, and `this.ledger.postSale` before calling `await this.pgUnitOfWork.postSaleAtomically(...)` (`sale.ts:448-494`); if Postgres throws (`INSUFFICIENT_STOCK`), memory stays mutated.
  2. `app.ts:76-93` seeds non-UUID strings (`'m-addis-01'`, `'shop-bole-01'`, `'item-coffee-500'`) against `UUID` columns in `schema.sql`, and `createOrder`/`addLine` do not persist `sales`/`sale_lines` before `postSaleAtomically` executes `INSERT INTO sales_vouchers (... sale_id REFERENCES sales(id))` and `UPDATE sales SET status = 'posted'`.
  3. List/read routes (`GET /api/v1/sales`, `/items`, `/cashiers`) still read only in-memory `Map` state.
- **Impact:** Running with live PostgreSQL fails UUID/FK checks or produces split-brain state across `api-1` and `api-2`.
- **Remediation:** Normalize seeded IDs to UUIDs, run Postgres repository writes/hydration for `sales`, `sale_lines`, `cashier_memberships`, and `items` (plus atomic rollback/order-safe execution in `SaleService.post()`), and verify against live PostgreSQL in Docker Compose.
- **Verification Criteria:** Live PostgreSQL integration test verifies `createOrder -> addLine -> postSaleAtomically -> GET /sales` across two `EimpsContext` instances sharing one DB.

#### `AUD-CODE-009` — Unmasked Nested `financialVouchers[].customerPhone` & Hardcoded `'active-order'` Mobile Sale ID
- **Severity:** `MEDIUM` | **Status:** `NEW` | **Invariants:** `INV-5`, `INV-1`
- **Location:** `code/backend/src/server.ts:178-184`, `code/mobile/eimps_mobile/lib/features/pos/unified_camera_pos_screen.dart:49-54`
- **Evidence:** `GET /api/v1/sales` spreads `...s`, leaving `s.financialVouchers[*].customerPhone` unmasked (`server.ts:178-184`). On mobile, `UnifiedCameraPosScreen._confirmAndPostSale()` calls `apiClient.confirmSale(saleId: 'active-order', ...)` without creating/binding a real server order ID.
- **Impact:** Nested voucher PII escapes phone masking on `/api/v1/sales`; mobile POS `Confirm & Post Sale` fails against live API with `SALE_NOT_FOUND`.
- **Remediation:** Map `s.financialVouchers` to mask `customerPhone` with `maskPhone()`, and propagate server-created `saleId` cleanly in `UnifiedCameraPosScreen` when `apiClient` is injected.
- **Verification Criteria:** `GET /api/v1/sales` asserts `financialVouchers[].customerPhone` contains `****`; Flutter widget test verifies `createOrder -> confirmSale` ID linkage.

---

## 7. Empirical Build & Test Output (Observed 2026-12-12)
- `cd code; docker compose config -q` -> **Exit `0`** (`COMPOSE_CONFIG_OK`; Docker daemon offline on host, live containers not started).
- `cd code/ocr-worker; python -m unittest discover -s tests -v` -> **`3/3` passed** (`1.075s`, `0` skipped).
- `cd code/backend; npm test` -> **`15/15` passed** across `3` suites (`e2e_fullstack.test.ts` (1), `eimps_ac.test.ts` (8), `eimps_infra.test.ts` (6); `1998.9146ms`, `0` failed, `0` skipped).
- `cd code/web-admin; npm run build` -> `tsc -b && vite build` **passed** (`29` modules transformed, built in `1.60s`).
- `cd code/mobile/eimps_mobile; flutter analyze; flutter test` -> **`No issues found!`** (`17.4s`) and **`4/4` tests passed** (`All tests passed!`).

---

## 8. Closed-Loop Handoff
- **`SO-TODO-001` (`AUD-CODE-001..006`):** Marked **`CLOSED`** in [agent-handoffs/audit/sign-off/INDEX.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/INDEX.md).
- **`AUD-TODO-004`:** Marked **`AUDITED`** in [agent-handoffs/audit/reports/INDEX.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/INDEX.md).
- **`SO-TODO-002` (`AUD-CODE-007..009`):** Remediated in [SIGN-OFF-CODE-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-12.md) and queued as **`AUD-TODO-005` (`TODO_VERIFY_SIGN_OFF`)** for `/audit`.
