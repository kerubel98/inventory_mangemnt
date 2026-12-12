---
name: summarize
description: >-
  Creates or updates a concise, self-contained session handoff document at
  agent-handoffs/session-handoff.md capturing progress, EIMPS decisions, AC test status,
  audit queue state, and exact continuation steps. Trigger when user types /summarize.
---

# /summarize Directive (EIMPS)

When the user types `/summarize` (or asks to summarize/handoff the coding session), create or update `agent-handoffs/session-handoff.md` so a fresh agent conversation can resume immediately without re-investigating the repository.

## Instructions
1. Review the current session's goal, slice (`Slice 0–8`), modified files, and active plan in `agent-handoffs/plan/INDEX.md`.
2. Verify actual file/test/audit state against the workspace (never mark a slice or `AC-*` test passing unless actually observed).
3. Write or overwrite `agent-handoffs/session-handoff.md` (do NOT modify application code just to summarize).
4. Include `## Audit & Plan Queue State` so the next session knows whether `TODO_AUDIT` or `TODO_SIGN_OFF` items are waiting.
5. Keep it concise, bulleted, and self-contained; label anything unverified explicitly as `UNVERIFIED`.

## Required Markdown Structure

```markdown
# EIMPS Session Handoff

## 1. Current Task & Active Slice
- Active Slice / Plan ID and objective.

## 2. Progress
- Completed work
- Partially completed work
- Not yet started

## 3. Technical Decisions & Invariants Preserved
- Decisions across EIMPS 7 Invariants, Color Formula, Localhost HA, and MoR compliance.

## 4. Files Involved
- Modified / Created files (with brief role)
- Inspected-only files

## 5. Current State & Audit Queue
- Active `PLAN-*`, `TODO_AUDIT`, `TODO_SIGN_OFF`, or `TODO_VERIFY_SIGN_OFF` IDs.

## 6. Issues & Blockers
- Errors, open questions, or "None identified."

## 7. Next Steps (Prioritized)
- Actionable checklist.

## 8. Verification Status
- Commands/tests actually executed vs not yet run.

## 9. Continuation Instructions
- Exact first file(s) to open and what to avoid repeating.
```

After saving, confirm the file path (`agent-handoffs/session-handoff.md`) and give a brief summary.
