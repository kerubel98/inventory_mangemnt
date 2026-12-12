# Sign-Off Dossier: EIMPS Full Codebase Hardening (`SO-TODO-001`)

## 1. Sign-Off Metadata
- **Sign-Off ID:** `SIGN-OFF-CODE-2026-12-11`
- **Date:** `2026-12-11`
- **Audit Report Addressed:** [AUDIT-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-CODE-2026-12-11.md) (`SO-TODO-001`)
- **Scope:** `code/backend/`, `code/web-admin/`, `code/mobile/eimps_mobile/`, `code/ocr-worker/`, `code/docker-compose.yml`
- **Governing Standards:** 7 EIMPS Non-Negotiable Invariants (`INV-1`..`INV-7`), [AGENTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/AGENTS.md), [CLASS_ACCEPTANCE_TESTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md)

## 2. Sign-Off Verdict
- **Verdict:** **PARTIAL SIGN-OFF (REMEDIATED & VERIFIED IN AUTOMATED SUITES; LIVE CONTAINER RUNTIME DEFERRED — QUEUED AS `AUD-TODO-004` FOR `/audit`)**
- **Rationale:** All 6 findings (`AUD-CODE-001` through `AUD-CODE-006`) have been remediated in source code with targeted negative and positive regression tests passing (`15/15` Node backend tests, `3/3` Python OCR worker tests, `tsc -b && vite build`, `0` Flutter analyzer issues and `4/4` Flutter widget/unit tests, `docker compose config -q` valid). A `FULL SIGN-OFF` is withheld until `/audit` verifies `AUD-TODO-004` and Docker/PostgreSQL runtime container startup is exercised on a host with a running Docker daemon.

---

## 3. Finding-by-Finding Remediation & Evidence Matrix

| Finding ID | Severity | Status | Remediated Files | Negative & Positive Verification Evidence |
| :--- | :---: | :---: | :--- | :--- |
| **`AUD-CODE-001`** | CRITICAL | **REMEDIATED** | `code/backend/src/shared/auth.ts`, `code/backend/src/server.ts`, `code/web-admin/src/App.tsx`, `code/mobile/eimps_mobile/lib/core/network/eimps_api_client.dart` | Replaced caller-trusted `X-Actor-*` identity fallback with HMAC-SHA256 signed Bearer tokens (`issueAuthToken()`, `verifyBearerHeader()` via `POST /api/v1/auth/login`). `e2e_fullstack.test.ts` & `eimps_ac.test.ts` verify `401` on missing/spoofed auth and unknown cashier login, plus end-to-end Bearer checkout. |
| **`AUD-CODE-002`** | CRITICAL | **REMEDIATED** | `code/backend/src/app.ts`, `code/backend/src/sale/sale.ts`, `code/backend/src/server.ts` | Wired `pgPool` injection into `createEimpsContext()` and `PostgresUnitOfWork` into `SaleService.post()`, and wired `SELECT 1` check into `GET /health/ready` (`503 DB_UNAVAILABLE` on DB error). Verified in `eimps_infra.test.ts` using `MockPgClient` (`BEGIN` -> `COMMIT`, and `503` readiness probe on connection refusal). |
| **`AUD-CODE-003`** | HIGH | **REMEDIATED** | `code/backend/src/payment/parsers.ts`, `code/backend/src/sale/sale.ts`, `code/backend/src/server.ts` | Added `parseQrPayloadToReceiptFields()` (`TB_RCPT\|...`, `CBE_RCPT\|...`) and wired it into `SaleService.captureReceiptOrSms()` before `ReceiptMerger.merge()`; stored `effectiveOcrText` on `FinancialVoucher.rawText`; applied `maskPhone()` to `/cashiers/register`, `GET /merchants/:id/cashiers`, `/activate\|deactivate`, and `GET /sales`. Verified via `ReceiptQrMismatch` (`flagged`) and masked phone assertions in `eimps_ac.test.ts` & `e2e_fullstack.test.ts`. |
| **`AUD-CODE-004`** | HIGH | **REMEDIATED** | `code/backend/src/server.ts` | Added `assertRole(actor, ['MERCHANT', 'MANAGER'])` and immutable `AuditRecord` appends on `POST /api/v1/vouchers/sync`, `POST /api/v1/vouchers/:id/cancel`, and `POST /api/v1/ledger/tip-payouts`; restricted `GET /api/v1/audit`; added `GET /api/v1/reports/receipt-exceptions` (`MERCHANT`/`MANAGER` only). Verified `403` for `CASHIER` and `200` + `AuditRecord` for `MERCHANT` in `eimps_ac.test.ts`. |
| **`AUD-CODE-005`** | MEDIUM | **REMEDIATED** | `code/backend/src/sale/sale.ts`, `code/backend/src/payment/integrations.ts` | Wrapped `ocrWorker.processReceipt()` in `try/catch` (preserving HTTP `422` for `SECURITY_QUARANTINE`, degrading transport outage to `PaymentStatus.flagged` with `OCR_WORKER_UNAVAILABLE`); wrapped `assertAllowListedExternalUrl()` in `PaymentVerifierRegistry.verify()` to write an `SSRF_BLOCKED` `AuditRecord` and return `{ verified: false, status: 'FLAGGED', channelUsed: 'MANUAL_FALLBACK', reason: 'SSRF_BLOCKED' }`. Verified in `eimps_infra.test.ts` and `eimps_ac.test.ts`. |
| **`AUD-CODE-006`** | MEDIUM | **REMEDIATED** | `code/mobile/eimps_mobile/lib/main.dart`, `code/mobile/eimps_mobile/lib/features/pos/unified_camera_pos_screen.dart`, `code/web-admin/src/App.tsx` | Wired optional `EimpsApiClient` through `EimpsMobileApp` into `UnifiedCameraPosScreen` with `'Confirm & Post Sale'` invoking `confirmSale()`; added `Exceptions (N)` modal (`GET /api/v1/reports/receipt-exceptions`) and `Save Channel` config update form (`PUT /api/v1/shops/shop-bole-01/payment-integrations/:provider`) with Bearer `ensureToken()` in `web-admin/src/App.tsx`. Verified via Flutter widget test (`eimps_mobile_test.dart`) and Vite production build (`npm run build`). |

---

## 4. Observed Empirical Verification (Run After Final Code & Test Edits)

| Stack | Exact Command Executed | Result | Pass / Total | Duration / Notes |
| :--- | :--- | :---: | :---: | :--- |
| **Docker Compose** | `cd code; docker compose config -q` | **PASS** | Exit `0` | `COMPOSE_CONFIG_OK` (YAML syntax/schema valid; daemon not started on host) |
| **Python OCR Worker** | `cd code/ocr-worker; python -m unittest discover -s tests -v` | **PASS** | `3 / 3` | `0.828s`, `0` skipped |
| **Node.js Backend + Live E2E** | `cd code/backend; npm test` | **PASS** | `15 / 15` | `3` suites (`e2e_fullstack.test.ts`, `eimps_ac.test.ts`, `eimps_infra.test.ts`), `1727.6859ms`, `0` failed, `0` skipped |
| **React Web Admin** | `cd code/web-admin; npm run build` | **PASS** | `tsc -b && vite build` | `29 modules transformed`, built in `1.72s` (`dist/` emitted cleanly) |
| **Flutter Mobile POS** | `cd code/mobile/eimps_mobile; flutter analyze; flutter test` | **PASS** | `0` issues / `4 / 4` tests | `flutter analyze` clean (`20.7s`), `All tests passed!` |

---

## 5. Residual Risks & Conditions for Full Closure
1. **Docker Daemon & Live PostgreSQL Execution:** Docker Desktop daemon was not running on the host during `/sign-off`; `PostgresUnitOfWork` and `/health/ready` DB checks are verified against `PgPoolLike` (`MockPgClient` / failing pool mock) rather than a live PostgreSQL container (`schema.sql`).
2. **Remaining In-Memory Collections Alongside `pgUnitOfWork`:** In `SaleService`, reads/lists still use the in-memory `Map` stores unless a Postgres-backed repository layer is hydrated on boot; multi-replica HA deployment (`api-1` + `api-2`) requires booting with `DATABASE_URL` and verifying cross-instance DB reads when Docker containers run.
3. **React Web Admin UI Rendering:** Verified via `tsc -b && vite build`; interactive browser click-through against the live API was not executed via headless browser in this sign-off run.

---

## 6. Closed-Loop Handoff
- `agent-handoffs/audit/sign-off/INDEX.md`: `SO-TODO-001` marked **`SIGNED_OFF`**.
- `agent-handoffs/audit/reports/INDEX.md`: Queued **`AUD-TODO-004` (`TODO_VERIFY_SIGN_OFF`)** for independent `/audit` verification.
