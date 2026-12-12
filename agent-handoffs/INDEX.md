# EIMPS — Agent Handoffs & Closed-Loop Governance Hub

Centralized engineering handoff, development planning, invariant auditing, remediation sign-off, and session continuity hub for the **Ethiopian Inventory, Mobile-Money Payment & MoR E-Invoice System (EIMPS)**.

---

## 1. Closed-Loop Coding Directives

| Directive | Skill | Purpose |
| :--- | :--- | :--- |
| **`development-workflow`** | `.agents/skills/development-workflow/SKILL.md` | 5-stage lifecycle: Audit check -> Plan -> Implement (`AC-*`) -> Queue `TODO_AUDIT` |
| **`/audit [scope]`** | `.agents/skills/audit/SKILL.md` | Context-free or scoped audit against the 7 EIMPS Invariants & `AC-*` tests; queues `TODO_SIGN_OFF` |
| **`/sign-off [scope]`** | `.agents/skills/sign-off/SKILL.md` | Remediates `TODO_SIGN_OFF` / `OPEN` findings, verifies tests, writes dossier, queues `TODO_VERIFY_SIGN_OFF` |
| **`/summarize`** | `.agents/skills/summarize/SKILL.md` | Writes concise, self-contained state to [session-handoff.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/session-handoff.md) |
| **`/resume`** | `.agents/skills/resume/SKILL.md` | Restores session context from `session-handoff.md` and resumes the top unfinished task |

---

## 2. Directory Structure & Fast Navigation

```text
agent-handoffs/
├── INDEX.md                 # This Master Hub
├── session-handoff.md       # Active cross-session coding handoff (/summarize & /resume)
├── plan/
│   ├── INDEX.md             # Development Plan Catalog & Template
│   └── PLAN-*.md            # Scoped feature implementation plans
└── audit/
    ├── master-audit.md      # 7-Invariant matrix, AC ledger, findings & regression watch
    ├── reports/
    │   ├── INDEX.md         # Audit TODO Queue (TODO_AUDIT / TODO_VERIFY_SIGN_OFF) & reports
    │   └── AUDIT-*.md
    └── sign-off/
        ├── INDEX.md         # Sign-Off TODO Queue (TODO_SIGN_OFF) & dossiers
        └── SIGN-OFF-*.md
```

---

## 3. The 7 Non-Negotiable EIMPS Invariants

1. **INV-1: Zero-Trust Client & Receipt/SMS Integrity** — Backend re-decodes QR, re-runs server OCR (graphical receipts + photographed SMS text messages -> `FinancialVoucher`), computes `sha256` + `perceptualHash`, and verifies `(destinationAccount, paidAt timestamp, amount)` + `transactionRef`, retaining `customerName` & `customerPhone`; conflicts set `ReceiptQrMismatch` / `flagged`.
2. **INV-2: Destination & Beneficiary Lockdown** — Shop receiving accounts resolve strictly from server-side `PaymentIntegrationConfig` / `Shop`, never client payloads; API secrets encrypted (AES-256-GCM).
3. **INV-3: Authority of Price, Money, Fees/Tips & Tax** — Server resolves `Item.price`, `serviceFee`, `tipAmount`, and date-effective `TaxRate`; all ETB amounts stored as integer `santim` (`BIGINT`) or `NUMERIC(14,2)` (zero floats).
4. **INV-4: Signed QR & Untrusted Input Isolation** — Verify `INV1|...` HMAC checksums; never auto-open QR URLs on clients; SSRF-guard backend lookups to allow-listed provider domains only.
5. **INV-5: Multi-Cashier Activation, RBAC & Audit Immutability** — Cashiers register to a specific Merchant (`PENDING_ACTIVATION`) and operate only when Merchant-activated (`ACTIVE`); enforce Cashier/Manager/Merchant boundaries and emit append-only `AuditRecord` on every privileged mutation.
6. **INV-6: Atomic Unit-of-Work & Two-Way Double-Entry Ledger** — `SaleService.post()` verifies registered order items (enforcing post-capture item prompt if empty), clears `SalesVoucher` (or audited `Outage Mode` `manualPending`), posts two-way balanced `LedgerEntry` rows ($\sum\text{Debits} = \sum\text{Credits} \neq 0$ across `Sales`, `VAT`, `ServiceFeeRevenue`, `TipsPayable`, `COGS`, `Inventory`, plus contra reversals/tip payouts), deducts FEFO `StockBatch`, and inserts `StockMovement` in one ACID transaction with `idempotencyKey`.
7. **INV-7: Localhost HA & Offline Resilience** — Stateless API replicas (`>=2`) behind L7 LB, PgBouncer + WAL Postgres, Redis AOF + `domain_outbox`, MinIO SSE, circuit breakers, and Drift offline queue.
