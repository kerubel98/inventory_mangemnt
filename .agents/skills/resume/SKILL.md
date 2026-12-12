---
name: resume
description: >-
  Resumes coding work cleanly from agent-handoffs/session-handoff.md, verifies current
  repo and audit-queue state, and continues from the highest-priority unfinished step.
  Trigger whenever the user types /resume or asks to resume the previous session.
---

# /resume Directive (EIMPS)

When the user types `/resume`, restore context from `agent-handoffs/session-handoff.md` and continue execution efficiently.

## Instructions
1. Read `agent-handoffs/session-handoff.md` first.
2. Also glance at `agent-handoffs/audit/reports/INDEX.md` (`## Audit TODO Queue`) and `agent-handoffs/audit/sign-off/INDEX.md` (`## Sign-Off TODO Queue`) if the handoff references pending audit/sign-off tasks.
3. Inspect only the specific files needed to confirm current workspace state; do NOT scan the entire repository.
4. Trust verified current files/tests over stale handoff text if conflicts exist, and refresh `session-handoff.md` if needed.
5. Respect all EIMPS governance (`AGENTS.md`), the 7 Invariants, active Slice gates, and the 6-color design system.
6. Continue directly from the highest-priority unfinished step (do not stop after summarizing unless blocked or a genuine user decision is needed).
7. Update `agent-handoffs/session-handoff.md` when meaningful progress is completed.

## If Handoff Is Missing
If `agent-handoffs/session-handoff.md` does not exist, do NOT invent prior work; check `agent-handoffs/plan/INDEX.md` and `agent-handoffs/audit/master-audit.md` or ask the user which slice/task to start.

## Response Behavior
Briefly state:
- What task/slice is being resumed
- Where the previous session stopped
- What step you are executing next
Then proceed immediately with the work.
