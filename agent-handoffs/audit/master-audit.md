# EIMPS — Master Audit Ledger

> **Status**: **`SO-TODO-001` & `SO-TODO-002` (`AUD-CODE-001..009`) CLOSED** ([AUDIT-VERIFICATION-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-VERIFICATION-2026-12-12.md) — **PASS**). **`0` open findings**; live Docker/PostgreSQL container runtime deferred pending Docker daemon on host.

---

## 1. Compliance Matrix: 7 Non-Negotiable EIMPS Invariants

| # | Invariant | Primary Scope | Current Status | Evidence / Spec Reference |
| :--- | :--- | :--- | :--- | :--- |
| **INV-1** | Zero-Trust Client & Receipt Integrity | `receipt`, `ocr`, `payment` | **ENFORCED** | `parseQrPayloadToReceiptFields()`, `ReceiptMerger`, & `OCR_WORKER_UNAVAILABLE` `flagged` fallback verified |
| **INV-2** | Destination & Beneficiary Lockdown | `payment-integrations`, `shop` | **ENFORCED** | `AuthService` PIN/password verification + fail-closed `EIMPS_AUTH_SECRET` + `DestinationRule` + `AES-256-GCM` verified |
| **INV-3** | Authority of Price, Money & Tax | `catalog`, `sale`, `tax` | **ENFORCED** | Integer `santim` (`Money`) and server catalog pricing verified in `eimps_ac.test.ts` |
| **INV-4** | Signed QR & Untrusted Input Isolation | `qr`, `payment-integrations` | **ENFORCED** | `ItemQrCode` HMAC, `QrRouter`, and audited `SSRF_BLOCKED` -> `FLAGGED` return verified |
| **INV-5** | RBAC Separation & Audit Immutability | `auth`, `audit`, `closing` | **ENFORCED** | Credentialed `/auth/login` + login `AuditRecord` + `sanitizeSaleDto()` nested `financialVouchers[].customerPhone` masking verified |
| **INV-6** | Atomic Unit-of-Work & Double-Entry | `sale`, `ledger`, `inventory`, `voucher` | **ENFORCED (MOCK DB)** | In-memory rollback in `SaleService.post()` + `toPgUuid()` + `sales`/`sale_lines` upserts in `PostgresUnitOfWork` verified |
| **INV-7** | Localhost HA & Offline Resilience | `infra`, `mobile`, `workers` | **PARTIAL (HOST DOCKER OFFLINE)** | `PostgresRepository` multi-replica sharing + `/health/ready` `SELECT 1` (`503`) verified with `SharedPgPool`; live container runtime pending host daemon |

---

## 2. Empirical Test Verification Ledger (Observed 2026-12-12)

| Stack | Command | Executed | Pass | Fail | Notes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Docker Compose | `docker compose config -q` | 1 | 1 | 0 | Daemon offline on host; YAML valid (`Exit 0`) |
| Python OCR Worker | `python -m unittest discover -s tests -v` | 3 | 3 | 0 | `test_ocr_worker.py` (`1.008s`) |
| Node Backend | `npm test` | 17 | 17 | 0 | `e2e_fullstack.test.ts` (1), `eimps_ac.test.ts` (8), `eimps_infra.test.ts` (8), `2553.5072ms` |
| React Web Admin | `npm run build` | 1 | 1 | 0 | `tsc -b && vite build` (`29` modules, `937ms`) |
| Flutter Mobile | `flutter analyze && flutter test` | 4 | 4 | 0 | `0` analyzer issues (`17.7s`); `eimps_mobile_test.dart` (`4/4`) |

---

## 3. Audit History

| Audit ID | Date | Scope | Verdict | Report |
| :--- | :---: | :--- | :--- | :--- |
| `AUDIT-CODE-2026-12-11` | 2026-12-11 | `AUD-TODO-001..003` (`code/`) | **CONDITIONAL PASS** (6 findings) | [AUDIT-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-CODE-2026-12-11.md) |
| `SIGN-OFF-CODE-2026-12-11` | 2026-12-11 | `SO-TODO-001` (`AUD-CODE-001..006`) | **PARTIAL SIGN-OFF** (Queued `AUD-TODO-004`) | [SIGN-OFF-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-11.md) |
| `AUDIT-SIGNOFF-2026-12-12` | 2026-12-12 | `AUD-TODO-004` (`SO-TODO-001` verify) | **CONDITIONAL PASS** (`SO-TODO-001` **CLOSED**; 3 new findings -> `SO-TODO-002`) | [AUDIT-SIGNOFF-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-SIGNOFF-2026-12-12.md) |
| `SIGN-OFF-CODE-2026-12-12` | 2026-12-12 | `SO-TODO-002` (`AUD-CODE-007..009`) | **PARTIAL SIGN-OFF** (Queued `AUD-TODO-005`) | [SIGN-OFF-CODE-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-12.md) |
| `AUDIT-VERIFICATION-2026-12-12` | 2026-12-12 | `AUD-TODO-005` (`SO-TODO-002` verify) | **PASS** (`SO-TODO-002` **CLOSED**; `0` open findings) | [AUDIT-VERIFICATION-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-VERIFICATION-2026-12-12.md) |

---

## 4. Findings Register (`SO-TODO-001` & `SO-TODO-002` CLOSED)

| ID | Severity | Status | Invariant | Summary |
| :--- | :--- | :--- | :--- | :--- |
| `AUD-CODE-001` | CRITICAL | **RESOLVED (`CLOSED`)** | `INV-5`, `INV-2` | Signed Bearer auth (`shared/auth.ts`, `/api/v1/auth/login`) replacing spoofable `X-Actor-*` headers |
| `AUD-CODE-002` | CRITICAL | **RESOLVED (`CLOSED`)** | `INV-6`, `INV-7` | `pgPool` readiness `SELECT 1` (`503` on error) & `PostgresUnitOfWork` wired into `SaleService.post()` |
| `AUD-CODE-003` | HIGH | **RESOLVED (`CLOSED`)** | `INV-1`, `INV-5` | `parseQrPayloadToReceiptFields()` cross-check in `/receipt` + `maskPhone()` on cashier/sale DTOs |
| `AUD-CODE-004` | HIGH | **RESOLVED (`CLOSED`)** | `INV-5`, `INV-6` | RBAC + `AuditRecord` on `/vouchers/sync`, `/vouchers/:id/cancel`, `/ledger/tip-payouts`, `/audit`, & `/reports/receipt-exceptions` |
| `AUD-CODE-005` | MEDIUM | **RESOLVED (`CLOSED`)** | `INV-4`, `INV-7` | Graceful `flagged` fallback (`OCR_WORKER_UNAVAILABLE` & `SSRF_BLOCKED` + `AuditRecord`) |
| `AUD-CODE-006` | MEDIUM | **RESOLVED (`CLOSED`)** | `INV-1`, `INV-7` | `UnifiedCameraPosScreen` wired to `EimpsApiClient` + `web-admin` Exceptions modal & Save Channel UI |
| `AUD-CODE-007` | HIGH | **RESOLVED (`CLOSED`)** | `INV-5`, `INV-2` | `AuthService` `scrypt` login credential verification + fail-closed `EIMPS_AUTH_SECRET` + Web Admin PIN login form |
| `AUD-CODE-008` | HIGH | **RESOLVED (`CLOSED`)** | `INV-6`, `INV-7` | In-memory pre-mutation rollback in `SaleService.post()` + `toPgUuid()` + `sales`/`sale_lines` upserts + `PostgresRepository` multi-replica sharing |
| `AUD-CODE-009` | MEDIUM | **RESOLVED (`CLOSED`)** | `INV-5`, `INV-1` | `sanitizeSaleDto()` nested `financialVouchers[].customerPhone` masking + `UnifiedCameraPosScreen` live server `saleId` flow |

---

## 5. Regression Watch (Mandatory Guards for Every Audit)
- Never allow `PENDING_ACTIVATION` or `DEACTIVATED` Cashiers to create orders, capture receipts, or post sales (`AC-CSH-01..02`).
- Never skip prompting for order item registration when a receipt/SMS image is captured on an order with zero lines (`AC-SALE-05`).
- Never accept `unitPrice`, `destinationAccount`, or `allowListedHost` from cashier/POS request payloads.
- Never auto-open or WebView-load raw QR URLs on Flutter clients.
- Never ship or consume a new/modified Web UI component without wrapping it in `ComponentErrorBoundary` or `withErrorBoundary` (`AGENTS.md §2.7`).
- Never allow `float`/`double` types for ETB money, VAT, service fees, tips, or ledger amounts.
- Never omit `(destinationAccount, paidAt timestamp, amount)` verification or drop `customerName`/`customerPhone` metadata; mask sensitive numbers in list endpoints.
- Never skip `AuditRecord` emission on cashier activation/deactivation, price edits, stock adjustments, manual payment approvals, day close/reopen, or integration secret changes.
