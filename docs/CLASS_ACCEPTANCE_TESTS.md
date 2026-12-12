# Class-by-Class Acceptance Criteria & Aligned Test Matrix

> **Governance Rule**: Every class in the OOD specification has explicit Acceptance Criteria (`AC-<CLASS>-<NN>`) and 1-to-1 mapped automated tests. An AI agent MUST NOT mark a class complete until every aligned test below passes without skipped or relaxed assertions.

---

## 1. Catalog, Classification & QR Labels

### `Merchant` & `Shop`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-MERCH-01` | **Given** valid TIN & shop details, **When** `Merchant` & `Shop` are created with Telebirr/CBE receiving accounts, **Then** each shop resolves its own isolated `locations` and `receivingAccounts`. | `test_merchant_shop_isolation_and_tin_validation` (Unit/Integration) |
| `AC-MERCH-02` | **Given** two shops under one merchant, **When** Shop A queries stock or sales, **Then** Shop B records are never returned (`shopId` tenant guard). | `test_shop_scoped_queries_enforce_isolation` (Integration) |

### `CashierMembership` (Multi-Cashier Registration & Merchant Activation)
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-CSH-01` | **Given** a new Cashier installs the Flutter app and registers to Merchant M, **When** created, **Then** `status = PENDING_ACTIVATION` and creating an order or capturing a receipt returns HTTP `403 Forbidden`. | `test_new_cashier_starts_pending_and_is_blocked_until_activated` (Integration/RBAC) |
| `AC-CSH-02` | **Given** Merchant M has 3 registered Cashiers (2 pending, 1 active), **When** Merchant calls `activate` on Cashier 2 and `deactivate` on Cashier 1, **Then** statuses update cleanly, Cashier 1's active session is revoked (`403`), and both actions emit `AuditRecord`. | `test_merchant_activates_and_deactivates_multiple_cashiers_audited` (Integration/RBAC) |
| `AC-CSH-03` | **Given** a Cashier attempting to call `activate` on themselves or another Cashier, **When** authorized, **Then** returns HTTP `403 Forbidden`. | `test_cashier_cannot_self_activate` (RBAC Integration) |

### `Category` (Composite)
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-CAT-01` | **Given** `Electronics -> Phones -> Accessories`, **When** `Accessories.path()` is called, **Then** it returns `[Electronics, Phones, Accessories]` in root-to-leaf order. | `test_category_composite_path_traversal` (Unit) |
| `AC-CAT-02` | **Given** a parent category with `defaultVatRate = 0.15` and a child without override, **When** an item is assigned to the child, **Then** it inherits `0.15`. | `test_category_inherits_default_vat_and_unit` (Unit) |
| `AC-CAT-03` | **Given** a category tree, **When** setting `A.parent = B` creates a cycle (`A -> B -> A`), **Then** domain validation throws `CyclicCategoryException`. | `test_category_rejects_cyclic_parent` (Unit) |

### `StorageLocation` (Composite) & `StockLevel`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-LOC-01` | **Given** `Warehouse > Zone A > Shelf 03 > Bin 2`, **When** `Bin.code` is formatted, **Then** it uniquely identifies `A-03-2` within the shop. | `test_storage_location_hierarchy_and_unique_code` (Unit/DB) |
| `AC-STK-01` | **Given** `StockLevel(qty=5, reorderLevel=10)`, **When** qty drops below `0`, **Then** DB `CHECK (quantity >= 0)` and domain guard reject the mutation. | `test_stock_level_prevents_negative_quantity` (Integration) |

### `Item`, `ItemQrCode` & `LabelSheet`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-ITEM-01` | **Given** an `Item` with `price` in `Money` (santim), **When** `sku` duplicates an existing SKU in the same merchant, **Then** creation fails with `DuplicateSkuException`. | `test_item_unique_sku_per_merchant` (Integration) |
| `AC-QR-01` | **Given** `ItemQrCode` payload `INV1|<merchantId>|<itemId>|<checksum>`, **When** 1 char of `itemId` or `checksum` is altered, **Then** `ItemQrCode.verify()` returns `false`. | `test_item_qr_hmac_rejects_tampered_payload` (Unit) |
| `AC-QR-02` | **Given** a printed QR label and a subsequent item price update from 100 to 120 ETB, **When** scanned, **Then** the lookup returns live price `120.00 ETB`, never an old embedded price. | `test_qr_lookup_always_returns_current_price` (Integration) |
| `AC-LBL-01` | **Given** a list of 3 items, **When** `LabelSheet.toPdf()` runs, **Then** output bytes begin with `%PDF-` and embed QR, human-readable SKU, price, and shelf code. | `test_label_sheet_generates_valid_pdf_bytes` (Unit) |

---

## 2. Sales, State Machine, Reconciliation & Accounting

### `Sale` & `SaleLine`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-SALE-01` | **Given** `Sale` in `draft` or `awaitingPayment`, **When** `post()` is called before payment is `verified`, **Then** `InvalidSaleStateException` is thrown. | `test_sale_state_blocks_posting_unverified_payment` (Unit) |
| `AC-SALE-02` | **Given** `Sale` with lines `(2 x 150.00 ETB)` and `(1 x 45.50 ETB)`, **When** `computeTotal()` runs, **Then** exact integer santim sum equals `34550` (`345.50 ETB`) with zero float drift. | `test_sale_compute_total_exact_santim_precision` (Unit) |
| `AC-SALE-03` | **Given** a `posted` sale, **When** `addLine()` or `cancel()` is attempted, **Then** state machine rejects mutation (must issue credit note/return). | `test_posted_sale_is_immutable` (Unit) |
| `AC-SALE-04` | **Given** an order with `itemsSubtotal = 1,000.00 ETB`, `serviceFee = 50.00 ETB` (`serviceFeeVat = 7.50 ETB`), and `tipAmount = 100.00 ETB`, **When** totals calculate, **Then** `grandTotal = 1,157.50 ETB` in exact santim (`115750`) and `ReconciliationService` matches payment `1,157.50 ETB` without overpayment error. | `test_order_service_fee_and_tip_calculation_and_reconciliation` (Unit) |
| `AC-SALE-05` | **Given** a Cashier captures a receipt/SMS image while `Sale.lines` is empty, **When** capture completes, **Then** `Sale.status` transitions to `awaitingItems` and client/API requires registering item(s) before reconciliation. | `test_camera_capture_without_items_prompts_item_registration` (Unit/Widget) |

### `ReconciliationService`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-REC-01` | **Given** `payment.amount == 500.00` and `sale.total == 500.00`, **When** `reconcile()` runs, **Then** returns `ReconciliationResult.matched`. | `test_reconcile_exact_match` (Unit) |
| `AC-REC-02` | **Given** `tolerance = 1.00 ETB` and `diff = 0.75 ETB`, **When** `reconcile()` runs, **Then** returns `withinTolerance(0.75)`; if `diff = 1.01 ETB`, returns `overpaid`/`underpaid`. | `test_reconcile_tolerance_boundary` (Unit) |
| `AC-REC-03` | **Given** `payment.amount < sale.total - tolerance`, **When** `reconcile()` runs, **Then** returns `underpaid(diff)` and blocks posting unless split payment completes balance. | `test_reconcile_underpayment_blocks_confirm` (Unit) |

### `StockBatch`, `StockMovement`, `InventoryService` (FEFO)
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-INV-01` | **Given** Batch A (`qty=3, exp=2026-12-20`) and Batch B (`qty=10, exp=2027-02-01`), **When** selling `5` units, **Then** deducts `3` from Batch A (`0` left) and `2` from Batch B (`8` left) + writes 2 `StockMovement` rows. | `test_inventory_fefo_deducts_earliest_expiry_first` (Integration) |
| `AC-INV-02` | **Given** `qty=1` left and 2 concurrent `SaleService.post()` calls, **When** executed in parallel threads, **Then** exactly 1 commits and 1 fails with `InsufficientStockException`. | `test_inventory_concurrent_checkout_no_negative_stock` (Concurrency Integration) |
| `AC-INV-03` | **Given** `transfer(item, locA, locB, qty=4)`, **When** executed, **Then** `locA` decreases by 4, `locB` increases by 4, and 2 paired `StockMovement(type=transfer)` rows are created atomically. | `test_inventory_transfer_atomic_paired_movements` (Integration) |

### `LedgerEntry`, `Account`, `LedgerService` & `SaleService`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-LDG-01` | **Given** a posted sale of `115.00 ETB` (100 net + 15 VAT) + `20.00 ETB` service fee + `30.00 ETB` tip and COGS `60.00`, **When** `LedgerService.postSale()` runs, **Then** `SUM(debits) == SUM(credits)` (MobileMoney DR 165, Sales CR 100, VAT CR 15, ServiceFeeRevenue CR 20, TipsPayable CR 30; COGS DR 60, Inventory CR 60). | `test_ledger_double_entry_balances_with_vat_fees_tips_and_cogs` (Unit/Integration) |
| `AC-LDG-02` | **Given** committed `LedgerEntry` or `StockMovement` rows, **When** SQL `UPDATE` or `DELETE` is attempted, **Then** DB trigger raises immutability violation. | `test_ledger_and_stock_movement_db_immutability` (Integration) |
| `AC-LDG-03` | **Given** a refund/reversal or staff tip payout of `30.00 ETB`, **When** `LedgerService` posts the contra entry, **Then** `TipsPayable DR 30` <-> `Cash/MobileMoney CR 30` balances two-way and two-way reconciliation (`orders vs received funds`) nets accurately. | `test_ledger_two_way_reversal_and_tip_payout_reconciliation` (Integration) |
| `AC-SSVC-01` | **Given** `SaleService.post()` with `idempotencyKey = K`, **When** called twice due to retry, **Then** executes DB transaction once and returns identical response without double deduction. | `test_sale_post_idempotent_under_retries` (Integration) |

---

## 3. Receipt Parsing, OCR + QR Merger & Validation Pipeline

### `ReceiptParser`, `TelebirrReceiptParser`, `CbeReceiptParser`, `ReceiptParserFactory`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-PAR-01` | **Given** OCR text containing Telebirr keywords (`Telebirr`, `Transaction No`, `ETB 1,250.50`), **When** `ReceiptParserFactory.resolve()` runs, **Then** returns `TelebirrReceiptParser` and parses `amount=125050` santim, `transactionRef`, `payerName`, `paidAt` (UTC). | `test_telebirr_parser_extracts_normalized_fields` (Unit) |
| `AC-PAR-02` | **Given** OCR text from CBE mobile/web receipt (`Commercial Bank of Ethiopia`, `FT26...`, `Birr 850.00`), **When** `CbeReceiptParser.parse()` runs, **Then** extracts `FT` ref, destination account, amount, and UTC timestamp from `Africa/Addis_Ababa`. | `test_cbe_parser_extracts_ft_ref_and_utc_time` (Unit) |
| `AC-PAR-03` | **Given** unrecognized bank text, **When** `ReceiptParserFactory.resolve()` runs, **Then** throws `UnsupportedReceiptException`. | `test_parser_factory_throws_on_unknown_provider` (Unit) |
| `AC-PAR-04` | **Given** payer name in Amharic (`አበበ በቀለ`) or noisy Latin spacing, **When** normalized, **Then** NFC + whitespace/transliteration-aware fuzzy matcher scores >= threshold. | `test_parser_normalizes_amharic_and_latin_names` (Unit) |
| `AC-PAR-05` | **Given** OCR text from a photographed Telebirr or CBE confirmation **SMS text message** (`"Dear Abebe, You have received ETB 1,250.00 from 0911223344 on 10/12/2026 14:22..."`), **When** `TextMessageReceiptParser` parses it, **Then** creates a `FinancialVoucher` (`sourceType=SMS_TEXT`) extracting `destinationAccount`, `paidAt` (UTC), `amount=125000`, `customerName`, and `customerPhone=+251911223344`. | `test_sms_text_message_camera_ocr_parses_to_financial_voucher` (Unit) |

### `ReceiptReader`, `ReceiptMerger`, `ReceiptImage`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-MRG-01` | **Given** `QR(amount=500, ref=TX1)` and `OCR(amount=500, ref=TX1)`, **When** `ReceiptMerger.merge()` runs, **Then** marks fields `qrVerified=true` and raises confidence. | `test_receipt_merger_boosts_matching_qr_and_ocr` (Unit) |
| `AC-MRG-02` | **Given** `QR(amount=500)` and `OCR(amount=5000)` (tampered screenshot), **When** `ReceiptMerger.merge()` runs, **Then** flags `ReceiptQrMismatch` and blocks auto-verify. | `test_receipt_merger_flags_amount_or_ref_conflict` (Unit) |
| `AC-IMG-01` | **Given** uploaded JPEG/PNG bytes, **When** stored in MinIO, **Then** `sha256` and `perceptualHash` are computed; re-uploading an identical or slightly cropped re-photo triggers `DuplicateReceiptDetected`. | `test_receipt_image_sha256_and_phash_duplicate_flag` (Integration) |
| `AC-IMG-02` | **Given** an executable disguised as `.jpg` (invalid magic bytes), **When** uploaded, **Then** rejected/quarantined (`ImageStatus.quarantined`) before MinIO storage. | `test_receipt_image_rejects_invalid_mime_magic_bytes` (Security Unit) |

### `ValidationRule` Chain & `PaymentVerifier`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-VAL-01` | **Given** missing `transactionRef` or `confidence < threshold`, **When** `CompletenessRule.check()` runs, **Then** returns `fail(INCOMPLETE_RECEIPT)`. | `test_completeness_rule_rejects_low_confidence` (Unit) |
| `AC-VAL-02` | **Given** receipt destination `251911000000` != shop's registered account `251922999999`, **When** `DestinationRule.check()` runs, **Then** returns `fail(DESTINATION_MISMATCH)`. | `test_destination_rule_blocks_wrong_receiver` (Unit) |
| `AC-VAL-03` | **Given** receipt `paidAt` 45 mins old (window=15m) or 5 mins in the future, **When** `TimeWindowRule.check()` runs, **Then** returns `flagged(OUTSIDE_TIME_WINDOW)`. | `test_time_window_rule_flags_stale_and_future_receipts` (Unit) |
| `AC-VAL-04` | **Given** `AmountRule` with sale total `200.00` and receipt `150.00`, **When** checked, **Then** returns `fail(AMOUNT_MISMATCH)`. | `test_amount_rule_verifies_positive_and_expected` (Unit) |
| `AC-VAL-05` | **Given** `transactionRef = TX999` already used by a prior payment, **When** `DuplicateRule.check()` runs, **Then** returns `reject(DUPLICATE_TRANSACTION_REF)`. | `test_duplicate_rule_blocks_reused_transaction_ref` (Integration) |
| `AC-VFY-01` | **Given** `TelebirrVerifier` / `CbeVerifier` network timeout or 5xx, **When** `ProviderVerificationRule` runs, **Then** circuit breaker trips and payment transitions to `flagged` (never `verified`). | `test_provider_verifier_timeout_routes_to_flagged` (Integration) |
| `AC-VFY-02` | **Given** `ManualVerifier` fallback, **When** used, **Then** payment requires Manager role approval and emits `AuditRecord`. | `test_manual_verifier_requires_manager_approval` (Unit/RBAC) |
| `AC-VFY-03` | **Given** an incoming verification attempt with `(destinationAccount, paidAt, amount)` plus `customerName` and `customerPhone`, **When** any of account, timestamp window, or amount mismatches the provider/SMS record, **Then** verification routes to `flagged`; on match, all customer financial metadata persists masked in lists. | `test_verifier_matches_account_timestamp_amount_and_retains_customer_data` (Integration) |

### `PaymentIntegrationConfig`, `SmsConfirmationEvent`, `PaymentIntegrationService`, `PaymentVerifierRegistry`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-INTG-01` | **Given** `Merchant` saves Telebirr API credentials, **When** `GET /shops/{id}/payment-integrations` is called, **Then** stored ciphertext is encrypted via AES-256-GCM and response masks secrets (`****`) and emits `AuditRecord`. | `test_payment_integration_encrypts_and_masks_secrets` (Integration) |
| `AC-INTG-02` | **Given** `Cashier` or `Manager` attempts `PUT /shops/{id}/payment-integrations/telebirr` or `rotate-secret`, **When** authorized, **Then** returns HTTP `403 Forbidden` (Merchant role only). | `test_payment_integration_rbac_blocks_non_merchant_writes` (RBAC Integration) |
| `AC-INTG-03` | **Given** a receipt QR URL pointing to `http://127.0.0.1:8080/admin` or redirecting to `169.254.169.254`, **When** `OFFICIAL_RECEIPT_LOOKUP` runs, **Then** SSRF guard blocks request immediately and flags payment. | `test_payment_integration_ssrf_blocks_private_and_unlisted_hosts` (Security Unit) |
| `AC-INTG-04` | **Given** shop cascade `[1: MERCHANT_API, 2: SMS_CONFIRMATION_RELAY]` where `MERCHANT_API` times out and a matching `SmsConfirmationEvent` exists, **When** `PaymentVerifierRegistry` verifies, **Then** falls through to SMS relay match and verifies payment. | `test_payment_verifier_registry_cascade_failover_to_sms` (Integration) |
| `AC-INTG-05` | **Given** `/integrations/sms-confirmations` receives an invalid HMAC or replayed `bodySha256`, **When** ingested, **Then** rejects invalid signature (`401`) and deduplicates replays without double-matching. | `test_sms_relay_hmac_verification_and_replay_protection` (Integration) |
| `AC-INTG-06` | **Given** Merchant runs `POST /payment-integrations/{id}/test` dry-run probe, **When** executed, **Then** returns trace diagnostics without creating `PaymentRecord`, `Sale`, or `LedgerEntry` mutations. | `test_payment_integration_probe_is_read_only_and_audited` (Integration) |

### `QrRouter`, `ScannerService` & `QrHandler`s
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-QRR-01` | **Given** raw QR strings for Item, Telebirr Receipt, Merchant Request, MoR Voucher, Gift Voucher, and malicious `https://evil.example`, **When** passed to `QrRouter.route()`, **Then** each resolves to its exact handler and `UnknownQrHandler` returns safe plain text without opening URLs. | `test_qr_router_classifies_all_types_and_blocks_url_exec` (Unit) |

---

## 4. V1 Operational Extensions (Manual, Closing, Customers, Analytics, Traffic)

### `ManualPayment`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-MAN-01` | **Given** a Cashier entering a manual payment above configured limit without reason, **When** submitted, **Then** rejected for missing reason; valid entry above limit enters `PendingApproval`. | `test_manual_payment_enforces_reason_and_approval_limit` (Unit/RBAC) |
| `AC-MAN-02` | **Given** Cashier attempting to call `/manual-payments/{id}/approve`, **When** authorized, **Then** HTTP `403 Forbidden` (Manager/Merchant only). | `test_cashier_cannot_approve_manual_payment` (RBAC Integration) |

### `Customer`, `CustomerComment`, `DemandRequest`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-CUST-01` | **Given** `consentGiven = false`, **When** saving phone `+251911223344`, **Then** rejected with `ConsentRequiredException`; with `true`, normalizes `0911223344` -> `+251911223344` and merges duplicates. | `test_customer_consent_and_phone_normalization_merge` (Integration) |
| `AC-DEM-01` | **Given** 3 `DemandRequest` entries `"iPhone 15 charger"` (2 matched, 1 typo), **When** `DemandGapRule` runs, **Then** groups by item/category with request count and distinct customer count. | `test_demand_request_fuzzy_matching_and_grouping` (Unit) |
| `AC-CMT-01` | **Given** offline Flutter comment creation, **When** synced twice with same `idempotencyKey`, **Then** stored once with `channel=mobile`. | `test_customer_comment_offline_idempotent_sync` (Integration) |

### `DailyClosing` & `ClosingService`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-CLS-01` | **Given** an open `draft` sale, unuploaded `ReceiptImage`, or `manualPending` MoR voucher on `businessDate`, **When** `ClosingService.close()` runs without override, **Then** throws `ClosingPreconditionFailedException` listing exceptions. | `test_daily_closing_blocks_with_pending_exceptions` (Integration) |
| `AC-CLS-02` | **Given** `DailyClosing.status = locked`, **When** Manager tries to post a backdated sale to that date, **Then** rejected; only Merchant can call `reopen(reason)` which writes `AuditRecord`. | `test_daily_closing_lock_and_merchant_reopen_audit` (Integration) |

### `InsightService` & 6 `InsightRule`s
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-INS-01` | **Given** 30 units sold over 15 days (`velocity = 2/day`), `onHand = 8`, `leadDays = 5`, `safety = 4`, **When** `RestockRule` runs, **Then** `daysOfCover = 4.0`, `reorderPoint = 14`, flags urgent reorder. | `test_restock_rule_velocity_and_reorder_point` (Unit) |
| `AC-INS-02` | **Given** Batch X expires in 5 days, Batch Y in 25 days, **When** `NearExpiryRule(7d)` & `ExpiringSoonRule(30d)` run, **Then** Batch X triggers critical action alert; Batch Y triggers warning alert. | `test_expiry_rules_classify_7d_and_30d_windows` (Unit) |
| `AC-INS-03` | **Given** items with top velocity growth vs zero sales in 60 days, **When** `FastMovingRule` & `SlowMovingRule` run, **Then** accurately partitions fast movers and dead stock. | `test_fast_and_slow_moving_rules` (Unit) |

### `Camera`, `PeopleCounter`, `FootTrafficEvent`, `ConversionService`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-TRF-01` | **Given** 4 `in` events within a 3-second family-group window and 1 `paid` sale, **When** `ConversionService.build()` runs, **Then** reports `rawEntries=4`, `estimatedGroups=1`, `paid=1`, and excludes `draft` sales from `buyers`. | `test_conversion_service_group_window_and_draft_exclusion` (Unit) |

---

## 5. Section 30: MoR E-Invoice Compliance & Tax Reporting

### `EInvoiceGateway`, `SalesVoucher`, `VoucherLine`, `TaxService`, `TaxReportService`
| AC ID | Acceptance Criteria (Given / When / Then) | Aligned Test Case |
| :--- | :--- | :--- |
| `AC-MOR-01` | **Given** a reconciled sale, **When** `SandboxAdapter.submit(voucher)` succeeds, **Then** assigns monotonic gap-free `voucherNo`, stores `irn`, `rrn`, `qrPayload`, and sets `status=cleared`. | `test_voucher_clearance_assigns_sequential_no_and_irn` (Integration) |
| `AC-MOR-02` | **Given** MoR endpoint unreachable (circuit open / timeout), **When** `Outage Mode` is active, **Then** `voucher` saves with `isManual=true, status=manualPending, manualBookNo`, sale/stock still post, and `VoucherSyncWorker` clears it in order when online. | `test_voucher_outage_mode_queues_and_syncs_sequentially` (Integration) |
| `AC-MOR-03` | **Given** a `cleared` voucher, **When** `cancel(reason)` is called, **Then** original voucher remains preserved and a linked credit note/cancellation record is issued and netted in `TaxReportService.vat()`. | `test_voucher_cancellation_issues_credit_note_and_nets_vat` (Integration) |
| `AC-TAX-01` | **Given** dated `TaxRate` entries (`15%` before date T, `X%` after date T) + mixed standard/zero-rated/exempt items, **When** `TaxService.calculate()` runs, **Then** picks rate effective on `sale.createdAt` and computes exact `net + vat = gross`. | `test_tax_service_date_effective_rates_and_exemptions` (Unit) |
| `AC-TAX-02` | **Given** a locked `TaxPeriod`, **When** modifying a voucher or purchase invoice in that period, **Then** rejected with `TaxPeriodLockedException`. | `test_tax_period_lock_blocks_retroactive_edits` (Integration) |

---

## 6. Section 31 & V2 Plug-In Interfaces

| Class / Interface | Acceptance Criteria (`AC-V2-*`) | Aligned Test Case |
| :--- | :--- | :--- |
| `TheftDetector` & `SecurityFusionService` | **Given** `EasTagDetector` alarm + `WeightDoorDetector` weight increase within 10s and no posted sale, **When** `correlate()` runs, **Then** emits high-confidence `SecurityCase`; single weak signal emits low-priority flag only. | `test_security_fusion_correlates_multi_signal_cases` (Unit) |
| `AskedItemListener` | **Given** opt-in disabled on shop, **When** audio stream starts, **Then** throws `FeatureDisabledException` and stores zero raw audio. | `test_asked_item_listener_respects_opt_in_and_no_raw_audio` (Unit) |
| `AntiTheftGateAdapter` (`Rf`/`Am`) | **Given** `SalePosted` event, **When** received by gate subscriber, **Then** invokes `deactivate(tagId)` for sold tagged items. | `test_eas_adapter_deactivates_on_sale_posted` (Unit) |
| `DeliveryRequest` | **Given** delivery accepted -> dispatched -> cancelled, **When** transitioned, **Then** stock reserves on accept, deducts on dispatch, and releases reservation on cancel. | `test_delivery_stock_reservation_and_release` (Integration) |
| `Voucher` (Promo/Gift) | **Given** `Voucher(fixedAmount=50 ETB, maxUses=1)`, **When** redeemed twice, **Then** first reduces sale total + posts `Discounts` ledger line; second fails `VoucherAlreadyRedeemed`. | `test_promo_voucher_redemption_ledger_and_single_use` (Integration) |
