---
name: code-audit
description: >-
  Core methodology for EIMPS scoped code audits, sign-off verification, evidence-based
  finding documentation, master audit register maintenance, and remediation sign-off dossiers.
---

# EIMPS Code Audit & Sign-Off Methodology

This skill defines the authoritative structure and lifecycle for auditing and signing off on EIMPS code sessions.

## Documentation Locations
All audit artifacts live under `agent-handoffs/audit/`:
- `agent-handoffs/audit/master-audit.md` — authoritative finding ledger, 7-invariant matrix, regression watch, and history.
- `agent-handoffs/audit/reports/INDEX.md` — `## Audit TODO Queue` (`TODO_AUDIT`, `TODO_VERIFY_SIGN_OFF`) + published report catalog.
- `agent-handoffs/audit/reports/AUDIT-<SCOPE>-<YYYY-MM-DD>.md` — point-in-time audit reports.
- `agent-handoffs/audit/sign-off/INDEX.md` — `## Sign-Off TODO Queue` (`TODO_SIGN_OFF`, `SIGNED_OFF`, `CLOSED`).
- `agent-handoffs/audit/sign-off/SIGN-OFF-<SCOPE>-<YYYY-MM-DD>.md` — remediation verification dossiers.

---

## Commands Covered
1. **`/audit [scope]`**: Discovers `TODO_VERIFY_SIGN_OFF` and `TODO_AUDIT` items (plus `git status` & latest `PLAN-*.md`), audits against the 7 EIMPS Invariants and `AC-*` matrix, runs affected tests, writes `AUDIT-*.md`, updates `reports/INDEX.md`, writes `TODO_SIGN_OFF` rows to `sign-off/INDEX.md`, and updates `master-audit.md`. Never edits source code during an audit.
2. **`/sign-off`**: Reads `sign-off/INDEX.md` (`TODO_SIGN_OFF`) and `master-audit.md`, implements safe fixes for open/partial/regression findings (even if no files changed since the audit — no-change guard override), runs affected tests, writes `SIGN-OFF-<SCOPE>-<YYYY-MM-DD>.md`, marks rows `SIGNED_OFF`, and adds `TODO_VERIFY_SIGN_OFF` back to `reports/INDEX.md`.
3. **`/audit status`**: Reads `master-audit.md` and `INDEX.md` files to summarize open findings, severities, pending sign-offs, regressions, and next actions without running a new audit.
4. **`/audit verify`**: Re-verifies existing fixes against current code/tests without editing source code.

---

## Finding Lifecycle & Severity
- **Statuses**: `NEW`, `OPEN`, `REGRESSION`, `PARTIALLY RESOLVED`, `RESOLVED`, `ACCEPTED RISK`, `NOT REPRODUCED`, `DEFERRED`, `BLOCKED`.
- **Severities**: `CRITICAL` (data/money loss, negative stock, unverified payment posting, SSRF/auth bypass), `HIGH` (invariant gap, missing AC test, RBAC leak), `MEDIUM` (edge-case defect, missing HA timeout), `LOW` (minor UX/hygiene), `INFO`.
- **Stable IDs**: `AUD-<SCOPE>-###` (never renumber or delete historical findings).

## Mandatory Report Sections (`AUDIT-<SCOPE>-<YYYY-MM-DD>.md`)
1. Audit Metadata & Scope (linked `PLAN-*.md` and `TODO_AUDIT` ID)
2. Executive Summary & Verdict (`PASS`, `CONDITIONAL PASS`, `FAIL`)
3. Previous Audit & Sign-Off Verification (`TODO_VERIFY_SIGN_OFF`)
4. Files / Modules / Endpoints Examined
5. 7-Invariant & `AC-*` Coverage Matrix
6. Findings Summary Table & Detailed Findings (ID, Severity, Status, File:Line, Evidence, Impact, Remediation, Aligned `AC-*` Verification)
7. Empirical Build & Test Output (exact commands and counts)
8. Prioritized Remediation Plan & Sign-Off Queue Handoff

## Audit Quality Rules
- Evidence before conclusions; cite exact `file:line` and command outputs.
- Never fabricate test results, file paths, or human sign-offs.
- Never expose credentials, encrypted keys, raw payer account numbers, or customer PII in audit reports.
- Never mark a finding `RESOLVED` without re-running the relevant build and `AC-*` tests.
