# Audit Sign-Off Directory

## Sign-Off TODO Queue (Closed-Loop Handoff)

- **`/audit`** writes `TODO_SIGN_OFF` rows here whenever findings require remediation.
- **`/sign-off`** implements fixes for all `TODO_SIGN_OFF` rows (even if no code changed since the last audit), verifies with `AC-*` tests, writes `SIGN-OFF-<SCOPE>-<YYYY-MM-DD>.md`, marks rows `SIGNED_OFF`, and queues `TODO_VERIFY_SIGN_OFF` in `agent-handoffs/audit/reports/INDEX.md`.
- **`/audit`** marks verified items `CLOSED`.

| Sign-Off TODO ID | Findings | Remediation Direction | Audit Report Reference | Status |
| :--- | :--- | :--- | :--- | :---: |
| `SO-TODO-001` | `AUD-CODE-001..006` | Enforce signed Bearer token auth replacing `X-Actor-*` spoofing (`AUD-CODE-001`); wire `PostgresUnitOfWork` & `pgPool` healthcheck into `SaleService.post()` & `/health/ready` (`AUD-CODE-002`); decode `qrRaw` -> `qrFields` over HTTP `/receipt` + mask PII on list GETs (`AUD-CODE-003`); add RBAC & `AuditRecord` on voucher cancel/sync & tip-payout + `/reports/receipt-exceptions` (`AUD-CODE-004`); catch OCR/SSRF failures to `flagged` (`AUD-CODE-005`); wire `EimpsApiClient` in `UnifiedCameraPosScreen` + `web-admin` config/exception UI (`AUD-CODE-006`). | [AUDIT-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-CODE-2026-12-11.md) | **CLOSED** ([AUDIT-SIGNOFF-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-SIGNOFF-2026-12-12.md)) |
| `SO-TODO-002` | `AUD-CODE-007..009` | Require credential/PIN verification on `POST /api/v1/auth/login` & fail-closed `EIMPS_AUTH_SECRET` (`AUD-CODE-007`); align seed UUIDs, persist `sales`/`sale_lines` & reads to Postgres, and rollback in-memory state if `PostgresUnitOfWork` fails (`AUD-CODE-008`); mask `financialVouchers[].customerPhone` in `GET /api/v1/sales` and propagate live `saleId` in `UnifiedCameraPosScreen` (`AUD-CODE-009`). | [AUDIT-SIGNOFF-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-SIGNOFF-2026-12-12.md) | **CLOSED** ([AUDIT-VERIFICATION-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/reports/AUDIT-VERIFICATION-2026-12-12.md)) |

---

## Available Sign-Off Dossiers
- [SIGN-OFF-CODE-2026-12-11.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-11.md) — **PARTIAL SIGN-OFF** (`AUD-CODE-001..006` remediated & verified in automated suites; queued `AUD-TODO-004`, now **CLOSED**)
- [SIGN-OFF-CODE-2026-12-12.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/audit/sign-off/SIGN-OFF-CODE-2026-12-12.md) — **PARTIAL SIGN-OFF** (`AUD-CODE-007..009` remediated & verified in automated suites; queued `AUD-TODO-005`, now **CLOSED**)
