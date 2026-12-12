---
name: domain-invariants-and-tdd
description: >-
  Use this skill whenever implementing or testing any domain entity, state machine,
  FEFO inventory deduction, double-entry ledger posting, or service class in EIMPS.
  Enforces 1-to-1 Acceptance Criteria alignment and zero-drift monetary/atomic invariants.
---

# Domain Invariants & Acceptance-Criteria TDD

Follow this workflow before writing or modifying any domain or service class.

## Steps

1. **Identify Slice & Acceptance Criteria**:
   - Locate your slice in [ITEM_SLICED_PLAN.md](../../../docs/ITEM_SLICED_PLAN.md).
   - Extract every `AC-<CLASS>-<NN>` row for the target classes in [CLASS_ACCEPTANCE_TESTS.md](../../../docs/CLASS_ACCEPTANCE_TESTS.md).
2. **Enforce Core Invariants**:
   - **Multi-Cashier Activation**: Enforce `CashierMembership.status == ACTIVE` before allowing order creation, camera capture, or sale posting; only `Merchant` activates/deactivates cashiers (audited).
   - **Money, Service Fees & Tips**: Represent all ETB prices, costs, VAT, `serviceFee`, `tipAmount`, and ledger amounts as integer minor units (`santim`, `BIGINT`) or exact `Decimal`/`NUMERIC(14,2)`. Never use binary `float`/`double`.
   - **State Machines**: Implement `Sale`/`Order` (`draft -> itemsRegistered -> awaitingPayment -> awaitingItems -> reconciled -> posted | cancelled`) and `PaymentRecord` (`captured -> parsed -> validated -> verified -> reconciled | flagged | rejected`) using the State pattern. Reject illegal transitions and prompt item registration if capture occurs with empty order lines.
   - **Atomic Two-Way Posting**: `SaleService.post()` MUST run in a single ACID transaction: lock `StockBatch` rows (`SELECT ... FOR UPDATE`), deduct via **FEFO** (earliest `expiryDate` first, nulls last), write two-way balanced `LedgerEntry` rows (`SUM(debit) == SUM(credit)` across `Sales`, `VAT`, `ServiceFeeRevenue`, `TipsPayable`, `COGS`, `Inventory`, plus contra reversals/tip payouts), write immutable `StockMovement` rows, and persist `idempotency_records`.
   - **Immutability**: Add DB triggers blocking `UPDATE`/`DELETE` on `ledger_entries`, `stock_movements`, and `audit_log`.
3. **Write Aligned Tests First**:
   - Name each test directly after its aligned test case in `CLASS_ACCEPTANCE_TESTS.md` and include the `AC-*` tag in the test docstring/comment.
   - Include concurrency tests (2 workers competing for 1 remaining unit) and idempotency retry tests.
4. **Verify**:
   - Run the unit + integration suite and confirm zero skipped or relaxed assertions.
