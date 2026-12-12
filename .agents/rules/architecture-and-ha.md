---
description: Architecture and Localhost High Availability rules for backend, storage, and offline-first sync.
---

# Architecture & Localhost High Availability Rules

1. **Modular Monolith Boundaries**: Organize backend code into isolated domain modules (`catalog`, `inventory`, `payment`, `sale`, `ledger`, `qr`, `voucher`, `analytics`, `closing`, `audit`, `traffic`). Cross-module communication MUST go through explicit service interfaces or the internal domain event bus—never direct cross-module table writes.
2. **Stateless Multi-Instance Readiness**:
   - Store zero session or workflow state in process memory. All transient locks, rate-limit counters, and job queues live in Redis; all authoritative state lives in PostgreSQL.
   - Support running `>= 2` backend API replicas simultaneously behind a localhost reverse proxy (`Nginx` or `Traefik`) with passive/active healthchecks (`/health/live`, `/health/ready`).
3. **Database Durability & Concurrency**:
   - Route API DB connections through `PgBouncer` (transaction pooling) or bounded pools.
   - Use pessimistic row locking (`SELECT ... FOR UPDATE`) or optimistic version checks on `StockBatch` and `StockLevel` during `SaleService.post()` and `InventoryService.transfer()` to prevent negative stock under concurrent checkout.
   - Lock `DailyClosing` and `TaxPeriod` rows before closing checks.
4. **Object Storage Discipline**:
   - Receipt images MUST NEVER be stored in PostgreSQL `BYTEA` or local ephemeral container `/tmp`. Always stream to S3-compatible `MinIO` with server-side encryption and store only `storageKey`, `sha256`, `perceptualHash`, and metadata in `receipt_images`.
   - Serve images only via short-lived pre-signed URLs (`<= 300s`) after RBAC verification and `AuditRecord` logging.
5. **Graceful Degradation & Circuit Breakers**:
   - External calls (`TelebirrVerifier`, `CbeVerifier`, `EInvoiceGateway`) MUST use strict timeouts (`<= 5s`), bounded retries with jitter, and circuit breakers.
   - If `PaymentVerifier` fails/times out -> transition payment to `flagged` (never auto-verify).
   - If `EInvoiceGateway` fails/times out -> allow `Outage Mode` (`isManual=true`, `status=manualPending`) and enqueue to `VoucherSyncWorker`.
6. **Idempotent Offline Sync**:
   - Every POST/PUT from Flutter POS or Edge camera counters requires an `Idempotency-Key` header or body `idempotencyKey`, persisted in an `idempotency_records` table within the same DB transaction as the mutation.
