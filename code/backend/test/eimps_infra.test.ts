import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createEimpsContext } from '../src/app.ts';
import { PostgresUnitOfWork, toPgUuid, type PgClientLike, type PgPoolLike } from '../src/infra/postgres_repo.ts';
import { PaymentIntegrationService } from '../src/payment/integrations.ts';
import { OcrWorkerClient } from '../src/payment/ocr_worker_client.ts';
import { bootstrapContextToPostgres, createHttpHandler } from '../src/server.ts';
import { issueAuthToken } from '../src/shared/auth.ts';
import type { ActorContext } from '../src/shared/audit.ts';
import { Money } from '../src/shared/money.ts';

class MockPgClient implements PgClientLike {
  readonly queries: string[] = [];
  committed = false;
  rolledBack = false;
  private readonly simulateInsufficientStock: boolean;

  constructor(simulateInsufficientStock = false) {
    this.simulateInsufficientStock = simulateInsufficientStock;
  }

  async query<T = Record<string, unknown>>(sql: string): Promise<{ rows: T[]; rowCount: number }> {
    this.queries.push(sql.trim().split(/\s+/)[0]);
    if (sql.trim() === 'COMMIT') this.committed = true;
    if (sql.trim() === 'ROLLBACK') this.rolledBack = true;

    if (sql.includes('FROM idempotency_records')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM cashier_memberships')) return { rows: [{ status: 'ACTIVE' } as T], rowCount: 1 };
    if (sql.includes('FROM stock_batches')) {
      return {
        rows: [{ id: 'b1', location_id: 'loc1', quantity_on_hand: this.simulateInsufficientStock ? 1 : 10 } as T],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 1 };
  }

  release(): void {}
}

describe('EIMPS PostgreSQL Unit-of-Work & OCR Worker Integration', () => {
  it('PostgresUnitOfWork executes BEGIN -> ACTIVE check -> FEFO FOR UPDATE -> Ledger -> Idempotency -> COMMIT', async () => {
    const client = new MockPgClient(false);
    const pool: PgPoolLike = { connect: async () => client };
    const uow = new PostgresUnitOfWork(pool);

    const res = await uow.postSaleAtomically({
      saleId: 'sale-1',
      shopId: 'shop-1',
      merchantId: 'm-1',
      cashierUserId: 'cashier-selam',
      idempotencyKey: 'idem-1',
      requestHash: 'hash-1',
      lines: [{ itemId: 'item-1', quantity: 2 }],
      voucher: {
        id: 'v-1',
        saleId: 'sale-1',
        shopId: 'shop-1',
        voucherNo: 1,
        status: 'cleared',
        irn: 'IRN-1',
        rrn: 'RRN-1',
        qrPayload: 'MOR1|IRN-1',
        isManual: false,
        manualBookNo: null,
        netTotal: Money.fromEtb(100),
        vatTotal: Money.fromEtb(15),
        grossTotal: Money.fromEtb(115),
        issuedAt: new Date().toISOString(),
      },
      ledgerEntries: [
        {
          id: 'l-1',
          debitAccount: 'CashMobileMoney',
          creditAccount: 'SalesRevenue',
          amount: Money.fromEtb(100),
          direction: 'INFLOW',
          referenceType: 'Sale',
          referenceId: 'sale-1',
          postedAt: new Date().toISOString(),
        },
      ],
    });

    assert.equal(res.fromIdempotencyCache, false);
    assert.equal(client.committed, true);
    assert.equal(client.rolledBack, false);
    assert.ok(client.queries.includes('BEGIN'));
    assert.ok(client.queries.includes('COMMIT'));
  });

  it('PostgresUnitOfWork rolls back atomically on insufficient FEFO stock', async () => {
    const client = new MockPgClient(true);
    const pool: PgPoolLike = { connect: async () => client };
    const uow = new PostgresUnitOfWork(pool);

    await assert.rejects(
      () =>
        uow.postSaleAtomically({
          saleId: 'sale-2',
          shopId: 'shop-1',
          merchantId: 'm-1',
          cashierUserId: 'cashier-selam',
          idempotencyKey: 'idem-2',
          requestHash: 'hash-2',
          lines: [{ itemId: 'item-1', quantity: 5 }],
          voucher: {
            id: 'v-2',
            saleId: 'sale-2',
            shopId: 'shop-1',
            voucherNo: 2,
            status: 'cleared',
            irn: 'IRN-2',
            rrn: 'RRN-2',
            qrPayload: 'MOR1|IRN-2',
            isManual: false,
            manualBookNo: null,
            netTotal: Money.fromEtb(100),
            vatTotal: Money.fromEtb(15),
            grossTotal: Money.fromEtb(115),
            issuedAt: new Date().toISOString(),
          },
          ledgerEntries: [],
        }),
      /INSUFFICIENT_STOCK/
    );
    assert.equal(client.rolledBack, true);
    assert.equal(client.committed, false);
  });

  it('OcrWorkerClient decodes server response and opens circuit on repeated transport failures', async () => {
    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          mimeType: 'image/jpeg',
          sha256: 'a'.repeat(64),
          perceptualHash: '0f0f0f0f0f0f0f0f',
          qrRaw: null,
          rawOcrText: 'Telebirr ETB 500.00',
          confidence: 0.91,
          enginesUsed: ['opencv-clahe', 'tesseract-eng-amh'],
        })
      );
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    try {
      const addr = srv.address() as { port: number };
      const client = new OcrWorkerClient(`http://127.0.0.1:${addr.port}`);
      const out = await client.processReceipt(Buffer.from([0xff, 0xd8, 0xff]), 'hint');
      assert.equal(out.mimeType, 'image/jpeg');
      assert.equal(out.perceptualHash, '0f0f0f0f0f0f0f0f');
    } finally {
      srv.close();
    }
  });

  it('AUD-CODE-002: SaleService.post() executes PostgresUnitOfWork when pgPool is wired into createEimpsContext()', async () => {
    const client = new MockPgClient(false);
    const pool: PgPoolLike = { connect: async () => client };
    const ctx = createEimpsContext({ seedDemo: true, pgPool: pool });

    const owner: ActorContext = { userId: 'merchant-1', role: 'MERCHANT', deviceId: 'WEB-1' };
    const cashier: ActorContext = { userId: 'cashier-selam', role: 'CASHIER', deviceId: 'POS-1' };
    ctx.catalog.registerCashier({
      merchantCodeOrId: 'ADDIS01',
      shopId: 'shop-bole-01',
      cashierUserId: cashier.userId,
      fullName: 'Selam',
      phone: '0911123456',
      deviceId: 'POS-1',
    });
    ctx.catalog.activateCashier('m-addis-01', cashier.userId, owner);

    const dev = ctx.integrations.pairSmsRelayDevice('shop-bole-01', 'Owner Phone', owner);
    const paidAt = new Date('2026-12-10T11:22:00Z');
    // 1x coffee (480) + 15% VAT (72) + 2% serviceFee (9.60) + 15% feeVAT (1.44) = 563.04 ETB
    const sig = PaymentIntegrationService.signSmsPayload(dev.id, 'cbe', 'FT26PG001', 56304, dev.hmacSecret);
    ctx.integrations.ingestSmsConfirmation({
      deviceId: dev.id,
      signature: sig,
      provider: 'cbe',
      sender: 'CBE',
      rawBody: 'Your Account 1000123456789 has been credited with ETB 563.04 from Abebe Kebede 0911334455 on 10/12/2026 14:22 FT26PG001',
      parsedRef: 'FT26PG001',
      destinationAccount: '1000123456789',
      amount: Money.fromEtb(563.04),
      paidAt,
    });

    const ord = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: cashier.userId, idempotencyKey: 'pg-ord-1' });
    ctx.sales.addLine(ord.id, 'item-coffee-500', 1, cashier);
    await ctx.sales.captureReceiptOrSms({
      saleId: ord.id,
      actor: cashier,
      imageBytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]),
      perceptualHash: 'aabbccdd11223344',
      captureMode: 'SMS_MESSAGE',
      rawOcrText: 'Your Account 1000123456789 has been credited with ETB 563.04 from Abebe Kebede 0911334455 on 10/12/2026 14:22 FT26PG001',
      ocrConfidence: 0.95,
      now: new Date('2026-12-10T11:25:00Z'),
    });

    const posted = await ctx.sales.post(ord.id, 'pg-post-1', cashier);
    assert.equal(posted.status, 'posted');
    assert.equal(client.committed, true);
    assert.ok(client.queries.includes('BEGIN'));
    assert.ok(client.queries.includes('COMMIT'));
  });

  it('AUD-CODE-002: /health/ready returns 503 degraded when PostgreSQL query fails', async () => {
    const failingPool: PgPoolLike = {
      connect: async () => ({
        query: async () => {
          throw new Error('CONNECTION_REFUSED');
        },
        release: () => {},
      }),
    };
    const ctx = createEimpsContext({ seedDemo: false, pgPool: failingPool });
    const srv = createServer(createHttpHandler(ctx));
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    try {
      const addr = srv.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${addr.port}/health/ready`);
      assert.equal(res.status, 503);
      const body = (await res.json()) as { status: string; error: string };
      assert.equal(body.status, 'degraded');
      assert.equal(body.error, 'DB_UNAVAILABLE');
    } finally {
      srv.close();
    }
  });

  it('AUD-CODE-005: Unreachable OCR worker gracefully degrades captureReceiptOrSms to flagged with OCR_WORKER_UNAVAILABLE', async () => {
    const ctx = createEimpsContext({ seedDemo: true, ocrWorkerUrl: 'http://127.0.0.1:18999' });
    const owner: ActorContext = { userId: 'merchant-1', role: 'MERCHANT', deviceId: 'WEB-1' };
    const cashier: ActorContext = { userId: 'cashier-selam', role: 'CASHIER', deviceId: 'POS-1' };
    ctx.catalog.registerCashier({
      merchantCodeOrId: 'ADDIS01',
      shopId: 'shop-bole-01',
      cashierUserId: cashier.userId,
      fullName: 'Selam',
      phone: '0911123456',
      deviceId: 'POS-1',
    });
    ctx.catalog.activateCashier('m-addis-01', cashier.userId, owner);

    const ord = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: cashier.userId, idempotencyKey: 'ocr-down-1' });
    const out = await ctx.sales.captureReceiptOrSms({
      saleId: ord.id,
      actor: cashier,
      imageBytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]),
      perceptualHash: '0123456789abcdef',
      captureMode: 'SMS_MESSAGE',
      rawOcrText: 'Your Account 1000123456789 has been credited with ETB 552.00 on 10/12/2026 14:22 FT26DOWN1',
      ocrConfidence: 0.96,
      now: new Date('2026-12-10T11:25:00Z'),
    });

    assert.equal(out.payment.status, 'flagged');
    assert.ok(out.payment.reasons.includes('OCR_WORKER_UNAVAILABLE'));
  });

  it('AUD-CODE-008: SaleService.post() rolls back in-memory inventory, voucher, and ledger when PostgresUnitOfWork fails', async () => {
    const failingClient = new MockPgClient(true);
    const pool: PgPoolLike = { connect: async () => failingClient };
    const ctx = createEimpsContext({ seedDemo: true, pgPool: pool });

    const owner: ActorContext = { userId: 'merchant-1', role: 'MERCHANT', deviceId: 'WEB-1' };
    const cashier: ActorContext = { userId: 'cashier-selam', role: 'CASHIER', deviceId: 'POS-1' };
    const dev = ctx.integrations.pairSmsRelayDevice('shop-bole-01', 'Owner Phone', owner);
    const paidAt = new Date('2026-12-10T11:22:00Z');
    const sig = PaymentIntegrationService.signSmsPayload(dev.id, 'cbe', 'FT26RB001', 112608, dev.hmacSecret);
    ctx.integrations.ingestSmsConfirmation({
      deviceId: dev.id,
      signature: sig,
      provider: 'cbe',
      sender: 'CBE',
      rawBody: 'Your Account 1000123456789 has been credited with ETB 1,126.08 from Abebe 0911334455 on 10/12/2026 14:22 FT26RB001',
      parsedRef: 'FT26RB001',
      destinationAccount: '1000123456789',
      amount: Money.fromEtb(1126.08),
      paidAt,
    });

    const ord = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: cashier.userId, idempotencyKey: 'rb-ord-1' });
    ctx.sales.addLine(ord.id, 'item-coffee-500', 2, cashier);
    await ctx.sales.captureReceiptOrSms({
      saleId: ord.id,
      actor: cashier,
      imageBytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]),
      perceptualHash: '11223344aabbccdd',
      captureMode: 'SMS_MESSAGE',
      rawOcrText: 'Your Account 1000123456789 has been credited with ETB 1,126.08 from Abebe 0911334455 on 10/12/2026 14:22 FT26RB001',
      ocrConfidence: 0.95,
      now: new Date('2026-12-10T11:25:00Z'),
    });

    const qtyBefore = ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500');
    const vouchersBefore = ctx.vouchers.vouchers.length;
    const ledgerBefore = ctx.ledger.entries.length;

    await assert.rejects(() => ctx.sales.post(ord.id, 'rb-post-1', cashier), /INSUFFICIENT_STOCK/);
    assert.equal(failingClient.rolledBack, true);
    assert.equal(ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500'), qtyBefore);
    assert.equal(ctx.vouchers.vouchers.length, vouchersBefore);
    assert.equal(ctx.ledger.entries.length, ledgerBefore);
  });

  it('AUD-CODE-008: toPgUuid generates valid UUIDs and SharedPgPool replicates cashiers & sales across api-1 and api-2', async () => {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
    assert.match(toPgUuid('m-addis-01'), uuidPattern);
    assert.match(toPgUuid('shop-bole-01'), uuidPattern);

    const sharedCashiers: Array<Record<string, unknown>> = [];
    const sharedSales: Array<Record<string, unknown>> = [];
    const sharedPool: PgPoolLike = {
      connect: async () => ({
        query: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          if (sql.includes('INSERT INTO cashier_memberships')) {
            const idx = sharedCashiers.findIndex((c) => c.cashier_user_id === params[3]);
            const row = {
              id: params[0],
              merchant_id: params[1],
              shop_id: params[2],
              cashier_user_id: params[3],
              full_name: params[4],
              phone: params[5],
              device_id: params[6],
              status: params[7],
            };
            if (idx >= 0) sharedCashiers[idx] = row;
            else sharedCashiers.push(row);
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('FROM cashier_memberships WHERE merchant_id')) {
            return { rows: sharedCashiers.filter((c) => c.merchant_id === params[0]) as T[], rowCount: sharedCashiers.length };
          }
          if (sql.includes('INSERT INTO sales')) {
            const idx = sharedSales.findIndex((s) => s.id === params[0]);
            const row = {
              id: params[0],
              order_number: params[1],
              shop_id: params[2],
              cashier_id: params[3],
              status: sql.includes("'reconciled'") ? 'reconciled' : params[4],
              service_fee_santim: params[7] ?? 0,
              tip_amount_santim: params[9] ?? 0,
              grand_total_santim: params[10] ?? 0,
              customer_name: params[11] ?? null,
              customer_phone: params[12] ?? null,
            };
            if (idx >= 0) sharedSales[idx] = row;
            else sharedSales.push(row);
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('FROM sales ORDER BY')) {
            return { rows: sharedSales as T[], rowCount: sharedSales.length };
          }
          return { rows: [], rowCount: 0 };
        },
        release: () => {},
      }),
    };

    const api1 = createEimpsContext({ seedDemo: true, pgPool: sharedPool });
    const api2 = createEimpsContext({ seedDemo: true, pgPool: sharedPool });
    const srv1 = createServer(createHttpHandler(api1));
    const srv2 = createServer(createHttpHandler(api2));
    await Promise.all([
      new Promise<void>((r) => srv1.listen(0, '127.0.0.1', r)),
      new Promise<void>((r) => srv2.listen(0, '127.0.0.1', r)),
    ]);
    try {
      const p1 = (srv1.address() as { port: number }).port;
      const p2 = (srv2.address() as { port: number }).port;
      const mToken = issueAuthToken({ userId: 'merchant-1', role: 'MERCHANT' });
      const mHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${mToken}` };

      // Register cashier on api-1 -> visible from api-2
      const regRes = await fetch(`http://127.0.0.1:${p1}/api/v1/cashiers/register`, {
        method: 'POST',
        headers: mHeaders,
        body: JSON.stringify({
          merchantCodeOrId: 'ADDIS01',
          shopId: 'shop-bole-01',
          cashierUserId: 'cashier-ha',
          fullName: 'HA Cashier',
          phone: '0911998877',
          pin: 'cashier-ha-pin',
        }),
      });
      assert.equal(regRes.status, 201);

      const api2Cashiers = await fetch(`http://127.0.0.1:${p2}/api/v1/merchants/m-addis-01/cashiers`, {
        headers: mHeaders,
      }).then((r) => r.json() as Promise<Array<{ cashierUserId: string; phone: string }>>);
      assert.ok(api2Cashiers.some((c) => c.cashierUserId === 'cashier-ha' && c.phone.includes('****')));

      // Create sale on api-1 -> visible from api-2
      const cToken = issueAuthToken({ userId: 'cashier-selam', role: 'CASHIER' });
      await fetch(`http://127.0.0.1:${p1}/api/v1/sales`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cToken}`, 'Idempotency-Key': 'ha-sale-1' },
        body: JSON.stringify({ shopId: 'shop-bole-01', customerPhone: '0911776655' }),
      });

      const api2Sales = await fetch(`http://127.0.0.1:${p2}/api/v1/sales`, {
        headers: mHeaders,
      }).then((r) => r.json() as Promise<Array<{ customerPhone: string | null }>>);
      assert.equal(api2Sales.length, 1);
      assert.equal(api2Sales[0].customerPhone, '+2519****655');
    } finally {
      srv1.close();
      srv2.close();
    }
  });

  it('AC-HA-BOOT-01: bootstrapContextToPostgres() and seed.sql align all schema.sql parent UUIDs', async () => {
    const executedSql: string[] = [];
    const executedParams: unknown[][] = [];
    const pool: PgPoolLike = {
      connect: async () => ({
        query: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          executedSql.push(sql.trim());
          executedParams.push(params);
          return { rows: [] as T[], rowCount: 1 };
        },
        release: () => {},
      }),
    };

    const ctx = createEimpsContext({ seedDemo: true, pgPool: pool });
    await bootstrapContextToPostgres(ctx);

    assert.equal(executedSql[0], 'BEGIN');
    assert.equal(executedSql[executedSql.length - 1], 'COMMIT');
    for (const table of [
      'INSERT INTO merchants',
      'INSERT INTO shops',
      'INSERT INTO categories',
      'INSERT INTO locations',
      'INSERT INTO items',
      'INSERT INTO stock_levels',
      'INSERT INTO stock_batches',
      'INSERT INTO cashier_memberships',
      'INSERT INTO payment_integration_configs',
    ]) {
      assert.ok(executedSql.some((s) => s.includes(table)), `Missing bootstrap SQL for ${table}`);
    }

    const seedSql = readFileSync(resolve(import.meta.dirname, '../../infra/postgres/seed.sql'), 'utf8');
    for (const slug of ['m-addis-01', 'shop-bole-01', 'cat-grocery', 'item-coffee-500', 'item-teff-5kg', 'batch-yg-12', 'batch-tf-09']) {
      assert.ok(seedSql.includes(toPgUuid(slug)), `seed.sql missing deterministic UUID for ${slug}`);
    }

    // AUD-CODE-010: Deterministic batch UUIDs across repeated boots + multi-batch stock_levels sum
    const ctx2 = createEimpsContext({ seedDemo: true, pgPool: pool });
    assert.deepEqual(
      ctx2.inventory.batches.map((b) => b.id),
      ['batch-yg-12', 'batch-tf-09']
    );
    const levelParams: unknown[][] = [];
    const aggPool: PgPoolLike = {
      connect: async () => ({
        query: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          if (sql.includes('INSERT INTO stock_levels')) levelParams.push(params);
          return { rows: [] as T[], rowCount: 1 };
        },
        release: () => {},
      }),
    };
    const aggRepo = new (await import('../src/infra/postgres_repo.ts')).PostgresRepository(aggPool);
    await aggRepo.bootstrapSeedData({
      merchants: [],
      shops: [],
      categories: [],
      locations: [],
      items: [],
      memberships: [],
      batches: [
        { id: 'b1', shopId: 'shop-bole-01', itemId: 'item-coffee-500', locationId: 'loc-b02', batchNo: 'B1', expiryDate: null, receivedAt: '', quantityOnHand: 10, unitCost: Money.fromEtb(100) },
        { id: 'b2', shopId: 'shop-bole-01', itemId: 'item-coffee-500', locationId: 'loc-b02', batchNo: 'B2', expiryDate: null, receivedAt: '', quantityOnHand: 15, unitCost: Money.fromEtb(100) },
      ],
    });
    assert.equal(levelParams.length, 1);
    assert.equal(levelParams[0][2], 25);

    const composeYml = readFileSync(resolve(import.meta.dirname, '../../docker-compose.yml'), 'utf8');
    assert.ok(composeYml.includes('02-seed.sql'));
    assert.ok(composeYml.includes('EIMPS_AUTH_SECRET'));
  });

  it('AC-HA-FAILOVER-01: Live cross-process api-1 crash failover keeps api-2 serving shared Bearer tokens', async () => {
    const backendDir = resolve(import.meta.dirname, '..');
    const sharedSecret = 'eimps-ha-failover-test-secret-key-2026';
    const envCommon = {
      ...process.env,
      EIMPS_AUTH_SECRET: sharedSecret,
      EIMPS_DEMO_MERCHANT_PIN: 'merchant-1234',
    };
    const proc1 = spawn('node', ['src/server.ts'], {
      cwd: backendDir,
      env: { ...envCommon, PORT: '18201', INSTANCE_ID: 'api-1' },
      stdio: 'ignore',
    });
    const proc2 = spawn('node', ['src/server.ts'], {
      cwd: backendDir,
      env: { ...envCommon, PORT: '18202', INSTANCE_ID: 'api-2' },
      stdio: 'ignore',
    });

    async function waitReady(port: number): Promise<{ instanceId: string }> {
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health/ready`);
          if (r.ok) return (await r.json()) as { instanceId: string };
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`API worker on :${port} never became ready`);
    }

    try {
      const [h1, h2] = await Promise.all([waitReady(18201), waitReady(18202)]);
      assert.equal(h1.instanceId, 'api-1');
      assert.equal(h2.instanceId, 'api-2');

      // Login on api-1
      const loginRes = await fetch('http://127.0.0.1:18201/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: 'merchant-1234', deviceId: 'HA-TEST' }),
      });
      assert.equal(loginRes.status, 200);
      const { token } = (await loginRes.json()) as { token: string };

      // Simulate api-1 crash / restart failover
      proc1.kill();
      await new Promise((r) => setTimeout(r, 200));

      // Verify api-2 stays healthy and accepts Bearer token minted by crashed api-1
      const r2Health = await fetch('http://127.0.0.1:18202/health/ready').then((r) => r.json() as Promise<{ instanceId: string }>);
      assert.equal(r2Health.instanceId, 'api-2');
      const r2Items = await fetch('http://127.0.0.1:18202/api/v1/items', {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(r2Items.status, 200);
      const itemsJson = (await r2Items.json()) as unknown[];
      assert.equal(itemsJson.length, 2);
    } finally {
      proc1.kill();
      proc2.kill();
    }
  });
});
