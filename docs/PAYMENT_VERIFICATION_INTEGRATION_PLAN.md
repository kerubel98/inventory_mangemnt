# Detailed Plan: Merchant Web Payment Verification Service Integration System

**Plan ID:** `PLAN-PAYMENT-VERIFICATION-INTEGRATION-2026-12-10`  
**Date:** 2026-12-10  
**Status:** `PLANNED` (Slice 4B — Extends [ITEM_SLICED_PLAN.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/ITEM_SLICED_PLAN.md))  
**Target Modules:** `backend/payment` (`PaymentIntegrationService`, `PaymentVerifierRegistry`), `backend/audit`, `web-admin` (`Payment Integrations Console`)  
**Governing EIMPS Invariants:** `INV-1` (Zero-Trust Verification), `INV-2` (Destination Lockdown), `INV-4` (SSRF & Allow-Listed URLs), `INV-5` (RBAC & Audit Trail), `INV-7` (Localhost HA Circuit Breakers)

---

## 1. Objective & Requirements

Provide a self-service **Payment Verification Service Integration System** inside the **Merchant Web Admin** (`/settings/payment-integrations`) so each Merchant / Shop can configure, secure, dry-run test, and monitor live verification channels for Ethiopian payment providers (**Telebirr**, **CBE Mobile/Web**, **CBE Birr**, and extensible future providers) without code deployments or hardcoded secrets.

### Supported Verification Channels (`VerificationChannelType`)
1. **`OFFICIAL_RECEIPT_LOOKUP`**: Server-side SSRF-safe HTTP fetch & parser against allow-listed Telebirr/CBE receipt verification endpoints using the QR URL or `transactionRef`.
2. **`MERCHANT_API`**: Direct provider merchant API integration (Telebirr SuperApp Merchant API / CBE Business API) using per-merchant encrypted API credentials, app key, and shortcode/till ID.
3. **`SMS_CONFIRMATION_RELAY`**: Paired Merchant Android device running a signed SMS listener (`Sender: 127` / `CBE`) that forwards incoming credit notifications to `POST /integrations/sms-confirmations` for deterministic matching on the **verification tuple `(destinationAccount, paidAt timestamp, amount)`** (plus `transactionRef` where present), while also matching photographed SMS `FinancialVoucher` captures and retaining `customerName` and `customerPhone`.
4. **`MANUAL_FALLBACK`**: Controlled fallback routing to `PaymentStatus.flagged` / `ManualPayment` when external rails are disabled or circuit-breakers are open.

### Verification Matching Tuple & Retained Financial Data
- Every verification channel (`MERCHANT_API`, `OFFICIAL_RECEIPT_LOOKUP`, `SMS_CONFIRMATION_RELAY`) MUST verify payments against the 3-part authoritative tuple:
  1. **Receiving Account (`destinationAccount`)**: Must match the shop's registered `PaymentIntegrationConfig.receivingAccountNo`.
  2. **Payment Timestamp (`paidAt`)**: Normalized to UTC from `Africa/Addis_Ababa` (UTC+3), matched within configured provider/window tolerance (`TimeWindowRule`).
  3. **Paid Amount (`amountSantim`)**: Matched against `Order.grandTotal` (`itemsSubtotal + vatTotal + serviceFee + serviceFeeVat + tipAmount`).
- **Retained Financial & Customer Data**: Persist `customerName` (`payerName`), `customerPhone` (`+251`), `payerAccountMasked`, `serviceFee`, `tipAmount`, and raw voucher text on `PaymentRecord` / `FinancialVoucher` (masked in list views per `INV-5`).

---

## 2. Pre-Development Audit Check

- Inspected `agent-handoffs/audit/master-audit.md`: Project is in pre-implementation specification phase (`0` open code defects).
- Must prevent known failure modes upfront:
  - Never accept `destinationAccount` or `allowListedHost` from cashier/POS sale requests (`INV-2`).
  - Never return decrypted API keys or webhook secrets in any `GET` response (`INV-5`).
  - Never follow HTTP redirects to private/loopback IP ranges during `OFFICIAL_RECEIPT_LOOKUP` (`INV-4`).

---

## 3. Architecture & Domain Model Additions

```mermaid
flowchart LR
    MWEB["Merchant Web Admin\n(Integrations Console)"] -->|Merchant RBAC + Audit| INT_API["PaymentIntegrationController"]
    SMS_APP["Paired Merchant Phone\n(Signed SMS Relay)"] -->|HMAC-SHA256 + DeviceToken| INT_API
    INT_API --> ENC["AES-256-GCM Envelope\nCredential Vault"]
    INT_API --> DB[("PostgreSQL\npayment_integration_configs\nsms_confirmation_events")]
    INT_API --> REDIS[("Redis\nCircuit Breakers & Health")]

    POS["Sale Receipt Validation"] --> REG["PaymentVerifierRegistry"]
    REG -->|1. Load Shop Config| DB
    REG -->|2. Check Circuit State| REDIS
    REG -->|3a. MERCHANT_API| API_V["Telebirr / CBE API Verifier"]
    REG -->|3b. RECEIPT_LOOKUP| SSRF_HTTP["SSRF-Guarded Allow-Listed Client"]
    REG -->|3c. SMS_RELAY| DB
    REG -->|4. Timeout / Fail| FLAGGED["PaymentStatus.flagged"]
```

### 3.1 New Domain Classes
- **`PaymentIntegrationConfig`**:
  - `id: UUID`, `merchantId`, `shopId`, `provider (telebirr|cbe|cbebirr|awash|dashen)`
  - `channelType: VerificationChannelType` (`OFFICIAL_RECEIPT_LOOKUP | MERCHANT_API | SMS_CONFIRMATION_RELAY | MANUAL_FALLBACK`)
  - `priorityOrder: int` (ordered verification cascade per shop, e.g., `MERCHANT_API (1)` -> `OFFICIAL_RECEIPT_LOOKUP (2)` -> `SMS_CONFIRMATION_RELAY (3)`)
  - `receivingAccountNo: String`, `receivingAccountName: String` *(Authoritative source for `DestinationRule`!)*
  - `allowListedHosts: List<String>` *(e.g. `transactioninfo.ethiotelecom.et`, `apps.cbe.com.et`)*
  - `encryptedCredentialsJson: String?` *(AES-256-GCM ciphertext; never exposed to clients)*
  - `smsSenderWhitelist: List<String>` *(e.g. `["127", "CBE"]`)*
  - `timeoutMs: int` *(default `4000`, max `8000`)*, `circuitFailureThreshold: int` *(default `5`)*
  - `isEnabled: bool`, `lastProbeStatus`, `lastProbeAt`, `updatedAt`
- **`SmsConfirmationEvent`**:
  - `id: UUID`, `shopId`, `deviceId`, `sender`, `maskedBody`, `bodySha256`, `parsedRef`, `destinationAccount`, `parsedAmountSantim`, `payerName?`, `payerPhone?`, `receivedAt`, `signatureValid: bool`, `matchedPaymentId?: UUID`
- **`IntegrationHealthProbe`**:
  - `provider`, `channelType`, `circuitState (CLOSED|OPEN|HALF_OPEN)`, `p95LatencyMs`, `successRate24h`, `lastErrorCode`
- **`PaymentIntegrationService`**:
  - `upsertConfig(shopId, dto, actor)` -> validates host allow-list, encrypts credentials, writes `AuditRecord`.
  - `rotateCredentials(configId, newSecrets, actor)` -> atomic key rotation + `AuditRecord`.
  - `testIntegration(configId, sampleRefOrQr, actor)` -> runs isolated dry-run probe without mutating sales/ledger.
  - `pairSmsRelayDevice(shopId, deviceName, actor)` -> issues single-use pairing QR + HMAC shared secret.
  - `ingestSmsConfirmation(payload, signature, deviceId)` -> verifies HMAC, parses Telebirr/CBE SMS, persists `SmsConfirmationEvent` (unique on `(provider, parsedRef)`), auto-reconciles waiting `flagged` payments if matched!
  - `getHealthMatrix(shopId)` -> aggregates Redis circuit-breaker state + 24h probe metrics.

### 3.2 Database Tables (`PostgreSQL`)
- `payment_integration_configs`: `(id PK, merchant_id, shop_id, provider, channel_type, priority_order, receiving_account_no, receiving_account_name, allow_listed_hosts JSONB, encrypted_credentials BYTEA, key_version INT, sms_sender_whitelist JSONB, timeout_ms INT, is_enabled BOOLEAN, UNIQUE(shop_id, provider, channel_type))`
- `sms_relay_devices`: `(id PK, shop_id, device_name, secret_hash CHAR(64), hmac_key_encrypted BYTEA, is_active BOOLEAN, last_seen_at TIMESTAMPTZ)`
- `sms_confirmation_events`: `(id PK, shop_id, device_id, provider, sender, parsed_ref, parsed_amount_santim BIGINT, body_sha256 CHAR(64) UNIQUE, matched_payment_id UUID NULL, received_at TIMESTAMPTZ)`

### 3.3 REST API Endpoints (Merchant Web & SMS Relay)
| Method | Endpoint | Role | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/shops/{shopId}/payment-integrations` | Merchant, Manager (read-only) | List configured channels, masked accounts (`****4321`), and circuit health |
| `PUT` | `/shops/{shopId}/payment-integrations/{provider}` | Merchant only | Create/update provider channel, receiving account, allow-list, and encrypted secrets |
| `POST` | `/shops/{shopId}/payment-integrations/{id}/rotate-secret` | Merchant only | Rotate API key/webhook secret or SMS HMAC key (audited) |
| `POST` | `/shops/{shopId}/payment-integrations/{id}/test` | Merchant, Manager | Dry-run live verification against a test ref/QR without affecting sales |
| `POST` | `/shops/{shopId}/sms-devices/pair` | Merchant only | Generate pairing token for authorized shop Android SMS relay |
| `DELETE` | `/shops/{shopId}/sms-devices/{deviceId}` | Merchant only | Revoke compromised SMS relay device immediately |
| `POST` | `/integrations/sms-confirmations` | Paired Device (HMAC) | Ingest signed Telebirr/CBE SMS confirmation |
| `GET` | `/shops/{shopId}/payment-integrations/health` | Merchant, Manager | Circuit-breaker states, 24h success rate, and p95 latency |

---

## 4. Merchant Web Admin UI Plan (6-Color Palette Aligned)

Accessible via Sidebar -> **Payment Integrations** (`#657166` nav rail, `#DAEBE3` canvas, `#FDE8D3` highlight cards, `#99CDD8` live probe/active indicators, `#F3C3B2` circuit-open / mismatch warnings):
1. **Provider Health Matrix**: Cards for **Telebirr**, **CBE**, **CBE Birr**, and **SMS Relay** displaying `Circuit: CLOSED / OPEN`, 24h verification rate, p95 latency, and configured receiving account (masked).
2. **Configuration & Cascade Drawer**:
   - Bind official **Receiving Account Number** & **Account Holder Name** (fed directly into `DestinationRule`).
   - Drag/order verification cascade (e.g., `1. Merchant API` -> `2. Receipt Lookup` -> `3. SMS Relay`).
   - Encrypted Secret inputs (write-only fields showing `••••••••` once saved).
   - Host allow-list editor with SSRF validation badge.
3. **Live Sandbox Probe Runner**: Form accepting a sample `transactionRef` or QR string, executing `testIntegration()`, and displaying exact step-by-step trace (`SSRF Check ✓ -> Provider Lookup 310ms ✓ -> Amount/Destination Match ✓`).
4. **SMS Relay Monitor & Pairing Modal**: Native `<dialog>` showing pairing QR for the merchant's shop phone + live table of recent `SmsConfirmationEvent` matches.

---

## 5. Verification, Testing Criteria & Audit Scope

- **Unit & Integration Tests**: Mapped 1:1 to `AC-INTG-01..06` in [CLASS_ACCEPTANCE_TESTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md):
  - Secret encryption & masking (`GET` never leaks plaintext keys).
  - RBAC enforcement (`Cashier` & `Manager` blocked from mutating secrets/accounts).
  - SSRF block test (redirect to `127.0.0.1` / `169.254.169.254` or non-allowlisted host rejected).
  - Cascade failover (`MERCHANT_API` timeout -> falls through to `SMS_CONFIRMATION_RELAY` -> matches `SmsConfirmationEvent` -> `verified`; all fail -> `flagged`).
  - SMS HMAC signature verification & replay prevention (`bodySha256` unique constraint).
  - `AuditRecord` emitted on every config/secret/device change.
- **Audit Scope for `/audit`**:
  - Files: `backend/payment/integration/*`, `web-admin/src/features/payment-integrations/*`
  - Endpoints: `/shops/*/payment-integrations*`, `/integrations/sms-confirmations`
  - Invariants: `INV-1`, `INV-2`, `INV-4`, `INV-5`, `INV-7`.
