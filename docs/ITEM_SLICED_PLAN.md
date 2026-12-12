# Vertical Item-Sliced Implementation Plan

Each slice delivers an end-to-end, testable vertical capability across Database -> Domain/Services -> API -> Clients (Web Admin & Flutter) -> AC Verification. **No downstream slice begins until all AC tests in the preceding slice pass.**

---

## Slice 0: Localhost HA Foundation, Shared Primitives, Multi-Cashier Onboarding & Audit Core
- **Scope**: Docker Compose localhost HA stack (Nginx LB -> 2x Stateless API Replicas + Worker Pool, PgBouncer -> PostgreSQL Primary + Read Replica, Redis AOF, MinIO S3 SSE), `Money` (integer `santim`), `AddisAbabaTime`, `PhoneNormalizer (+251)`, `IdempotencyMiddleware`, `AuditRecord`, RBAC middleware, and **Multi-Cashier Registration & Merchant Activation (`CashierMembership`)**.
- **Classes**: `Merchant`, `Shop`, `CashierMembership`, `AuditRecord`, `Money`, `Account`.
- **Endpoints**: `POST /cashiers/register`, `GET /merchants/{id}/cashiers`, `POST /merchants/{id}/cashiers/{cashierId}/activate|deactivate`.
- **Exit Criteria (AC Gate)**:
  - Killing `api-1` during load causes zero dropped requests via Nginx LB failover to `api-2`.
  - Duplicate `Idempotency-Key` returns cached response with identical HTTP status/body.
  - Append-only DB triggers reject `UPDATE`/`DELETE` on `audit_log`.
  - Newly registered Cashier starts `PENDING_ACTIVATION` (blocked `403` until Merchant activates); deactivation immediately blocks POS/camera actions and emits `AuditRecord`.

## Slice 1: Catalog, Composite Trees, Shelf Placement & Signed QR Labels
- **Scope**: Web Admin catalog CRUD, hierarchical `Category` tree with inherited default VAT/unit, hierarchical `StorageLocation` tree (`Warehouse > Zone > Shelf > Bin`), multi-location `StockLevel`, `ItemQrCode` (`INV1|...` HMAC-SHA256), `LabelSheet` printable PDF generator, offline item cache sync for Flutter.
- **Classes**: `Category`, `Item`, `StorageLocation`, `StockLevel`, `ItemQrCode`, `LabelSheet`, `CatalogService`, `QrLabelService`.
- **Endpoints**: `POST/PUT /items`, `GET /items/{id}`, `GET /items/by-qr/{payload}`, `POST /categories`, `POST /locations`, `POST /labels/qr`.
- **Exit Criteria (AC Gate)**:
  - Tampered `INV1|...` QR checksum rejected; valid QR resolves item + current DB price (never stale label price).
  - `Category.path()` and `StorageLocation` recursive paths render cleanly.

## Slice 2: Core Order/Sale State Machine, Tips & Service Fees, Two-Way Ledger & FEFO Inventory
- **Scope**: `Sale` / `Order` state machine (`Draft -> ItemsRegistered -> AwaitingPayment -> AwaitingItems -> Reconciled -> Posted / Cancelled`), `SaleLine`, **service fee & tip calculation** (`itemsSubtotal + vatTotal + serviceFee + serviceFeeVat + tipAmount = grandTotal`), `ReconciliationService` (tolerance, overpayment, underpayment policies), `InventoryService` (FEFO `StockBatch` deduction, transfers, adjustments), **Two-Way `LedgerService`** (inflow postings splitting `Cash/MobileMoney DR` <-> `Sales CR`, `VAT CR`, `ServiceFeeRevenue CR`, `TipsPayable CR`; `COGS DR` <-> `Inventory CR` PLUS two-way contra reversals, refunds, tip payouts, and fund reconciliation).
- **Classes**: `Sale`/`Order`, `SaleLine`, `StockBatch`, `StockMovement`, `LedgerEntry`, `ReconciliationService`, `SaleService`, `InventoryService`, `LedgerService`.
- **Endpoints**: `POST /sales`, `POST /sales/{id}/lines`, `PATCH /sales/{id}/fees-tips`, `POST /sales/{id}/confirm`, `POST /ledger/tip-payouts`, `POST /ledger/reversals`, `GET /ledger/two-way-reconciliation`.
- **Exit Criteria (AC Gate)**:
  - Atomic `SaleService.post()` passes concurrency stress test (2 cashiers selling the last unit -> 1 succeeds, 1 fails cleanly, zero negative stock).
  - Every inflow & two-way reversal/tip-payout produces `SUM(debit) == SUM(credit)` and immutable `StockMovement`.

## Slice 3: Embedded Camera App, Receipt & SMS-Text OCR + Unified QR Router & Item Prompt
- **Scope**: Unified Flutter Camera (`CameraController` + `MobileScanner` + ML Kit OCR in isolate, stability auto-capture, glare/perspective pre-processing, 200–500 KB compression, Drift offline queue), **post-capture prompt to register order items** when `Order.lines` is empty, **SMS text-message OCR -> `FinancialVoucher`** (`TelebirrSmsTextParser`, `CbeSmsTextParser`), `QrRouter` (`ItemQrHandler`, `PaymentReceiptQrHandler`, `PaymentRequestQrHandler`, `SalesVoucherQrHandler`, `GiftVoucherQrHandler`, `UnknownQrHandler`), `ReceiptImage` MinIO upload + SHA-256 & pHash computation, server-side OCR + QR decode + `ReceiptMerger`, `TelebirrReceiptParser`, `CbeReceiptParser`, `ReceiptParserFactory`, retaining `customerName` and `customerPhone`.
- **Classes**: `ReceiptImage`, `FinancialVoucher`, `ParsedReceipt`, `OcrService`, `ReceiptParser`, `TelebirrReceiptParser`, `CbeReceiptParser`, `TelebirrSmsTextParser`, `CbeSmsTextParser`, `ReceiptParserFactory`, `ReceiptReader`, `ReceiptMerger`, `ScannerService`, `QrRouter`, `QrHandler` subclasses.
- **Endpoints**: `POST /qr/resolve`, `POST /payments/{id}/receipt-images`, `GET /payments/{id}/receipt-images`, `GET /receipt-images/{id}/download-url`, `POST /receipt-images/{id}/rescan`, `GET /reports/receipt-exceptions`.
- **Exit Criteria (AC Gate)**:
  - Capturing a receipt or SMS text image on an order without items prompts Cashier to register/scan item(s).
  - Photographed Telebirr/CBE SMS text messages parse into `FinancialVoucher` extracting `(destinationAccount, paidAt timestamp, amount, customerName, customerPhone)`.
  - QR-wins merge locks verified fields in UI and flags `ReceiptQrMismatch` if OCR conflicts; identical `sha256` or close `perceptualHash` (`Hamming <= 6`) flags `DuplicateReceiptDetected`; unknown QR never auto-opens URLs.

## Slice 4: Validation Pipeline & External Provider Verifiers
- **Scope**: 6-step `ValidationRule` Chain of Responsibility (`CompletenessRule`, `DestinationRule`, `TimeWindowRule`, `AmountRule`, `DuplicateRule`, `ProviderVerificationRule`) verifying the core tuple **`(destinationAccount, paidAt timestamp, amount)`** (+ `transactionRef` uniqueness) while preserving `customerName` and `customerPhone`, `PaymentVerifier` adapters (`TelebirrVerifier`, `CbeVerifier`, `ManualVerifier`) with circuit breakers, allow-listed SSRF-safe HTTP client, `PaymentService`.
- **Classes**: `PaymentRecord`, `ValidationRule` (+6 concrete rules), `PaymentVerifier` (+3 concrete verifiers), `PaymentService`.
- **Endpoints**: `POST /sales/{id}/receipt`, `GET /sales/{id}/payment-status`.
- **Exit Criteria (AC Gate)**:
  - Forged/reused `transactionRef` blocked by DB unique index + `DuplicateRule`.
  - Provider timeout trips circuit breaker -> payment transitions to `flagged` (never auto-verified).

## Slice 4B: Merchant Web Payment Verification Integration System
- **Scope**: Self-service Merchant Web Admin console (`/settings/payment-integrations`) for configuring per-shop verification cascades (`MERCHANT_API`, `OFFICIAL_RECEIPT_LOOKUP`, `SMS_CONFIRMATION_RELAY`, `MANUAL_FALLBACK`), AES-256-GCM secret vault, SSRF host allow-lists, dry-run live probes, paired Android SMS relay ingestion, and circuit-breaker health matrix. See [PAYMENT_VERIFICATION_INTEGRATION_PLAN.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PAYMENT_VERIFICATION_INTEGRATION_PLAN.md).
- **Classes**: `PaymentIntegrationConfig`, `SmsConfirmationEvent`, `IntegrationHealthProbe`, `PaymentIntegrationService`, `PaymentVerifierRegistry`.
- **Endpoints**: `GET/PUT /shops/{shopId}/payment-integrations/{provider?}`, `POST /shops/{shopId}/payment-integrations/{id}/rotate-secret|test`, `POST /shops/{shopId}/sms-devices/pair`, `DELETE /shops/{shopId}/sms-devices/{deviceId}`, `POST /integrations/sms-confirmations`, `GET /shops/{shopId}/payment-integrations/health`.
- **Exit Criteria (AC Gate)**:
  - `AC-INTG-01..06` pass: plaintext secrets never returned in GET, SSRF private IPs blocked, SMS HMAC verified & replay-protected, cascade failover verified, and `AuditRecord` emitted on all mutations.

## Slice 5: Operational Controls — Manual Payments, Closing, Customers & Unmet Demand
- **Scope**: Web Cashier `ManualPayment` workflow (mandatory reason, daily/amount cap, Manager approval/rejection, statement matching), `Customer` registry (`+251` merge, explicit consent), `CustomerComment`, `DemandRequest` (Amharic/English fuzzy item matching, restock SMS opt-in), `DailyClosing` 7-step lock & audited reopen.
- **Classes**: `ManualPayment`, `Customer`, `CustomerComment`, `DemandRequest`, `DailyClosing`, `ClosingService`.
- **Endpoints**: `POST /sales/{id}/manual-payment`, `POST /manual-payments/{id}/approve|reject`, `POST /demand-requests`, `GET /demand-requests/summary`, `POST /comments`, `POST /customers`, `POST /closings/{date}/prepare|close|reopen`, `GET /audit`.
- **Exit Criteria (AC Gate)**:
  - `DailyClosing` refuses to lock while unuploaded `ReceiptImage`, pending `ManualPayment`, or `manualPending` vouchers exist (unless Manager overrides with audited reason).

## Slice 6: Analytics Engine & Merchant Mobile Mode
- **Scope**: Scheduled + event-driven `InsightService` executing `RestockRule` (velocity, days of cover, lead time), `ExpiringSoonRule` (30d), `NearExpiryRule` (7d), `FastMovingRule`, `SlowMovingRule`, `DemandGapRule`, Ethiopian holiday/fasting YoY comparison, push/Telegram/SMS alert dispatch, and role-flagged Merchant module inside the unified Flutter app.
- **Classes**: `InsightRule` (+6 concrete rules), `InsightService`, `ReportService`.
- **Endpoints**: `GET /analytics/restock|expiring|near-expiry|fast-moving|slow-moving`.
- **Exit Criteria (AC Gate)**:
  - Near-expiry batches (`<= 7d`) surface shelf code, value at risk, and clearance action; sales velocity calculations verified against ledger fixtures.

## Slice 7: MoR Electronic Sales Voucher (Directive No. 1142/2026) & Tax Documentation Pack
- **Scope**: `EInvoiceGateway` adapter (`SandboxAdapter`, `MorCloudSalesRegisterAdapter`, `AccreditedProviderAdapter`), `SalesVoucher` & `VoucherLine` sequential shop numbering, pre-posting clearance in `SaleService.post()`, `Outage Mode` (`manualPending` + `VoucherSyncWorker`), `TaxCategory`/`TaxRate` dated config, `Supplier` & `PurchaseInvoice`, `TaxService` & `TaxReportService` (VAT, Income estimate, Turnover, PDF/Excel Documentation Pack, `TaxPeriod` lock).
- **Classes**: `EInvoiceGateway` (+adapters), `SalesVoucher`, `VoucherLine`, `TaxCategory`, `TaxRate`, `TaxService`, `TaxReportService`.
- **Endpoints**: `POST /sales/{id}/voucher`, `GET /vouchers`, `POST /vouchers/{id}/cancel`, `POST /vouchers/sync`, `GET /tax/vat`, `GET /tax/income`, `POST /tax/periods/{id}/close`, `POST /purchases`, `GET /tax/documentation-pack`.
- **Exit Criteria (AC Gate)**:
  - Real-time clearance stores `IRN`/`RRN`/`qrPayload` atomically with sale posting; simulated MoR outage triggers `manualPending` and drains sequentially via `VoucherSyncWorker` on recovery.

## Slice 8: Edge Camera Traffic Analytics & V2 Plugin Event Bus
- **Scope**: Shop edge mini-PC `EdgeAiPeopleCounter` publishing grouped `FootTrafficEvent`s, `ConversionService` (`visitors in`, `currently inside`, `buyers`, `paid`, `conversion rate`, `abandoned`, `peak hours`), and internal event-bus interfaces for V2 plug-ins (`TheftDetector`, `SecurityFusionService`, `AskedItemListener`, `DoorFusionService`, `AntiTheftGateAdapter`, `RfidReaderAdapter`, `DeliveryRequest`, `Voucher`).
- **Classes**: `Camera`, `PeopleCounter`, `EdgeAiPeopleCounter`, `FootTrafficEvent`, `ConversionService`, + V2 interface contracts.
- **Endpoints**: `POST /traffic/events`, `GET /analytics/traffic`.
- **Exit Criteria (AC Gate)**:
  - Edge traffic counts arrive idempotently without storing faces/PII; V2 interface contracts compile and pass event-bus subscription smoke tests.
