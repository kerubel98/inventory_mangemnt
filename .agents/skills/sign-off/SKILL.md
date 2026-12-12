---
name: sign-off
description: >-
  Executes remediation for open audit findings in agent-handoffs/audit/sign-off/INDEX.md
  and master-audit.md, verifies fixes with AC-* tests, writes a formal SIGN-OFF dossier,
  and queues TODO_VERIFY_SIGN_OFF for /audit closure. Trigger when user types /sign-off.
---

# /sign-off Directive (EIMPS)

When the user types `/sign-off` (or `/sign-off [scope]`), remediate outstanding audit findings using `.agents/skills/code-audit/SKILL.md` and verify every fix empirically.

## Objective
Resolve `TODO_SIGN_OFF`, `OPEN`, `PARTIALLY RESOLVED`, and `REGRESSION` findings in priority order (`CRITICAL` -> `HIGH` -> `MEDIUM` -> `LOW`), verify with `AC-*` tests, and produce a closed-loop sign-off dossier.

## Execution Steps
1. Read `agent-handoffs/audit/sign-off/INDEX.md` (`## Sign-Off TODO Queue`) and `agent-handoffs/audit/master-audit.md`.
2. Read the linked `AUDIT-*.md` report(s) for each `TODO_SIGN_OFF` row.
3. **No-Change Guard Override**: Even if no source files changed since the last `/audit`, do NOT treat `/sign-off` as a no-op — proceed to remediate the open findings.
4. Implement clean, minimal, invariant-compliant fixes starting with `CRITICAL` and `HIGH` findings. Add or strengthen `AC-*` tests in `CLASS_ACCEPTANCE_TESTS.md` for every fixed defect.
5. Run empirical builds, linters/analyzers, and test suites across all affected stacks (`backend`, `web-admin`, `mobile`, `docker compose` HA checks if applicable).
6. Author `agent-handoffs/audit/sign-off/SIGN-OFF-<SCOPE>-<YYYY-MM-DD>.md` documenting:
   - Sign-off metadata & originating audit IDs
   - Findings addressed (`AUD-*`) and exact code changes (`file:line`)
   - Exact verification commands and observed pass/fail counts
   - Remaining unresolved findings & residual risks
   - Conclusion: `FULL SIGN-OFF`, `PARTIAL SIGN-OFF`, or `NO SIGN-OFF`
7. Update `agent-handoffs/audit/sign-off/INDEX.md` marking addressed `TODO_SIGN_OFF` rows as `SIGNED_OFF`.
8. Write a `TODO_VERIFY_SIGN_OFF` row back into `agent-handoffs/audit/reports/INDEX.md` (`## Audit TODO Queue`) pointing to the new `SIGN-OFF-*.md` file.
9. Update the originating `AUDIT-*.md` report and `agent-handoffs/audit/master-audit.md` without erasing history.
10. Report fixes completed, verification results, remaining findings, modified files, and recommend running `/audit` to verify and close.
