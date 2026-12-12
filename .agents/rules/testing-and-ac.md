---
description: Acceptance Criteria alignment and mandatory test verification rules for every domain and service class.
---

# Testing & Acceptance Criteria Alignment Rules

1. **Traceability Tagging**: Every test suite and test case MUST reference the exact `AC-<CLASS>-<NN>` identifier from `docs/CLASS_ACCEPTANCE_TESTS.md` in its test name or docstring/annotation.
2. **State Machine Exhaustiveness**: For `Sale` and `PaymentRecord`, test both **valid transitions** AND **forbidden transitions** (e.g., attempting to post a sale while payment is `flagged` or `captured` MUST throw an explicit domain state error).
3. **Boundary & Precision Testing**:
   - Test `Money` arithmetic with odd ETB values, 15% VAT rounding, zero, and tolerance boundaries (`diff == tolerance` vs `diff == tolerance + 0.01`).
   - Test FEFO batch selection across expired, expiring-today, and multi-batch split deductions.
4. **Zero-Trust & Fraud Cases**:
   - Every `ReceiptParser` test suite must cover valid, noisy OCR, Ethiopic/Latin mixed names, missing fields, and tampered amounts.
   - `ReceiptMerger` tests must verify QR-wins precedence and conflict flagging when QR amount/ref differs from OCR.
   - `DuplicateRule` and `ReceiptImage` tests must verify rejection on duplicate `transaction_ref`, identical `sha256`, and near-identical `perceptualHash` (Hamming distance `<= threshold`).
5. **Concurrency & Idempotency Tests**:
   - `SaleService.post()` MUST have an integration test firing concurrent requests with the same `idempotencyKey` (verifying 1 ledger/stock deduction) and concurrent sales competing for the last stock unit (verifying 1 succeeds, 1 fails cleanly without negative stock).
6. **No Fake Passes**: Never relax an assertion, mock out the unit under test, or skip failing AC tests to appear green.
