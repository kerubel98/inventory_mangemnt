# High-Performance Embedded Camera, Accurate OCR & Unified QR Reader Specification

---

## 1. Performance & Accuracy Targets

| Metric | Target | Enforcement Mechanism |
| :--- | :--- | :--- |
| **Live Camera Preview** | Smooth 60 FPS (zero UI jank) | Frame-throttled `Isolate` (`150ms–250ms` interval); drop busy frames |
| **Item QR Scan-to-Line** | `< 120 ms` (offline cache) | Local Drift SQLite index + HMAC verify on-device |
| **On-Device Receipt Preview** | `< 350 ms` | Google ML Kit Text Recognition + Barcode Scanner in single pass |
| **Compressed Upload Payload** | `200 KB – 500 KB` | WebP/JPEG `q=82`, max long-edge `1600px` (preserves crisp small text) |
| **Server Re-OCR + QR Verification** | `< 1,200 ms` p95 | Pre-processed (CLAHE + deskew) PaddleOCR/Tesseract `eng+amh` + ZXing |
| **Duplicate / Re-Photo Detection** | `100%` exact + `< 2%` false positive | `SHA-256` exact match + 64-bit `dHash`/`pHash` (Hamming distance `<= 6`) |

---

## 2. Embedded Flutter Camera Pipeline (Single-Stream Architecture)

The cashier never opens an external camera app and never toggles between "Item QR mode" and "Receipt mode". One embedded `UnifiedScannerView` runs continuously:

```mermaid
flowchart LR
    CAM["CameraX / AVFoundation\n1080p YUV420 Stream"] --> THROTTLE["Frame Gate\n(1 frame / 200ms)"]
    THROTTLE --> QR["ML Kit Barcode / MobileScanner\n(QR ROI Priority)"]
    THROTTLE --> BLUR["Blur & Glare Check\n(Laplacian Variance + Highlight %)"]
    QR -->|QR Found| ROUTER["QrRouter (Chain of Responsibility)"]
    ROUTER -->|Item / Voucher / Gift| INSTANT["Instant Cart Action (< 120ms)"]
    ROUTER -->|Payment Receipt QR| CAPTURE_HINT["Lock QR Payload + Trigger Steady Capture"]
    BLUR -->|Steady 3 Frames| OCR_ISO["Background Isolate\nML Kit TextRecognizer"]
    OCR_ISO --> PARSE["ReceiptParserFactory\n(Graphical Receipt OR SMS Text Message)"]
    CAPTURE_HINT --> MERGE["ReceiptMerger (QR Wins)"]
    PARSE --> VOUCHER["FinancialVoucher Builder\n(Account, Timestamp, Amount, Name, Phone)"]
    VOUCHER --> MERGE
    MERGE --> ITEM_CHK{"Order Has Items\nRegistered?"}
    ITEM_CHK -->|No| PROMPT["Prompt Cashier:\nRegister / Scan Item(s)"]
    ITEM_CHK -->|Yes| REVIEW["Review Screen\n(QR Fields LOCKED, SMS/OCR Editable)"]
    PROMPT --> REVIEW
```

### 2.1 Handling Phone-Screen Glare, Moiré & Skew
Cashiers frequently photograph a Telebirr or CBE receipt displayed on a customer's cracked or glossy phone screen:
1. **Exposure & Focus Control**: Tap-to-focus + slight `-0.3 EV` exposure bias prevents white-screen blowouts on bright OLED phones.
2. **Stability & Sharpness Gate**: Auto-capture triggers only when:
   - Laplacian variance `> threshold` (rejects motion blur),
   - Center-frame luminance saturation `< 15%` (warns user: *"Tilt slightly to reduce glare"*),
   - Parsed `amount` and `transactionRef` match across **2 consecutive frames** OR a valid receipt QR is locked.
3. **Still-Image Fallback**: If live stream fails to lock QR due to screen refresh moiré, the cashier taps Capture; the app runs high-res still-frame barcode + OCR decoding on the `1600px` photo (and allows gallery pick when policy permits).

### 2.2 Compression & Local Offline Queue
- **Original-Preserve Rule**: Capture full-resolution frame, downscale proportionally ONLY if longest edge `> 1600px`, encode as JPEG/WebP (`quality: 82`, target `200–500 KB`) so small Amharic/English digits remain sharp.
- Save `(compressedImagePath, rawOcrText, qrRaw, idempotencyKey)` immediately into local **Drift (SQLite)** before attempting upload. Retries use exponential backoff (`2s, 4s, 8s, 30s`).

### 2.3 Camera SMS Text-Message Parsing & Order Item Prompt
1. **SMS / Text-Message OCR Mode (Auto-Detected)**: Customers frequently display a Telebirr or CBE confirmation **SMS text message** rather than a QR receipt. `ReceiptParserFactory` includes `TelebirrSmsTextParser` and `CbeSmsTextParser` (`TextMessageReceiptParser`) that detect SMS prose patterns (`"Dear ..."`, `"credited"`, `"Your account"`, `"Transaction number"`, `"ETB"`) and parse them into a **`FinancialVoucher`** (`sourceType: SMS_TEXT`) tied to the order and received funds.
2. **Captured Financial Tuple & Customer Metadata**: Both graphical receipts and photographed SMS messages extract and retain:
   - **Verification Tuple**: `destinationAccount`, `paidAt` timestamp (UTC+3 -> UTC), `amount` (santim), and `transactionRef`.
   - **Customer & Fee Context**: `customerName` (`payerName`), `customerPhone` (`+251` normalized), `payerAccountMasked`, plus order `serviceFee` and `tipAmount`.
3. **Mandatory Post-Capture Item Registration Prompt**: Whenever the Cashier snaps a payment receipt or SMS text message for an order with zero registered items (`Sale.lines.isEmpty`), the Flutter app immediately prompts the Cashier to **register or scan item(s)** onto the order and compute `serviceFee` + `tipAmount` before reconciliation.

---

## 3. Server-Side High-Accuracy Image-to-Text & QR Pipeline

Because the backend **never trusts client OCR**:

1. **Ingress Security Check**: Verify magic bytes (`FF D8 FF` JPEG, `89 50 4E 47` PNG, `52 49 46 46` WebP), dimension bounds, max `5 MB`. Quarantine anomalies (`ImageStatus.quarantined`).
2. **Dual Fraud Hashing**:
   - `sha256`: Detects exact file re-uploads across sales.
   - `perceptualHash` (64-bit `dHash`/`pHash` on grayscale `9x8` / `32x32` DCT): Detects cropped, brightened, or re-photographed copies of a previously used receipt (`HammingDistance <= 6` -> emits `DuplicateReceiptDetected` and marks `PaymentStatus.flagged`).
3. **Adaptive Image Pre-Processing (OpenCV / Pillow)**:
   - Auto-orient via EXIF -> Deskew (Hough line / minAreaRect) -> Convert to L-channel -> **CLAHE** (Contrast Limited Adaptive Histogram Equalization) to neutralize screen glare shadows -> Unsharp mask -> Bicubic 2x upscale if text height `< 20px`.
4. **Multi-Engine Extraction**:
   - **QR Decode**: Run `pyzbar` + `ZXing` on both raw image and CLAHE-enhanced crop.
   - **Text OCR**: Run **PaddleOCR** (or **Tesseract 5 LSTM** with `eng+amh` traineddata) returning bounding boxes + line-level confidence scores.
5. **Config-Driven Provider Parsers (`ReceiptParserFactory`)**:
   - Patterns stored in versioned JSON (`telebirr_v3`, `cbe_v4`) hot-reloaded from DB/Redis without redeploying mobile or backend binaries.

### 3.1 Ethiopian Normalization Rules
- **Currency**: Strip `ETB`, `Birr`, `ብር`, spaces, and thousands commas; normalize `1,250.5` -> `125050` santim (`BIGINT`). Reject negative or zero totals.
- **Dates & Timezones**: Parse `DD/MM/YYYY HH:mm`, `YYYY-MM-DD HH:mm:ss`, `DD-MMM-YYYY` in `Africa/Addis_Ababa` (UTC+3) and convert to UTC `TIMESTAMPTZ`. If an Ethiopian Calendar (EC) marker is detected, run `EthiopicChronology` -> Gregorian UTC conversion before `TimeWindowRule`.
- **Amharic & Latin Names**: Apply Unicode `NFC` normalization, collapse whitespace, strip honorifics (`Mr.`, `Ato`, `W/ro`, `አቶ`), and compare using Jaro-Winkler / token-set fuzzy similarity (`>= 0.82`).

---

## 4. `ReceiptMerger` Precedence Matrix

| Scenario | QR Value | OCR Value | Merger Outcome | Status |
| :--- | :--- | :--- | :--- | :--- |
| Both present & equal | `TX123`, `500.00` | `TX123`, `500.00` | Confidence boosted (`0.99`), fields **QR-Locked** | Proceeds to `PaymentVerifier` |
| QR present, OCR partial/noisy | `TX123`, `500.00` | `TX1Z3`, `500.00` | **QR wins**, `TX123` locked, OCR typo ignored | Proceeds to `PaymentVerifier` |
| QR present, OCR disagrees cleanly | `TX123`, `500.00` | `TX123`, `5000.00` | **Conflict!** Emits `ReceiptQrMismatch` | `PaymentStatus.flagged` (Manager Review) |
| No QR on receipt | `null` | `TX123`, `500.00` | OCR fields editable on Review Screen | Proceeds to `ValidationRule` + `PaymentVerifier` |

---

## 5. Unified `QrRouter` Specification (Section 31.1)

Ordered Chain of Responsibility (`firstWhere(canHandle)`):
1. **`ItemQrHandler`**: Matches `^INV1\|([^|]+)\|([^|]+)\|([a-fA-F0-9]+)$`. Verifies HMAC checksum; looks up live item + current ETB price + shelf code; adds/increments `SaleLine`.
2. **`SalesVoucherQrHandler`**: Matches MoR clearance IRN/RRN verification URL or prefix -> opens Return / Reprint / Credit Note lookup.
3. **`GiftVoucherQrHandler`**: Matches `^VCH1\|...` -> applies discount voucher to active sale.
4. **`PaymentReceiptQrHandler`**: Matches configured Telebirr / CBE / Bank receipt QR regex or allow-listed domain -> extracts ref/URL and routes to `ReceiptReader` / `PaymentVerifier` (backend fetch ONLY!).
5. **`PaymentRequestQrHandler`**: Matches merchant till / customer payer QR -> prefills destination & expected amount.
6. **`UnknownQrHandler`**: Fallback — renders sanitized plain text in a copy-safe modal; **strictly prohibits auto-opening URLs or WebViews**.
