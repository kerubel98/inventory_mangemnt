/**
 * PostgreSQL ACID Repository & Unit-of-Work Adapter (compatible with `pg.Pool`).
 * Maps 1:1 to `code/infra/postgres/schema.sql` enforcing FEFO row locks (SELECT FOR UPDATE),
 * active CashierMembership checks, Two-Way Ledger writes, and idempotency_records.
 */
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import type { CashierMembership, Category, Item, Merchant, Shop, StorageLocation } from '../catalog/catalog.ts';
import type { StockBatch } from '../inventory/inventory.ts';
import type { LedgerEntry } from '../ledger/ledger.ts';
import type { PaymentIntegrationConfig } from '../payment/integrations.ts';
import type { Sale } from '../sale/sale.ts';
import type { SalesVoucher } from '../voucher/voucher.ts';

export interface PgQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface PgClientLike {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<PgQueryResult<T>>;
  release(): void;
}

export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Normalizes deterministic domain slug IDs (e.g. 'm-addis-01', 'shop-bole-01') to valid RFC-4122 UUIDs
 * so PostgreSQL `UUID` columns in schema.sql accept both seeded slugs and randomUUID()s cleanly (AUD-CODE-008).
 */
export function toPgUuid(id: string): string {
  if (UUID_REGEX.test(id)) return id.toLowerCase();
  const hex = createHash('sha256').update(`eimps-uuid:${id}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function createPgPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
  });
}

export class PostgresUnitOfWork {
  private readonly pool: PgPoolLike;

  constructor(pool: PgPoolLike) {
    this.pool = pool;
  }

  /**
   * Executes SaleService.post() inside a single PostgreSQL ACID transaction (INV-6).
   */
  async postSaleAtomically(params: {
    saleId: string;
    shopId: string;
    merchantId: string;
    cashierUserId: string;
    idempotencyKey: string;
    requestHash: string;
    lines: Array<{ itemId: string; quantity: number }>;
    voucher: SalesVoucher;
    ledgerEntries: LedgerEntry[];
    saleDetails?: {
      orderNumber: string;
      customerName: string | null;
      customerPhone: string | null;
      itemsSubtotalSantim: number;
      vatTotalSantim: number;
      serviceFeeSantim: number;
      serviceFeeVatSantim: number;
      tipAmountSantim: number;
      grandTotalSantim: number;
      lineDetails?: Array<{ itemId: string; quantity: number; unitPriceSantim: number; lineTotalSantim: number }>;
    };
  }): Promise<{ fromIdempotencyCache: boolean; cachedBody?: unknown }> {
    const client = await this.pool.connect();
    const saleUuid = toPgUuid(params.saleId);
    const shopUuid = toPgUuid(params.shopId);
    const merchantUuid = toPgUuid(params.merchantId);
    const voucherUuid = toPgUuid(params.voucher.id);

    try {
      await client.query('BEGIN');

      // 1. Check idempotency_records inside transaction
      const idem = await client.query<{ response_body: unknown }>(
        'SELECT response_body FROM idempotency_records WHERE key = $1',
        [`postSale:${params.idempotencyKey}`]
      );
      if (idem.rows.length > 0) {
        await client.query('COMMIT');
        return { fromIdempotencyCache: true, cachedBody: idem.rows[0].response_body };
      }

      // 2. Verify ACTIVE CashierMembership
      const membership = await client.query<{ status: string }>(
        'SELECT status FROM cashier_memberships WHERE merchant_id = $1 AND cashier_user_id = $2',
        [merchantUuid, params.cashierUserId]
      );
      if (membership.rows[0]?.status !== 'ACTIVE') {
        throw new Error('FORBIDDEN_CASHIER_INACTIVE');
      }

      // 3. Ensure parent `sales` & `sale_lines` rows exist before FK child inserts (AUD-CODE-008)
      const sd = params.saleDetails;
      await client.query(
        `INSERT INTO sales (
           id, order_number, shop_id, cashier_id, status,
           items_subtotal_santim, vat_total_santim, service_fee_santim,
           service_fee_vat_santim, tip_amount_santim, grand_total_santim,
           customer_name, customer_phone, idempotency_key
         ) VALUES ($1, $2, $3, $4, 'reconciled', $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           items_subtotal_santim = EXCLUDED.items_subtotal_santim,
           vat_total_santim = EXCLUDED.vat_total_santim,
           service_fee_santim = EXCLUDED.service_fee_santim,
           service_fee_vat_santim = EXCLUDED.service_fee_vat_santim,
           tip_amount_santim = EXCLUDED.tip_amount_santim,
           grand_total_santim = EXCLUDED.grand_total_santim`,
        [
          saleUuid,
          sd?.orderNumber ?? `ORD-${params.saleId.slice(0, 6)}`,
          shopUuid,
          params.cashierUserId,
          sd?.itemsSubtotalSantim ?? params.voucher.netTotal.santim,
          sd?.vatTotalSantim ?? params.voucher.vatTotal.santim,
          sd?.serviceFeeSantim ?? 0,
          sd?.serviceFeeVatSantim ?? 0,
          sd?.tipAmountSantim ?? 0,
          sd?.grandTotalSantim ?? params.voucher.grossTotal.santim,
          sd?.customerName ?? null,
          sd?.customerPhone ?? null,
          params.idempotencyKey,
        ]
      );
      for (const l of sd?.lineDetails ?? []) {
        await client.query(
          `INSERT INTO sale_lines (id, sale_id, item_id, quantity, unit_price_santim, line_total_santim)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [toPgUuid(`${params.saleId}:${l.itemId}`), saleUuid, toPgUuid(l.itemId), l.quantity, l.unitPriceSantim, l.lineTotalSantim]
        );
      }

      // 4. FEFO StockBatch locking & deduction (earliest expiryDate first, nulls last)
      for (const line of params.lines) {
        const itemUuid = toPgUuid(line.itemId);
        const batches = await client.query<{ id: string; location_id: string; quantity_on_hand: number }>(
          `SELECT id, location_id, quantity_on_hand
             FROM stock_batches
            WHERE item_id = $1 AND quantity_on_hand > 0
            ORDER BY expiry_date ASC NULLS LAST, received_at ASC
            FOR UPDATE`,
          [itemUuid]
        );
        let remaining = line.quantity;
        for (const batch of batches.rows) {
          if (remaining <= 0) break;
          const take = Math.min(Number(batch.quantity_on_hand), remaining);
          await client.query(
            'UPDATE stock_batches SET quantity_on_hand = quantity_on_hand - $1 WHERE id = $2',
            [take, batch.id]
          );
          await client.query(
            'UPDATE stock_levels SET quantity = quantity - $1 WHERE item_id = $2 AND location_id = $3',
            [take, itemUuid, batch.location_id]
          );
          await client.query(
            `INSERT INTO stock_movements (item_id, location_id, batch_id, quantity_delta, movement_type, reference_id, actor)
             VALUES ($1, $2, $3, $4, 'sale', $5, $6)`,
            [itemUuid, batch.location_id, batch.id, -take, saleUuid, params.cashierUserId]
          );
          remaining -= take;
        }
        if (remaining > 0) {
          throw new Error(`INSUFFICIENT_STOCK: item=${line.itemId}`);
        }
      }

      // 5. Persist MoR SalesVoucher
      await client.query(
        `INSERT INTO sales_vouchers
           (id, sale_id, shop_id, voucher_no, status, irn, rrn, qr_payload, is_manual, manual_book_no, net_santim, vat_santim, gross_santim)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          voucherUuid,
          saleUuid,
          shopUuid,
          params.voucher.voucherNo,
          params.voucher.status,
          params.voucher.irn,
          params.voucher.rrn,
          params.voucher.qrPayload,
          params.voucher.isManual,
          params.voucher.manualBookNo,
          params.voucher.netTotal.santim,
          params.voucher.vatTotal.santim,
          params.voucher.grossTotal.santim,
        ]
      );

      // 6. Insert Two-Way Double-Entry Ledger rows
      for (const entry of params.ledgerEntries) {
        await client.query(
          `INSERT INTO ledger_entries (id, debit_account, credit_account, amount_santim, direction, reference_type, reference_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            toPgUuid(entry.id),
            entry.debitAccount,
            entry.creditAccount,
            entry.amount.santim,
            entry.direction,
            entry.referenceType,
            entry.referenceId,
          ]
        );
      }

      // 7. Finalize Sale & save idempotency_records
      await client.query("UPDATE sales SET status = 'posted' WHERE id = $1", [saleUuid]);
      await client.query(
        `INSERT INTO idempotency_records (key, endpoint, request_hash, response_status, response_body)
         VALUES ($1, '/api/v1/sales/confirm', $2, 200, $3::jsonb)`,
        [`postSale:${params.idempotencyKey}`, params.requestHash, JSON.stringify({ saleId: saleUuid, status: 'posted' })]
      );

      await client.query('COMMIT');
      return { fromIdempotencyCache: false };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure on dead socket
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

/**
 * PostgreSQL Shared Read/Write Repository for stateless horizontal scaling (`api-1` <-> `api-2`, AUD-CODE-008).
 */
export class PostgresRepository {
  private readonly pool: PgPoolLike;

  constructor(pool: PgPoolLike) {
    this.pool = pool;
  }

  async upsertCashierMembership(m: CashierMembership): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(
        `INSERT INTO cashier_memberships (
           id, merchant_id, shop_id, cashier_user_id, full_name, phone, device_id,
           status, activated_by, activated_at, deactivated_by, deactivated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (merchant_id, cashier_user_id) DO UPDATE SET
           status = EXCLUDED.status,
           activated_by = EXCLUDED.activated_by,
           activated_at = EXCLUDED.activated_at,
           deactivated_by = EXCLUDED.deactivated_by,
           deactivated_at = EXCLUDED.deactivated_at`,
        [
          toPgUuid(m.id),
          toPgUuid(m.merchantId),
          m.shopId ? toPgUuid(m.shopId) : null,
          m.cashierUserId,
          m.fullName,
          m.phone,
          m.deviceId,
          m.status,
          m.activatedBy,
          m.activatedAt,
          m.deactivatedBy,
          m.deactivatedAt,
        ]
      );
    } finally {
      client.release();
    }
  }

  async listCashierMemberships(merchantId: string): Promise<Array<{
    id: string;
    merchantId: string;
    shopId: string | null;
    cashierUserId: string;
    fullName: string;
    phone: string;
    deviceId: string;
    status: CashierMembership['status'];
  }>> {
    const client = await this.pool.connect();
    try {
      const res = await client.query<{
        id: string;
        merchant_id: string;
        shop_id: string | null;
        cashier_user_id: string;
        full_name: string;
        phone: string;
        device_id: string;
        status: CashierMembership['status'];
      }>(
        'SELECT id, merchant_id, shop_id, cashier_user_id, full_name, phone, device_id, status FROM cashier_memberships WHERE merchant_id = $1',
        [toPgUuid(merchantId)]
      );
      return res.rows.map((r) => ({
        id: r.id,
        merchantId: r.merchant_id,
        shopId: r.shop_id,
        cashierUserId: r.cashier_user_id,
        fullName: r.full_name,
        phone: r.phone,
        deviceId: r.device_id,
        status: r.status,
      }));
    } finally {
      client.release();
    }
  }

  async upsertSaleSnapshot(sale: Sale): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(
        `INSERT INTO sales (
           id, order_number, shop_id, cashier_id, status,
           items_subtotal_santim, vat_total_santim, service_fee_santim,
           service_fee_vat_santim, tip_amount_santim, grand_total_santim,
           customer_name, customer_phone, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           items_subtotal_santim = EXCLUDED.items_subtotal_santim,
           vat_total_santim = EXCLUDED.vat_total_santim,
           service_fee_santim = EXCLUDED.service_fee_santim,
           service_fee_vat_santim = EXCLUDED.service_fee_vat_santim,
           tip_amount_santim = EXCLUDED.tip_amount_santim,
           grand_total_santim = EXCLUDED.grand_total_santim,
           customer_name = EXCLUDED.customer_name,
           customer_phone = EXCLUDED.customer_phone`,
        [
          toPgUuid(sale.id),
          sale.orderNumber,
          toPgUuid(sale.shopId),
          sale.cashierId,
          sale.status,
          sale.itemsSubtotal.santim,
          sale.vatTotal.santim,
          sale.serviceFee.santim,
          sale.serviceFeeVat.santim,
          sale.tipAmount.santim,
          sale.grandTotal.santim,
          sale.customerName,
          sale.customerPhone,
          sale.idempotencyKey,
        ]
      );
    } finally {
      client.release();
    }
  }

  async listSalesFromDb(): Promise<Array<{
    id: string;
    orderNumber: string;
    shopId: string;
    cashierId: string;
    status: string;
    customerName: string | null;
    customerPhone: string | null;
    serviceFee: { santim: number };
    tipAmount: { santim: number };
    grandTotal: { santim: number };
  }>> {
    const client = await this.pool.connect();
    try {
      const res = await client.query<{
        id: string;
        order_number: string;
        shop_id: string;
        cashier_id: string;
        status: string;
        customer_name: string | null;
        customer_phone: string | null;
        service_fee_santim: number;
        tip_amount_santim: number;
        grand_total_santim: number;
      }>(
        'SELECT id, order_number, shop_id, cashier_id, status, customer_name, customer_phone, service_fee_santim, tip_amount_santim, grand_total_santim FROM sales ORDER BY created_at DESC'
      );
      return res.rows.map((r) => ({
        id: r.id,
        orderNumber: r.order_number,
        shopId: r.shop_id,
        cashierId: r.cashier_id,
        status: r.status,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        serviceFee: { santim: Number(r.service_fee_santim) },
        tipAmount: { santim: Number(r.tip_amount_santim) },
        grandTotal: { santim: Number(r.grand_total_santim) },
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Idempotently seeds PostgreSQL parent catalog, stock, cashier, and payment config rows
   * matching `toPgUuid()` before live transactions run against `schema.sql`.
   */
  async bootstrapSeedData(seed: {
    merchants: Iterable<Merchant>;
    shops: Iterable<Shop>;
    categories: Iterable<Category>;
    locations: Iterable<StorageLocation>;
    items: Iterable<Item>;
    batches: Iterable<StockBatch>;
    memberships: Iterable<CashierMembership>;
    integrationConfigs?: Iterable<PaymentIntegrationConfig>;
  }): Promise<void> {
    const client = await this.pool.connect();
    const locations = Array.from(seed.locations);
    const locIdByCode = new Map<string, string>();
    for (const loc of locations) {
      locIdByCode.set(loc.code, toPgUuid(loc.id));
    }
    try {
      await client.query('BEGIN');
      for (const m of seed.merchants) {
        await client.query(
          `INSERT INTO merchants (id, name, tin, merchant_code, service_fee_bps)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tin) DO NOTHING`,
          [toPgUuid(m.id), m.name, m.tin, m.merchantCode, m.serviceFeeBps]
        );
      }
      for (const s of seed.shops) {
        await client.query(
          `INSERT INTO shops (id, merchant_id, name) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
          [toPgUuid(s.id), toPgUuid(s.merchantId), s.name]
        );
      }
      for (const c of seed.categories) {
        await client.query(
          `INSERT INTO categories (id, merchant_id, name, default_vat_rate)
           VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
          [toPgUuid(c.id), toPgUuid(c.merchantId), c.name, c.effectiveVatRate()]
        );
      }
      for (const loc of locations) {
        await client.query(
          `INSERT INTO locations (id, shop_id, code, location_type)
           VALUES ($1, $2, $3, $4) ON CONFLICT (shop_id, code) DO NOTHING`,
          [toPgUuid(loc.id), toPgUuid(loc.shopId), loc.code, loc.type]
        );
      }
      for (const it of seed.items) {
        const defLoc = it.defaultLocationCode ? (locIdByCode.get(it.defaultLocationCode) ?? null) : null;
        await client.query(
          `INSERT INTO items (id, merchant_id, sku, name, price_santim, cost_santim, vat_rate, category_id, default_location_id, qr_version, qr_signature, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (merchant_id, sku) DO NOTHING`,
          [
            toPgUuid(it.id),
            toPgUuid(it.merchantId),
            it.sku,
            it.name,
            it.price.santim,
            it.cost.santim,
            it.vatRate,
            toPgUuid(it.categoryId),
            defLoc,
            it.qrCode.version,
            it.qrCode.signature,
            it.isActive,
          ]
        );
      }
      const levelTotals = new Map<string, { itemUuid: string; locUuid: string; qty: number }>();
      for (const b of seed.batches) {
        const itemUuid = toPgUuid(b.itemId);
        const locUuid = toPgUuid(b.locationId);
        const key = `${itemUuid}:${locUuid}`;
        const prev = levelTotals.get(key);
        if (prev) {
          prev.qty += b.quantityOnHand;
        } else {
          levelTotals.set(key, { itemUuid, locUuid, qty: b.quantityOnHand });
        }
      }
      for (const lvl of levelTotals.values()) {
        await client.query(
          `INSERT INTO stock_levels (item_id, location_id, quantity, reorder_level)
           VALUES ($1, $2, $3, 5) ON CONFLICT (item_id, location_id) DO NOTHING`,
          [lvl.itemUuid, lvl.locUuid, lvl.qty]
        );
      }
      for (const b of seed.batches) {
        await client.query(
          `INSERT INTO stock_batches (id, item_id, location_id, batch_no, expiry_date, quantity_on_hand, unit_cost_santim)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
          [toPgUuid(b.id), toPgUuid(b.itemId), toPgUuid(b.locationId), b.batchNo, b.expiryDate, b.quantityOnHand, b.unitCost.santim]
        );
      }
      for (const m of seed.memberships) {
        await client.query(
          `INSERT INTO cashier_memberships (id, merchant_id, shop_id, cashier_user_id, full_name, phone, device_id, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (merchant_id, cashier_user_id) DO NOTHING`,
          [toPgUuid(m.id), toPgUuid(m.merchantId), m.shopId ? toPgUuid(m.shopId) : null, m.cashierUserId, m.fullName, m.phone, m.deviceId, m.status]
        );
      }
      for (const cfg of seed.integrationConfigs ?? []) {
        await client.query(
          `INSERT INTO payment_integration_configs (merchant_id, shop_id, provider, channel_type, priority_order, receiving_account_no, receiving_account_name, allow_listed_hosts)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) ON CONFLICT (shop_id, provider, channel_type) DO NOTHING`,
          [
            toPgUuid(cfg.merchantId),
            toPgUuid(cfg.shopId),
            cfg.provider,
            cfg.channelType,
            cfg.priorityOrder,
            cfg.receivingAccountNo,
            cfg.receivingAccountName,
            JSON.stringify(cfg.allowListedHosts),
          ]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure on dead socket
      }
      throw err;
    } finally {
      client.release();
    }
  }
}
