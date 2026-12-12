---
name: mor-einvoice-compliance
description: >-
  Use this skill when implementing Ethiopia Ministry of Revenue (MoR) Directive
  No. 1142/2026 electronic sales vouchers, EInvoiceGateway adapters, Outage Mode
  sync, date-effective VAT/tax rules, or Tax Documentation Packs.
---

# MoR Electronic Sales Voucher & Tax Compliance

Follow Section 30 of the OOD specification and [PROJECT_SPEC.md](../../../docs/PROJECT_SPEC.md).

## Steps

1. **Gateway Abstraction (`EInvoiceGateway`)**:
   - Implement behind the Adapter interface: `SandboxAdapter` (dev/tests), `MorCloudSalesRegisterAdapter`, `AccreditedProviderAdapter`, and `SelfAccreditedAdapter`.
   - Store per-merchant gateway credentials encrypted; never hardcode provider URLs or secrets.
2. **Sequential Clearance & Atomic Posting**:
   - Assign gap-free sequential `voucherNo` per `shop_id`.
   - Clear `SalesVoucher` before finalizing `SaleService.post()`, storing `irn`, `rrn`, `qrPayload`, and `signature`.
   - Cancellations/returns MUST create linked credit notes (`POST /vouchers/{id}/cancel`) and never mutate or delete cleared vouchers.
3. **Outage Mode & Sync Worker**:
   - When `EInvoiceGateway` is unreachable or circuit-open, allow cashier Outage Mode (`isManual=true`, `status=manualPending`, `manualBookNo` required).
   - Post ledger and FEFO stock immediately so inventory stays accurate; queue to `VoucherSyncWorker` (`POST /vouchers/sync`) for sequential clearance on recovery.
   - Block `DailyClosing` lock while `manualPending` vouchers exist unless Manager overrides with an audited reason.
4. **Dated Tax Configuration & Period Lock**:
   - Read VAT (`15%` standard, zero-rated, exempt) from date-effective `TaxRate` tables using `sale.createdAt`.
   - Enforce `TaxPeriod` locks so signed-off VAT/Income/Turnover reports and documentation packs cannot be retroactively altered.
5. **Verify**:
   - Run all `AC-MOR-*` and `AC-TAX-*` tests including simulated MoR outage recovery and credit-note VAT netting.
