# Project Specification: Ethiopian Inventory & Mobile-Money Payment System (EIMPS)

> **Source Authority**: Derived thoroughly from [OOD Template Inventory & Mobile-Money Payment System.docx](file:///c:/Users/hp/Desktop/inventory_mangemnt/OOD%20Template%20Inventory%20%26%20Mobile-Money%20Payment%20System.docx) (Sections 1–31).

---

## 1. Executive Summary & System Scope

**EIMPS** is an offline-resilient, audit-grade retail inventory, mobile-money payment verification, electronic sales voucher (MoR Directive No. 1142/2026), and store analytics platform tailored for the Ethiopian retail context (**ETB**, **15% VAT**, **Telebirr**, **CBE**, **Africa/Addis_Ababa UTC+3**, **Amharic/Oromo/English**).

### Core Objectives
1. **Multi-Cashier Onboarding & Activation**: Support many Cashiers per Merchant/Shop (`1:N` / `M:N`). Cashiers install the Flutter app, register to a target Merchant/Shop (`PENDING_ACTIVATION`), and can only operate after Merchant activation (and are immediately blocked when deactivated).
2. **Catalog & Shelf Placement**: Hierarchical `Category` tree (Composite) and `StorageLocation` tree (`Warehouse > Zone > Shelf > Bin`), multi-location `StockLevel`, and batch-level expiry tracking (`StockBatch` with **FEFO** deduction).
3. **Order Registration, Camera Item Prompt & Tips/Service Fees**: Cashiers register orders (`Order`/`Sale`), calculate `itemsSubtotal`, `serviceFee`, `serviceFeeVat`, and `tipAmount`, and whenever taking a receipt/SMS picture on an unpopulated order, the system prompts them to register/scan items.
4. **Embedded Camera OCR (Receipts + SMS Text Messages) & Unified QR POS**: One-tap Flutter camera module that decodes any QR type via `QrRouter`, parses both graphical receipts AND **photographed SMS text messages** into structured **Financial Vouchers** linked to orders and received funds, and runs server-side OCR re-verification.
5. **Verification Tuple & Customer Financial Retention**: Verify payments by **`(destinationAccount, paidAt timestamp, amount)`** (+ `transactionRef` uniqueness), while retaining full customer financial context (`customerName`, `customerPhone` `+251`, `serviceFee`, `tipAmount`, `payerAccountMasked`).
6. **Two-Way Double-Entry Ledger & Atomic Posting**: Single ACID transaction linking `Sale`/`Order`, `PaymentRecord`, `SalesVoucher` (MoR clearance), balanced two-way `LedgerEntry` rows (inflow + contra reversals, refunds, tip payouts, and fund reconciliation), FEFO `StockBatch` deductions, and immutable `StockMovement` trails.
7. **Operational Control & Analytics**: Web Admin + unified role-based Flutter app, Merchant Payment Verification Integration Console, controlled `ManualPayment`, `DailyClosing` lock, `DemandRequest`, `InsightService`, edge `PeopleCounter`, and V2 plugin bus.

---

## 2. Actors & Role-Based Access Matrix

| Actor / Role | Surfaces | Permitted Capabilities | Restricted Actions |
| :--- | :--- | :--- | :--- |
| **Seller / Cashier** *(active membership)* | Flutter Seller Mode, Web Cashier Manual Entry | Self-register to a Merchant (`PENDING_ACTIVATION`); once `ACTIVE`: register orders & items, compute tips & service fees, scan unified QR, capture receipts & SMS text messages into financial vouchers, reconcile & post sales, enter `ManualPayment`, log `DemandRequest` & `CustomerComment` | Operate while `PENDING`/`DEACTIVATED`, activate/deactivate cashiers, edit prices/costs, adjust stock levels, approve own manual payments, close/reopen business day, export customer contact lists |
| **Manager** | Web Admin, Flutter Merchant Mode | Active Cashier actions + stock adjustments/transfers, cycle counts, approve/reject `ManualPayment`, resolve `flagged` payments, execute `DailyClosing` | Activate/deactivate cashiers (unless Merchant delegates), modify VAT/tax rates or tax categories, alter audit logs, reopen locked days without Merchant approval |
| **Merchant (Owner/Admin)** | Web Admin, Flutter Merchant Mode | Full system access: **activate/deactivate Cashiers**, service-fee/tip rules, payment verification integrations, items, categories, shelves, QR label sheets, user/role management, audit log inspection, reopen closed days (audited), tax period sign-off | Direct mutation of immutable `LedgerEntry`, `StockMovement`, `AuditRecord`, or cleared `SalesVoucher` |
| **Customer** (External) | Telebirr / CBE App, Storefront / V2 Portal | Pays via Telebirr/CBE, displays receipt QR/screen, optionally consents to `Customer` registry & restock SMS | No direct system access (V2 Delivery PWA/Telegram only) |
| **Payment Provider** (External) | Telebirr / CBE APIs / SMS | Source of truth for transaction verification (`PaymentVerifier`) | N/A |
| **MoR E-Invoice Platform** (External) | Ministry of Revenue / Accredited Register | Real-time voucher clearance returning `IRN`, `RRN`, and buyer-verifiable `qrPayload` | N/A |

---

## 3. Complete Domain Model Architecture

### 3.1 Multi-Cashier Onboarding, Catalog & Inventory
- **`Merchant`**: `{ id, name, tin, merchantCode, serviceFeePolicy, tipPolicy, shops[], cashiers: CashierMembership[] }`
- **`CashierMembership`**: `{ id, merchantId, shopId?, cashierUserId, status (PENDING_ACTIVATION|ACTIVE|DEACTIVATED), deviceId, requestedAt, activatedBy?, activatedAt?, deactivatedBy?, deactivatedAt?, reason? }` — 1:N / M:N relationship enabling many cashiers per merchant with explicit Merchant activation/deactivation.
- **`Shop`**: `{ id, name, merchant, locations[], receivingAccounts[] }`
- **`Category`** *(Composite)*: `{ id, name, parent?, children[], defaultVatRate, defaultUnit }` -> `path()` returns breadcrumb (e.g. `Electronics > Phones > Accessories`).
- **`Item`**: `{ id, sku, name, description, price: Money, cost: Money, vatRate, taxCategory, category, unit, defaultLocation?, qrCode: ItemQrCode, isActive }`
- **`StorageLocation`** *(Composite)*: `{ id, code (e.g. A-03-2), type (Warehouse|Zone|Shelf|Bin), parent?, children[] }`
- **`StockLevel`**: `{ item, location, quantity, reorderLevel }` (unique `[item_id, location_id]`)
- **`StockBatch`** *(V1)*: `{ id, item, location, batchNo, expiryDate?, receivedAt, quantityOnHand, unitCost }` — enables **FEFO** (First Expired, First Out).

### 3.2 Orders, Sales, Payments, Financial Vouchers & Receipt Images
- **`Sale` / `Order`**: `{ id, orderNumber, shop, cashier, createdAt, lines: SaleLine[], itemsSubtotal: Money, vatTotal: Money, serviceFee: Money, serviceFeeVat: Money, tipAmount: Money, grandTotal: Money, customerName?, customerPhone?, status: SaleStatus, payment?: PaymentRecord, financialVouchers: FinancialVoucher[], idempotencyKey }`
  - `SaleStatus`: `draft | itemsRegistered | awaitingPayment | awaitingItems | reconciled | posted | cancelled`
- **`SaleLine`**: `{ item, quantity, unitPrice: Money, lineTotal: Money }`
- **`PaymentRecord`**: `{ id, provider (telebirr|cbe|cash|other), transactionRef, amount: Money, payerName, payerPhone?, payerAccountMasked?, destinationAccount, destinationName, paidAt, sourceChannel (QR_AND_OCR|SMS_TEXT_OCR|MANUAL), receiptImage, status: PaymentStatus, report: ValidationReport }`
  - `PaymentStatus`: `captured | parsed | validated | verified | rejected | flagged | reconciled`
- **`FinancialVoucher`**: `{ id, orderId, paymentId?, receiptImageId, sourceType (SMS_TEXT|RECEIPT_IMAGE|QR_VOUCHER), provider, transactionRef, destinationAccount, paidAt, amount: Money, customerName?, customerPhone?, rawText, confidence, status }` — structured financial voucher parsed by the camera from photographed SMS text messages or payment receipts and linked to orders & received funds.
- **`ReceiptImage`**: `{ id, paymentId, saleId, shopId, capturedBy, storageKey, sha256, perceptualHash, width, height, sizeBytes, mimeType, capturedAt, location?, deviceId, rawOcrText?, qrRaw?, captureMode (RECEIPT|SMS_MESSAGE), status: ImageStatus }`
  - `ImageStatus`: `pending | uploaded | scanned | quarantined | archived`
- **`ManualPayment`** *(V1)*: `{ id, sale, amount, provider, transactionRef?, reason, enteredBy, approvedBy?, status: PendingApproval|AutoApproved|Approved|Rejected, evidenceImageUrl? }`

### 3.3 Two-Way Double-Entry Accounting, Stock Audit & QR Labels
- **`Account`**: `{ id, name, type: CashMobileMoney|Sales|Inventory|COGS|VAT|ServiceFeeRevenue|TipsPayable|Discounts }`
- **`LedgerEntry`** *(Immutable Two-Way Double-Entry)*: `{ id, debit: Account, credit: Account, amount: Money, direction (INFLOW|REVERSAL|OUTFLOW|TIP_PAYOUT), referenceType, referenceId, postedAt }`
  - Two-way invariant: every sale inflow (`Cash/MobileMoney DR` <-> `Sales CR`, `VAT CR`, `ServiceFeeRevenue CR`, `TipsPayable CR`; `COGS DR` <-> `Inventory CR`) and every reversal/refund/tip payout/supplier purchase (`DR` <-> `CR` contra mirror) balances `SUM(debit) == SUM(credit)` and reconciles against received funds.
- **`StockMovement`** *(Immutable Audit Trail)*: `{ id, item, location, batchId?, quantityDelta, type: sale|purchase|adjustment|transfer|writeOff, referenceId, actor, at }`
- **`AuditRecord`** *(Append-Only)*: `{ id, actor, action, entityType, entityId, beforeJson, afterJson, at, deviceId }`
- **`ItemQrCode`**: `{ itemId, payload ("INV1|<merchantId>|<itemId>|<checksum>"), signature, version }`
- **`LabelSheet`**: `{ items[], template, toPdf(): Uint8List }`

### 3.4 Customer, Demand, Closing & Analytics (V1)
- **`Customer`**: `{ id, name?, phone (+251), email?, consentGiven, consentAt?, purchases[], comments[] }`
- **`CustomerComment`**: `{ id, customer?, sale?, recordedBy, type: praise|complaint|suggestion|price|service, text, at, channel: web|mobile }`
- **`DemandRequest`**: `{ id, requestedText, matchedItem?, suggestedCategory?, quantityAsked, customer?, recordedBy, at, status: open|sourced|stocked|dismissed, source: manual|audio }`
- **`DailyClosing`**: `{ id, shop, businessDate, closedBy, closedAt, expectedMobileMoney, actualMobileMoney, expectedCash, countedCash, variance, salesCount, status: open|closed|locked|reopened, stockCounts[], notes }`
- **`InsightService` & `InsightRule`s**: `RestockRule`, `ExpiringSoonRule` (30d), `NearExpiryRule` (7d), `FastMovingRule`, `SlowMovingRule`, `DemandGapRule`.
- **`Camera`, `PeopleCounter` (`EdgeAiPeopleCounter`), `FootTrafficEvent`, `ConversionService`**.

### 3.5 Payment Verification Integration System (Merchant Web)
- **`PaymentIntegrationConfig`**: `{ id, merchantId, shopId, provider, channelType (OFFICIAL_RECEIPT_LOOKUP|MERCHANT_API|SMS_CONFIRMATION_RELAY|MANUAL_FALLBACK), priorityOrder, receivingAccountNo, receivingAccountName, allowListedHosts[], encryptedCredentialsJson, smsSenderWhitelist[], timeoutMs, circuitFailureThreshold, isEnabled, lastProbeStatus }`
- **`SmsConfirmationEvent`**: `{ id, shopId, deviceId, sender, maskedBody, bodySha256, parsedRef, parsedAmountSantim, receivedAt, signatureValid, matchedPaymentId? }`
- **`IntegrationHealthProbe`**: `{ provider, channelType, circuitState (CLOSED|OPEN|HALF_OPEN), p95LatencyMs, successRate24h, lastErrorCode }`
- **`PaymentIntegrationService` & `PaymentVerifierRegistry`**: Configures per-shop verification cascades, encrypts provider API secrets (AES-256-GCM), validates SSRF host allow-lists, runs dry-run sandbox probes, and ingests HMAC-signed SMS relay confirmations.

### 3.6 MoR E-Invoice Compliance (Section 30) & Tax
- **`EInvoiceGateway`** *(Adapter)*: `MorCloudSalesRegisterAdapter`, `AccreditedProviderAdapter`, `SelfAccreditedAdapter`, `SandboxAdapter`.
- **`SalesVoucher`**: `{ id, sale, shop, sellerTin, buyerTin?, buyerName?, voucherNo (sequential per shop), issuedAt, lines: VoucherLine[], netTotal, vatTotal, grossTotal, status: draft|submitted|cleared|rejected|manualPending|cancelled, irn?, rrn?, qrPayload?, signature?, isManual, manualBookNo? }`
- **`TaxCategory` / `TaxRate` / `TaxService` / `TaxReportService`**: Dated configuration tables (15% standard, zero-rated, exempt), VAT report, Income Tax estimate, Turnover Tax report, Documentation Pack (PDF/Excel), `TaxPeriod` lock, `Supplier` & `PurchaseInvoice`.

### 3.6 Integrated QR Router & Receipt Merger (Section 31)
- **`QrRouter`** *(Chain of Responsibility)*: `ItemQrHandler` -> `PaymentReceiptQrHandler` -> `PaymentRequestQrHandler` -> `SalesVoucherQrHandler` -> `GiftVoucherQrHandler` -> `UnknownQrHandler`.
- **`ReceiptReader` & `ReceiptMerger`**: Combines `ReceiptParserFactory` (OCR) + provider QR decoding (`qrDecoder`); QR values take precedence and conflicts raise `ReceiptQrMismatch`.

### 3.7 V2 Plug-In Modules (Event-Driven Behind Interfaces)
- **Theft Analytics**: `TheftDetector` (`VideoBehaviorDetector`, `WeightDoorDetector`, `EasTagDetector`), `SecurityFusionService`, `SecurityEvent`.
- **Audio Demand Capture**: `AskedItemListener` (opt-in on-device keyword spotting -> `DemandRequest(source: audio)`).
- **Door Weight Fusion**: `WeightReading`, `DoorFusionService`.
- **EAS / RFID Hardware**: `AntiTheftGateAdapter` (`RfGateAdapter`, `AmGateAdapter`), `RfidReaderAdapter`.
- **Delivery Portal**: `DeliveryRequest`, `DeliveryLine`, `Courier`.
- **Promotional Vouchers**: `Voucher` (`fixedAmount | percentage | giftCard | itemFree`), `VoucherRedemption`.

---

## 4. Database Schema Blueprint (PostgreSQL)

Key relational invariants:
- `cashier_memberships`: `(id PK, merchant_id, shop_id NULL, cashier_user_id, status, device_id, requested_at TIMESTAMPTZ, activated_by NULL, activated_at TIMESTAMPTZ NULL, deactivated_by NULL, deactivated_at TIMESTAMPTZ NULL, UNIQUE(merchant_id, cashier_user_id))`
- `items`: `(id PK, merchant_id, sku UNIQUE(merchant_id, sku), name, price_santim BIGINT, cost_santim BIGINT, vat_rate NUMERIC(5,4), tax_category_id, category_id, default_location_id, qr_version, qr_signature, is_active)`
- `categories` & `locations`: adjacency list + materialized path (`path_ltree` or `parent_id` with recursive CTEs).
- `stock_levels`: `(id PK, item_id, location_id, quantity NUMERIC(12,3), reorder_level NUMERIC(12,3), UNIQUE(item_id, location_id), CHECK(quantity >= 0))`
- `stock_batches`: `(id PK, item_id, location_id, batch_no, expiry_date DATE NULL, received_at TIMESTAMPTZ, quantity_on_hand NUMERIC(12,3), unit_cost_santim BIGINT, CHECK(quantity_on_hand >= 0))`
- `sales`: `(id PK, order_number, shop_id, cashier_id, status, items_subtotal_santim BIGINT, vat_total_santim BIGINT, service_fee_santim BIGINT, service_fee_vat_santim BIGINT, tip_amount_santim BIGINT, grand_total_santim BIGINT, customer_name NULL, customer_phone NULL, idempotency_key UNIQUE, created_at TIMESTAMPTZ)`
- `sale_lines`: `(id PK, sale_id, item_id, quantity NUMERIC(12,3), unit_price_santim BIGINT, line_total_santim BIGINT)`
- `payments`: `(id PK, sale_id, provider, transaction_ref, amount_santim BIGINT, payer_name, payer_phone NULL, payer_account_masked NULL, destination_account, destination_name, paid_at TIMESTAMPTZ, source_channel, status, validation_report JSONB, UNIQUE(provider, transaction_ref))`
- `financial_vouchers`: `(id PK, order_id, payment_id NULL, receipt_image_id, source_type, provider, transaction_ref, destination_account, paid_at TIMESTAMPTZ, amount_santim BIGINT, customer_name NULL, customer_phone NULL, raw_text, confidence NUMERIC(4,3), status)`
- `receipt_images`: `(id PK, payment_id, sale_id, shop_id, captured_by, storage_key, sha256 CHAR(64) INDEX, perceptual_hash CHAR(16) INDEX, width, height, size_bytes, mime_type, raw_ocr_text, qr_raw, capture_mode, status, captured_at)`
- `sales_vouchers`: `(id PK, sale_id UNIQUE, shop_id, voucher_no, UNIQUE(shop_id, voucher_no), status, irn, rrn, qr_payload, is_manual, manual_book_no, net_santim, vat_santim, gross_santim, issued_at)`
- `payment_integration_configs`: `(id PK, merchant_id, shop_id, provider, channel_type, priority_order, receiving_account_no, receiving_account_name, allow_listed_hosts JSONB, encrypted_credentials BYTEA, sms_sender_whitelist JSONB, timeout_ms, is_enabled, UNIQUE(shop_id, provider, channel_type))`
- `sms_relay_devices` & `sms_confirmation_events`: `(id PK, shop_id, device_id, provider, parsed_ref, parsed_amount_santim, body_sha256 UNIQUE, matched_payment_id)`
- `ledger_entries`, `stock_movements`, `audit_log`: append-only triggers blocking `UPDATE`/`DELETE`.
- `idempotency_records`: `(key PK, endpoint, request_hash, response_status, response_body JSONB, created_at)`.

---

## 5. Consolidated REST API Surface

### Core V1.0, Multi-Cashier Onboarding, Orders, SMS Vouchers & Payment Integrations
- `POST /cashiers/register` (Cashier self-registers to Merchant/Shop -> `PENDING_ACTIVATION`)
- `GET /merchants/{id}/cashiers`, `POST /merchants/{id}/cashiers/{cashierId}/activate`, `POST /merchants/{id}/cashiers/{cashierId}/deactivate`
- `POST /items`, `PUT /items/{id}`, `GET /items/{id}`, `GET /items/by-qr/{payload}`
- `POST /categories`, `POST /locations`, `POST /labels/qr`
- `POST /sales` (register order), `POST /sales/{id}/lines` (register items), `PATCH /sales/{id}/fees-tips` (service fee & tip), `POST /sales/{id}/receipt` (receipt/SMS photo -> `FinancialVoucher` + verification), `GET /sales/{id}/payment-status`
- `POST /ledger/tip-payouts`, `POST /ledger/reversals`, `GET /ledger/two-way-reconciliation`
- `GET/PUT /shops/{shopId}/payment-integrations/{provider?}`, `POST /shops/{shopId}/payment-integrations/{id}/rotate-secret|test`, `GET /shops/{shopId}/payment-integrations/health`
- `POST /shops/{shopId}/sms-devices/pair`, `DELETE /shops/{shopId}/sms-devices/{deviceId}`, `POST /integrations/sms-confirmations`
- `POST /sales/{id}/confirm`
- `POST /qr/resolve`
- `POST /payments/{id}/receipt-images`, `GET /payments/{id}/receipt-images`, `GET /receipt-images/{id}/download-url`, `POST /receipt-images/{id}/rescan`
- `GET /reports/*`, `GET /reports/receipt-exceptions`

### V1.1–V1.3 Operations & Analytics
- `POST /sales/{id}/manual-payment`, `POST /manual-payments/{id}/approve`, `POST /manual-payments/{id}/reject`
- `POST /demand-requests`, `GET /demand-requests/summary`
- `POST /comments`, `GET /comments`
- `POST /customers`, `GET /customers/{id}`
- `POST /closings/{date}/prepare`, `POST /closings/{date}/close`, `POST /closings/{date}/reopen`
- `GET /analytics/restock`, `/expiring`, `/near-expiry`, `/fast-moving`, `/slow-moving`, `/traffic?from=&to=`
- `POST /traffic/events`
- `GET /audit?actor=&entity=&from=&to=`

### Section 30 MoR E-Invoice & Tax
- `POST /sales/{id}/voucher`, `GET /vouchers`, `GET /vouchers/{id}`, `POST /vouchers/{id}/cancel`, `POST /vouchers/sync`
- `GET /tax/vat?month=`, `GET /tax/income?period=`, `POST /tax/periods/{id}/close`, `POST /purchases`, `GET /tax/documentation-pack?period=`
