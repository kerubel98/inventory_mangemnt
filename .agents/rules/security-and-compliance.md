---
description: Security, privacy, RBAC, fraud prevention, and Ethiopian MoR compliance rules.
---

# Security, Privacy & Compliance Rules

1. **QR Payload Untrusted Input Policy**:
   - Never execute, navigate to, or open a WebView for any URL decoded from a QR code on the Flutter client.
   - Send raw QR payloads to `POST /qr/resolve` or match against versioned signed prefixes (`INV1|...`) verified via HMAC-SHA256.
   - Backend verification fetches ONLY explicitly allow-listed Telebirr/CBE/MoR domains over TLS with SSRF protections (block private/loopback IP redirects).
2. **PII & Financial Data Protection**:
   - Mask customer phone numbers and bank/Telebirr account numbers in list endpoints and UI tables (e.g., `+2519****4321`, `1000****8912`).
   - Never log raw OCR text, full account numbers, customer phones, or auth tokens in application logs.
   - Require explicit `Customer.consentGiven` + `consentAt` before persisting customer contact records or sending restock SMS notifications.
3. **Immutable Audit Trail**:
   - Emit an append-only `AuditRecord` (with `actor`, `action`, `entityType`, `entityId`, `beforeJson`, `afterJson`, `deviceId`, `at`) for: price updates, VAT/tax changes, stock adjustments, manual payment creation/approval/rejection, payment override from `flagged`, daily closing lock/reopen, voucher cancellation, and role changes.
4. **Ethiopian Regulatory & Tax Boundaries**:
   - Store VAT rates (`15%` standard, exempt, zero-rated) in date-effective `TaxRate` tables—never hardcode tax rates in business logic.
   - Do not mark a `SalesVoucher` valid/cleared without an `irn`, `rrn`, and clearance `qrPayload` from `EInvoiceGateway`, unless `isManual == true` under audited `Outage Mode`.
   - Enforce sequential gap-free `voucherNo` per shop; cancellations issue linked credit notes rather than deleting or overwriting vouchers.
5. **Image Upload Hardening**:
   - Validate uploaded receipt photos by magic bytes (JPEG/PNG/WebP), maximum byte size, pixel dimension bounds, and optional ClamAV/content scan before writing to `MinIO`. Quarantine suspicious uploads (`ImageStatus.quarantined`).
