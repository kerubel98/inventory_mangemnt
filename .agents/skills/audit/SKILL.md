---
name: audit
description: >-
  Conducts a scoped, evidence-based architectural, security, and Acceptance Criteria
  audit of EIMPS implementations against the 7 EIMPS invariants and CLASS_ACCEPTANCE_TESTS.md.
  Trigger whenever the user types /audit or asks to audit recent session work.
---

# /audit Directive (EIMPS)

When the user types `/audit` (or `/audit [scope]`), execute a rigorous audit using `.agents/skills/code-audit/SKILL.md`.

## Objective
Verify recent or targeted EIMPS implementations against the **7 EIMPS Non-Negotiable Invariants**, `AC-<CLASS>-<NN>` acceptance tests, Localhost HA readiness, and MoR 1142/2026 compliance, updating `agent-handoffs/audit/reports/` and `agent-handoffs/audit/master-audit.md`.

## Context-Free Scope Discovery (When `[scope]` is omitted)
Do NOT ask the user what to audit. Automatically discover scope:
1. **Check Audit TODO Queue**: Read `agent-handoffs/audit/reports/INDEX.md` (`## Audit TODO Queue`) for any `TODO_VERIFY_SIGN_OFF` and `TODO_AUDIT` rows.
2. **Read Latest Plan**: Inspect `agent-handoffs/plan/INDEX.md` and the newest `agent-handoffs/plan/PLAN-*.md` to extract target modules, endpoints, `AC-*` IDs, and declared invariants.
3. **Inspect Session Diffs**: Check `git status --porcelain` and modified files across backend, `web-admin/`, `mobile/`, `infra/`, and `tests/`.
4. **Correlate History**: Cross-reference `agent-handoffs/audit/master-audit.md` and `agent-handoffs/audit/sign-off/INDEX.md`.

## Execution Steps
1. Process `TODO_VERIFY_SIGN_OFF` rows first (verify fixes + tests, close if verified, reopen if incomplete).
2. Inspect all `TODO_AUDIT` rows and uncommitted/recent session implementations against:
   - **INV-1**: Zero-Trust Client & Receipt Integrity (server re-OCR, QR+OCR merger, SHA-256/pHash)
   - **INV-2**: Destination & Beneficiary Lockdown (server `PaymentIntegrationConfig`, encrypted secrets)
   - **INV-3**: Authority of Price, Money (`santim`/Decimal) & Dated Tax Config
   - **INV-4**: Signed QR & Untrusted Input Isolation (HMAC, no client URL auto-open, SSRF guard)
   - **INV-5**: RBAC Separation & Append-Only `AuditRecord`
   - **INV-6**: Atomic Unit-of-Work (`SaleService.post()`), Double-Entry Balance, FEFO & MoR Voucher Clearance/Outage Mode
   - **INV-7**: Localhost HA & Offline Resilience (stateless API, PgBouncer, MinIO SSE, circuit breakers, Drift queue, and mandatory `ComponentErrorBoundary` / `withErrorBoundary` isolation on every new or used Web UI component)
3. Execute actual build, static analysis, and `AC-*` test suites for affected stacks (never fabricate results).
4. Assign stable IDs (`AUD-<SCOPE>-###`) and severities (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `INFO`).
5. Write `agent-handoffs/audit/reports/AUDIT-<SCOPE>-<YYYY-MM-DD>.md`, update `agent-handoffs/audit/reports/INDEX.md`, queue `TODO_SIGN_OFF` items in `agent-handoffs/audit/sign-off/INDEX.md` for any new/open findings, and update `agent-handoffs/audit/master-audit.md`.
6. **Do not modify application source code during `/audit`** unless explicitly asked; conclude with finding counts, major risks, report path, and recommend `/sign-off` if gaps exist.
