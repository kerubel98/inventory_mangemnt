---
name: ocr-qr-camera-pipeline
description: >-
  Use this skill when building or modifying the embedded Flutter camera scanner,
  on-device ML Kit OCR, server-side PaddleOCR/Tesseract pre-processing, Telebirr/CBE
  receipt parsers, ReceiptMerger, pHash duplicate checks, or the unified QrRouter.
---

# Embedded Camera OCR & Unified QR Router Pipeline

Follow [OCR_QR_CAMERA_SPEC.md](../../../docs/OCR_QR_CAMERA_SPEC.md) strictly.

## Steps

1. **Single-Stream Embedded Camera & Item Prompt (Flutter)**:
   - Never force the cashier to pick a scan mode. Wire `CameraController` / `mobile_scanner` + ML Kit TextRecognizer through a frame-throttled Dart `Isolate` (`150–250ms` interval) so preview stays at 60 FPS.
   - Parse both graphical receipts AND **photographed SMS text messages** (`TelebirrSmsTextParser`, `CbeSmsTextParser`) into structured `FinancialVoucher` records tied to orders and received funds.
   - If the Cashier captures a payment/SMS image on an order with zero registered items, immediately prompt the Cashier to register/scan item(s) before reconciliation.
   - Enforce blur/glare checks (Laplacian variance + highlight clipping) and 2-frame stability before auto-capture.
   - Compress captured receipt photos to `200–500 KB` (`<= 1600px` long edge, JPEG/WebP `q=82`) and enqueue in local Drift SQLite with a UUID `idempotencyKey` before uploading.
2. **Unified QrRouter Security**:
   - Route decoded QR strings through `ItemQrHandler` -> `SalesVoucherQrHandler` -> `GiftVoucherQrHandler` -> `PaymentReceiptQrHandler` -> `PaymentRequestQrHandler` -> `UnknownQrHandler`.
   - Verify HMAC signatures on `INV1|...` payloads. Never auto-open external URLs or load unknown QR URLs in a WebView.
3. **Zero-Trust Server Re-OCR & Fraud Hashing**:
   - Validate uploaded image magic bytes (`JPEG`/`PNG`/`WebP`) before MinIO SSE storage; quarantine invalid uploads.
   - Compute `sha256` and 64-bit `dHash`/`pHash`; flag `DuplicateReceiptDetected` when `HammingDistance <= 6`.
   - Pre-process with EXIF orientation -> deskew -> CLAHE -> unsharp mask before running PaddleOCR/Tesseract (`eng+amh`) and `pyzbar`/`ZXing`.
4. **QR + OCR Merge, Verification Tuple & Ethiopian Normalization**:
   - Normalize ETB strings, convert `Africa/Addis_Ababa` (UTC+3) timestamps to UTC, and apply Unicode NFC + fuzzy matching on Amharic/Latin names.
   - Extract and verify by **`(destinationAccount, paidAt timestamp, amount)`** (+ `transactionRef`), while retaining `customerName` and `customerPhone` (`+251` normalized).
   - Run `ReceiptMerger`: QR fields win and are UI-locked; any amount/ref discrepancy triggers `ReceiptQrMismatch` -> `PaymentStatus.flagged`.
5. **Verify**:
   - Run all `AC-PAR-*`, `AC-MRG-*`, `AC-IMG-*`, and `AC-QRR-*` tests against real/synthetic glare, skewed, Ethiopic, and tampered receipt fixtures.
