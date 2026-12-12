-- EIMPS Authoritative PostgreSQL 16 Schema (ACID + Immutability Triggers)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS merchants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  tin TEXT NOT NULL UNIQUE,
  merchant_code TEXT NOT NULL UNIQUE,
  service_fee_bps INT NOT NULL DEFAULT 0 CHECK (service_fee_bps >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cashier_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id),
  shop_id UUID REFERENCES shops(id),
  cashier_user_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  device_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING_ACTIVATION', 'ACTIVE', 'DEACTIVATED')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_by TEXT,
  activated_at TIMESTAMPTZ,
  deactivated_by TEXT,
  deactivated_at TIMESTAMPTZ,
  UNIQUE (merchant_id, cashier_user_id)
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id),
  parent_id UUID REFERENCES categories(id),
  name TEXT NOT NULL,
  default_vat_rate NUMERIC(5,4) NOT NULL DEFAULT 0.1500
);

CREATE TABLE IF NOT EXISTS locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shops(id),
  parent_id UUID REFERENCES locations(id),
  code TEXT NOT NULL,
  location_type TEXT NOT NULL CHECK (location_type IN ('Warehouse', 'Zone', 'Shelf', 'Bin')),
  UNIQUE (shop_id, code)
);

CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  price_santim BIGINT NOT NULL CHECK (price_santim >= 0),
  cost_santim BIGINT NOT NULL CHECK (cost_santim >= 0),
  vat_rate NUMERIC(5,4) NOT NULL DEFAULT 0.1500,
  category_id UUID REFERENCES categories(id),
  default_location_id UUID REFERENCES locations(id),
  qr_version INT NOT NULL DEFAULT 1,
  qr_signature TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (merchant_id, sku)
);

CREATE TABLE IF NOT EXISTS stock_levels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id),
  location_id UUID NOT NULL REFERENCES locations(id),
  quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reorder_level NUMERIC(12,3) NOT NULL DEFAULT 5,
  UNIQUE (item_id, location_id)
);

CREATE TABLE IF NOT EXISTS stock_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id),
  location_id UUID NOT NULL REFERENCES locations(id),
  batch_no TEXT NOT NULL,
  expiry_date DATE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  quantity_on_hand NUMERIC(12,3) NOT NULL CHECK (quantity_on_hand >= 0),
  unit_cost_santim BIGINT NOT NULL CHECK (unit_cost_santim >= 0)
);

CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT NOT NULL,
  shop_id UUID NOT NULL REFERENCES shops(id),
  cashier_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'itemsRegistered', 'awaitingPayment', 'awaitingItems', 'reconciled', 'posted', 'cancelled')),
  items_subtotal_santim BIGINT NOT NULL DEFAULT 0,
  vat_total_santim BIGINT NOT NULL DEFAULT 0,
  service_fee_santim BIGINT NOT NULL DEFAULT 0,
  service_fee_vat_santim BIGINT NOT NULL DEFAULT 0,
  tip_amount_santim BIGINT NOT NULL DEFAULT 0,
  grand_total_santim BIGINT NOT NULL DEFAULT 0,
  customer_name TEXT,
  customer_phone TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sale_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES sales(id),
  item_id UUID NOT NULL REFERENCES items(id),
  quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  unit_price_santim BIGINT NOT NULL,
  line_total_santim BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_integration_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id),
  shop_id UUID NOT NULL REFERENCES shops(id),
  provider TEXT NOT NULL,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('OFFICIAL_RECEIPT_LOOKUP', 'MERCHANT_API', 'SMS_CONFIRMATION_RELAY', 'MANUAL_FALLBACK')),
  priority_order INT NOT NULL DEFAULT 1,
  receiving_account_no TEXT NOT NULL,
  receiving_account_name TEXT NOT NULL,
  allow_listed_hosts JSONB NOT NULL DEFAULT '[]'::jsonb,
  encrypted_credentials BYTEA,
  sms_sender_whitelist JSONB NOT NULL DEFAULT '[]'::jsonb,
  timeout_ms INT NOT NULL DEFAULT 4000,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (shop_id, provider, channel_type)
);

CREATE TABLE IF NOT EXISTS sms_confirmation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES shops(id),
  device_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  sender TEXT NOT NULL,
  parsed_ref TEXT,
  destination_account TEXT NOT NULL,
  parsed_amount_santim BIGINT NOT NULL,
  payer_name TEXT,
  payer_phone TEXT,
  body_sha256 CHAR(64) NOT NULL UNIQUE,
  matched_payment_id UUID,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES sales(id),
  provider TEXT NOT NULL,
  transaction_ref TEXT NOT NULL,
  amount_santim BIGINT NOT NULL CHECK (amount_santim > 0),
  payer_name TEXT,
  payer_phone TEXT,
  payer_account_masked TEXT,
  destination_account TEXT NOT NULL,
  destination_name TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  source_channel TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('captured', 'parsed', 'validated', 'verified', 'rejected', 'flagged', 'reconciled')),
  validation_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (provider, transaction_ref)
);

CREATE TABLE IF NOT EXISTS financial_vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES sales(id),
  payment_id UUID REFERENCES payments(id),
  receipt_image_id UUID,
  source_type TEXT NOT NULL CHECK (source_type IN ('SMS_TEXT', 'RECEIPT_IMAGE', 'QR_VOUCHER')),
  provider TEXT NOT NULL,
  transaction_ref TEXT NOT NULL,
  destination_account TEXT NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL,
  amount_santim BIGINT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  raw_text TEXT NOT NULL,
  confidence NUMERIC(4,3) NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipt_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID REFERENCES payments(id),
  sale_id UUID NOT NULL REFERENCES sales(id),
  shop_id UUID NOT NULL REFERENCES shops(id),
  captured_by TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  perceptual_hash CHAR(16) NOT NULL,
  capture_mode TEXT NOT NULL CHECK (capture_mode IN ('RECEIPT', 'SMS_MESSAGE')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'uploaded', 'scanned', 'quarantined', 'archived')),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sales_vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL UNIQUE REFERENCES sales(id),
  shop_id UUID NOT NULL REFERENCES shops(id),
  voucher_no BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'cleared', 'rejected', 'manualPending', 'cancelled')),
  irn TEXT,
  rrn TEXT,
  qr_payload TEXT,
  is_manual BOOLEAN NOT NULL DEFAULT false,
  manual_book_no TEXT,
  net_santim BIGINT NOT NULL,
  vat_santim BIGINT NOT NULL,
  gross_santim BIGINT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, voucher_no)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount_santim BIGINT NOT NULL CHECK (amount_santim > 0),
  direction TEXT NOT NULL CHECK (direction IN ('INFLOW', 'REVERSAL', 'OUTFLOW', 'TIP_PAYOUT')),
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES items(id),
  location_id UUID NOT NULL REFERENCES locations(id),
  batch_id UUID REFERENCES stock_batches(id),
  quantity_delta NUMERIC(12,3) NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('sale', 'purchase', 'adjustment', 'transfer', 'writeOff')),
  reference_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  device_id TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS idempotency_records (
  key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-Only Immutability Triggers (INV-5 & INV-6)
CREATE OR REPLACE FUNCTION eimps_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'EIMPS_IMMUTABILITY_VIOLATION: % is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION eimps_block_mutation();

DROP TRIGGER IF EXISTS trg_stock_movements_immutable ON stock_movements;
CREATE TRIGGER trg_stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION eimps_block_mutation();

DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log;
CREATE TRIGGER trg_audit_log_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION eimps_block_mutation();
