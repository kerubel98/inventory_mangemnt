# Development Plan: Full Production Wiring & End-to-End Lifecycle (`Slice 0`–`Slice 7`)

**Plan ID:** `PLAN-FULL-E2E-WIRING-2026-12-10`  
**Date:** 2026-12-10  
**Status:** `COMPLETED`  
**Target Modules:** `code/backend/`, `code/web-admin/`, `code/mobile/eimps_mobile/`  
**Governing EIMPS Invariants:** `INV-1` through `INV-7`

## 1. Objective
Wire the full production execution path across all modules:
1. Install `pg` in `code/backend/` and support real PostgreSQL pool connections (`DATABASE_URL`) + `OcrWorkerClient` live invocation from `SaleService.captureReceiptOrSms()` when `OCR_WORKER_URL` is configured.
2. Expose complete REST endpoints in `code/backend/src/server.ts` (receipt/SMS capture, payment status, SMS device pairing & signed ingestion, manual payments, daily closing, MoR voucher sync/cancel, two-way ledger tip-payout/reversals, customer/demand).
3. Add live interactive Daily Closing, Order/Receipt/SMS testing, and MoR Voucher controls to `code/web-admin/`.
4. Add `EimpsApiClient` (`dart:io` `HttpClient` + `Idempotency-Key` + offline queue) to `code/mobile/eimps_mobile/`.
5. Verify with an automated full-stack E2E test spawning the real Python `ocr-worker` + Node HTTP API + Flutter tests.
