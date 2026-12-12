# Architectural Flow & Localhost High Availability (HA) Blueprint

---

## 1. End-to-End System Topology (Localhost HA + Edge + Mobile)

```mermaid
flowchart TB
    subgraph Clients["Client Layer (Offline-First)"]
        WEB["Web Admin & Cashier Portal\n(React / Next / Static Nginx)"]
        FLUTTER["Unified Flutter App\n(Seller & Merchant Modes)\nML Kit OCR + MobileScanner + Drift SQLite"]
        EDGE["Shop Edge Mini-PC\n(RTSP PeopleCounter + Sensor Gateway)"]
    end

    subgraph LocalhostLB["Localhost HA Ingress (:80 / :443)"]
        LB["Nginx / Traefik Load Balancer\nLeast-Conn + Active Healthchecks + TLS"]
    end

    subgraph AppCluster["Stateless Backend Cluster (Modular Monolith)"]
        API1["API Replica 1 (:8001)\n/health/live & /health/ready"]
        API2["API Replica 2 (:8002)\n/health/live & /health/ready"]
        WORKER["Async Worker Pool (x2)\nServer OCR + pHash + VoucherSync + Analytics"]
    end

    subgraph DataPlane["Durable Localhost Data Plane"]
        PGB["PgBouncer Connection Pool (:6432)"]
        PGP[("PostgreSQL Primary\nWAL + Sync Commit")]
        PGR[("PostgreSQL Read Replica\nReports & Analytics")]
        REDIS[("Redis AOF + Sentinel\nQueues, Rate Limits, Cache")]
        MINIO[("MinIO S3 Storage\nSSE Encrypted Receipt Images")]
    end

    subgraph External["External Providers (Circuit-Breakers + Allow-list)"]
        TELEBIRR["Telebirr / CBE Lookup / SMS"]
        MOR["MoR E-Invoice Clearance Gateway"]
    end

    WEB -->|HTTPS REST| LB
    FLUTTER -->|HTTPS REST + Idempotency-Key| LB
    EDGE -->|Device Token HTTPS| LB

    LB --> API1
    LB --> API2

    API1 --> PGB
    API2 --> PGB
    WORKER --> PGB
    PGB --> PGP
    PGP -.->|Streaming Replication| PGR

    API1 --> REDIS
    API2 --> REDIS
    WORKER --> REDIS

    API1 --> MINIO
    API2 --> MINIO
    WORKER --> MINIO

    API1 --> TELEBIRR
    API2 --> TELEBIRR
    WORKER --> MOR
    API1 --> MOR
```

---

## 2. Industry-Level High Availability (HA) in a Localhost Environment

Running on `localhost` (e.g., an in-shop mini-server, developer workstation, or on-premise Ethiopian retail host) often suffers from single-process crashes, abrupt power loss, connection exhaustion, or internet drops. Our localhost HA architecture eliminates single points of failure inside Docker Compose / local orchestration:

### 2.1 Zero-Downtime Multi-Replica API Tier
- **2+ Stateless API Replicas (`api-1`, `api-2`)** behind an L7 Load Balancer (`Nginx` / `Traefik`) on `localhost:8080` / `localhost:8443`:
  - `proxy_next_upstream error timeout http_502 http_503 http_504;` ensures automatic sub-second failover if one replica crashes or restarts during deployment.
  - Active/passive health probes:
    - `GET /health/live` -> process event loop alive.
    - `GET /health/ready` -> verifies PgBouncer, Redis `PING`, and MinIO bucket reachability before receiving traffic.
  - **Graceful Shutdown (`SIGTERM`)**: stop accepting new connections, drain in-flight requests (`<= 15s`), flush outbox/metrics, close pools cleanly.

### 2.2 PostgreSQL HA, Pooling & Crash-Safe Durability
- **PgBouncer** (`transaction` pooling mode, max client conns = 500, default pool = 40) prevents connection storms when API workers or background jobs burst.
- **PostgreSQL Primary + Streaming Read Replica** (on separate Docker volumes):
  - `synchronous_commit = on`, `wal_level = replica`, `max_wal_senders = 4`.
  - Heavy `ReportService` and `InsightService` read queries route to `PGR` (Read Replica), keeping checkout/posting (`SaleService.post()`) latency `< 30ms` on `PGP`.
  - Automated `pg_dump` / WAL-G local snapshot rotation to an external/secondary local mount.

### 2.3 Durable Queue, Object Storage & Outbox Pattern
- **Redis with `appendonly yes` (`appendfsync everysec`)**: Survives container restarts without losing queued OCR re-scans or MoR voucher sync jobs.
- **Transactional Outbox Table (`domain_outbox`)**: Events (`PaymentVerified`, `SalePosted`, `ReceiptImageUploaded`, `VoucherClearanceQueued`) are written in the *same PostgreSQL transaction* as the business mutation and relayed by a polling/NOTIFY dispatcher to Redis workers—guaranteeing **at-least-once** event delivery even if Redis restarts mid-request.
- **MinIO (S3-Compatible Object Storage)** with persistent local volume and server-side encryption: If MinIO is momentarily restarting, the API falls back cleanly (`503 Retry-After`) while the Flutter client keeps the compressed receipt image safely in its local Drift SQLite queue.

### 2.4 Power-Loss & Internet-Outage Resilience (Ethiopian Shop Reality)
- **UPS-safe DB writes**: `fsync = on` + `full_page_writes = on` in PostgreSQL protect against mid-write power cuts.
- **Internet Outage Continuity**:
  - Local LAN `localhost` / shop mini-PC continues serving Catalog, QR lookup, Item scanning, and Receipt capture.
  - External `PaymentVerifier` and `EInvoiceGateway` use **Circuit Breakers** (open after 5 consecutive failures for 30s, half-open probe):
    - If Telebirr/CBE lookup is unreachable -> mark payment `flagged` (or manager-approved `ManualPayment`).
    - If MoR clearance is unreachable -> engage **Outage Mode** (`SalesVoucher.isManual = true`, `status = manualPending`), post inventory & ledger immediately, and auto-sync when connectivity returns.

---

## 3. Core Architectural Flows (Sequence Diagrams)

### 3.0 Multi-Cashier Registration & Merchant Activation Flow

```mermaid
sequenceDiagram
    autonumber
    actor K as New Cashier (Flutter App)
    participant API as HA API (LB -> Replica)
    participant DB as PostgreSQL
    actor M as Merchant (Web Admin)

    K->>API: POST /cashiers/register (merchantCode/TIN, deviceId, profile)
    API->>DB: Insert CashierMembership(status=PENDING_ACTIVATION)
    API-->>K: Awaiting Merchant Activation (POS actions blocked 403)
    M->>API: GET /merchants/{id}/cashiers (views pending requests)
    M->>API: POST /merchants/{id}/cashiers/{cashierId}/activate
    API->>DB: BEGIN TX -> status=ACTIVE + AuditRecord(CASHIER_ACTIVATED) -> COMMIT
    API-->>K: Push/Poll Activated -> Cashier Unlocked for Orders & Camera Capture
    opt Later Deactivation
        M->>API: POST /merchants/{id}/cashiers/{cashierId}/deactivate
        API->>DB: status=DEACTIVATED + Revoke Active Tokens + AuditRecord
    end
```

### 3.1 Order Registration, Camera Receipt/SMS Capture, Item Prompt & Two-Way Posting

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor K as Active Cashier (Flutter App)
    participant CAM as Camera (QR + Receipt OCR + SMS Text OCR)
    participant API as HA API (LB -> Replica)
    participant MINIO as MinIO (S3)
    participant VFY as PaymentVerifier (Account + Timestamp + Amount)
    participant MOR as MoR EInvoiceGateway
    participant DB as PostgreSQL (ACID Tx)

    K->>API: POST /sales (active cashier check, optional customerName/Phone, idempotencyKey)
    API->>DB: Insert Order/Sale(status=draft)
    opt Cashier Registers Order Items First
        K->>API: POST /sales/{id}/lines + PATCH /sales/{id}/fees-tips (serviceFee, tipAmount)
        API->>DB: Update Sale(itemsSubtotal, serviceFee, tipAmount, grandTotal, status=itemsRegistered)
    end
    C->>K: Pays via Telebirr/CBE (shows graphical receipt OR SMS text message)
    K->>CAM: Point camera (QR + Receipt OCR + SMS Text Message Parser)
    CAM->>CAM: Auto-detect QR / graphical receipt / SMS text -> Build FinancialVoucher preview
    opt Order Has No Registered Items Yet
        CAM-->>K: PROMPT Cashier to Register / Scan Item(s) for this Order
        K->>API: POST /sales/{id}/lines + PATCH /sales/{id}/fees-tips
    end
    K->>K: Compress original image (200-500KB) + save to local Drift DB
    K->>API: POST /payments/{id}/receipt-images (multipart + client OCR/QR/SMS + idempotencyKey)
    API->>API: Validate MIME, compute SHA-256 & pHash; Server Re-OCR (Receipt + SMS) & QR Decode
    API->>MINIO: Store encrypted original ReceiptImage
    API->>DB: Persist FinancialVoucher (customerName, customerPhone, account, paidAt, amount)
    API->>VFY: Verify tuple (destinationAccount, paidAt timestamp, amount) + transactionRef (Circuit Breaker)
    alt Verification Succeeds & No Conflict
        VFY-->>API: Verified
        API-->>K: PaymentStatus=VERIFIED
    else Mismatch / Duplicate pHash / Timeout
        API-->>K: PaymentStatus=FLAGGED (Manager review required)
    end

    K->>API: POST /sales/{id}/confirm (idempotencyKey)
    API->>API: ReconciliationService (Payment.amount vs grandTotal = subtotal + serviceFee + tipAmount)
    API->>MOR: EInvoiceGateway.submit(SalesVoucher)
    alt MoR Cleared or Outage Mode
        MOR-->>API: IRN + RRN + QR (or manualPending)
        API->>DB: BEGIN TX -> Save Voucher + Two-Way Ledger (DR Cash/MoMo <-> CR Sales/VAT/ServiceFee/TipsPayable; DR COGS <-> CR Inventory) + FEFO StockBatch Deduct + Sale(posted) -> COMMIT
    end
    API-->>K: Order Posted + Printable/Shareable Voucher QR
```

### 3.2 Unified QR Router Flow (Zero-Mode Scanner)

```mermaid
flowchart LR
    SCAN["Camera Frame -> MobileScanner"] --> RAW["Raw QrPayload"]
    RAW --> H1{"Starts with INV1| + Valid HMAC?"}
    H1 -->|Yes| A1["ItemQrHandler -> Lookup Item & Add SaleLine"]
    H1 -->|No| H2{"Matches Telebirr / CBE Receipt QR Config?"}
    H2 -->|Yes| A2["PaymentReceiptQrHandler -> Extract Ref/URL -> ReceiptMerger"]
    H2 -->|No| H3{"Matches Merchant / Payer Request QR?"}
    H3 -->|Yes| A3["PaymentRequestQrHandler -> Prefill Destination/Amount"]
    H3 -->|No| H4{"Matches MoR Sales Voucher IRN/QR?"}
    H4 -->|Yes| A4["SalesVoucherQrHandler -> Verify for Return/Reprint"]
    H4 -->|No| H5{"Matches Discount/Gift Voucher Prefix?"}
    H5 -->|Yes| A5["GiftVoucherQrHandler -> Apply Discount Line"]
    H5 -->|No| A6["UnknownQrHandler -> Display Safe Plain Text Only (Never Auto-Open URL)"]
```

---

## 4. State Machine Enforcement

### Cashier Membership Lifecycle (`CashierStatus`)
`PENDING_ACTIVATION` -> `ACTIVE` (Merchant activate) <-> `DEACTIVATED` (Merchant deactivate/reactivate, audited + immediate session revocation).

### Order / Sale Lifecycle (`SaleStatus`)
`draft` -> `itemsRegistered` / `awaitingPayment` -> `awaitingItems` (if payment captured before items, triggers immediate item-registration prompt) -> `reconciled` -> `posted` (terminal; corrections via two-way reversing entries / credit notes). Any non-posted state may transition to `cancelled` (audited).

### Payment Lifecycle (`PaymentStatus`)
`captured` -> `parsed` -> `validated` -> `verified` -> `reconciled`.
Any failure in parsing, validation rules, QR/OCR merge conflict, duplicate `sha256`/`pHash`, or provider lookup routes to `flagged` (manager override possible with `AuditRecord`) or `rejected` (terminal for that attempt).
