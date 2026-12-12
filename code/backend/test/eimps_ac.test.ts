import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createEimpsContext } from '../src/app.ts';
import { Category, ItemQrCode, LabelSheet, StorageLocation } from '../src/catalog/catalog.ts';
import { Money } from '../src/shared/money.ts';
import type { ActorContext } from '../src/shared/audit.ts';
import {
  ReceiptMerger,
  ReceiptParserFactory,
  TelebirrSmsTextParser,
} from '../src/payment/parsers.ts';
import { PaymentIntegrationService } from '../src/payment/integrations.ts';
import { InsightService } from '../src/operations/operations.ts';
import {
  AskedItemListener,
  ConversionService,
  EasGateSubscriber,
  PromoVoucherService,
  SecurityFusionService,
} from '../src/analytics/traffic_v2.ts';
import { createHttpHandler } from '../src/server.ts';

const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const OWNER: ActorContext = { userId: 'merchant-1', role: 'MERCHANT', deviceId: 'WEB-1' };
const MANAGER: ActorContext = { userId: 'manager-1', role: 'MANAGER', deviceId: 'WEB-2' };
const CASHIER: ActorContext = { userId: 'cashier-selam', role: 'CASHIER', deviceId: 'POS-1' };

describe('EIMPS Class Acceptance Criteria Suites', () => {
  it('AC-CSH-01..03: Multi-cashier registration starts PENDING, Merchant activates/deactivates with AuditRecord, blocks self-activate', () => {
    const ctx = createEimpsContext({ seedDemo: true });

    // AC-CSH-01: newly registered cashier starts PENDING_ACTIVATION and is blocked 403
    const reg = ctx.catalog.registerCashier({
      merchantCodeOrId: 'ADDIS01',
      shopId: 'shop-bole-01',
      cashierUserId: 'cashier-new-1',
      fullName: 'Abebe Tesfaye',
      phone: '0911998877',
      deviceId: 'ANDROID-NEW',
    });
    assert.equal(reg.status, 'PENDING_ACTIVATION');
    assert.equal(reg.phone, '+251911998877');
    assert.throws(
      () => ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: 'cashier-new-1', idempotencyKey: 'k-pend' }),
      /FORBIDDEN_CASHIER_INACTIVE/
    );

    // AC-CSH-03: cashier cannot self-activate
    assert.throws(
      () => ctx.catalog.activateCashier('m-addis-01', 'cashier-new-1', { userId: 'cashier-new-1', role: 'CASHIER' }),
      /FORBIDDEN/
    );

    // AC-CSH-02: merchant activates -> works -> merchant deactivates -> blocked again
    const active = ctx.catalog.activateCashier('m-addis-01', 'cashier-new-1', OWNER);
    assert.equal(active.status, 'ACTIVE');
    const order = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: 'cashier-new-1', idempotencyKey: 'k-act' });
    assert.ok(order.id);

    const deact = ctx.catalog.deactivateCashier('m-addis-01', 'cashier-new-1', 'Shift ended', OWNER);
    assert.equal(deact.status, 'DEACTIVATED');
    assert.throws(
      () => ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: 'cashier-new-1', idempotencyKey: 'k-deact' }),
      /FORBIDDEN_CASHIER_INACTIVE/
    );
    const auditActions = ctx.audit.list().map((a) => a.action);
    assert.ok(auditActions.includes('CASHIER_ACTIVATED'));
    assert.ok(auditActions.includes('CASHIER_DEACTIVATED'));
  });

  it('AC-CAT-01..03, AC-LOC-01, AC-ITEM-01, AC-QR-01..02, AC-LBL-01: Catalog, composite paths, signed QR & PDF labels', () => {
    const ctx = createEimpsContext({ seedDemo: true });
    const root = new Category({ merchantId: 'm-addis-01', name: 'Electronics', defaultVatRate: 0.15 });
    const phones = new Category({ merchantId: 'm-addis-01', name: 'Phones' });
    const acc = new Category({ merchantId: 'm-addis-01', name: 'Accessories' });
    phones.setParent(root);
    acc.setParent(phones);

    assert.deepEqual(acc.path().map((c) => c.name), ['Electronics', 'Phones', 'Accessories']);
    assert.equal(acc.effectiveVatRate(), 0.15);
    assert.throws(() => root.setParent(acc), /CYCLIC_CATEGORY/);

    const wh = new StorageLocation({ shopId: 'shop-bole-01', code: 'W1', type: 'Warehouse' });
    const bin = new StorageLocation({ shopId: 'shop-bole-01', code: 'A-03-2', type: 'Bin', parent: wh });
    assert.equal(bin.code, 'A-03-2');

    // Duplicate SKU rejected
    assert.throws(
      () =>
        ctx.catalog.createItem({
          merchantId: 'm-addis-01',
          sku: 'COF-YIRG-500',
          name: 'Dup',
          price: Money.fromEtb(100),
          cost: Money.fromEtb(50),
          categoryId: root.id,
          actor: OWNER,
        }),
      /DUPLICATE_SKU/
    );

    // Tampered QR rejected, live price returned after price update
    const coffee = ctx.catalog.items.get('item-coffee-500')!;
    const tampered = `${coffee.qrCode.payload.slice(0, -1)}0`;
    assert.equal(ItemQrCode.verify(tampered).valid, false);

    ctx.catalog.updateItemPrice(coffee.id, Money.fromEtb(520), OWNER);
    const resolved = ctx.catalog.getItemByQr(coffee.qrCode.payload);
    assert.equal(resolved.price.santim, 52000);

    const pdf = new LabelSheet([coffee]).toPdf();
    assert.ok(pdf.toString('utf8').startsWith('%PDF-'));
  });

  it('AC-PAR-01..05, AC-MRG-01..02, AC-IMG-01..02, AC-QRR-01: Receipt + SMS Text OCR -> FinancialVoucher, Merger, Hashing & QrRouter', () => {
    const ctx = createEimpsContext({ seedDemo: true });
    const factory = new ReceiptParserFactory();

    // AC-PAR-05: Camera SMS text message parsed to FinancialVoucher / ParsedReceipt
    const smsText =
      'Dear Selamawit, You have received ETB 1,250.00 from 0911223344 on 10/12/2026 14:22 via telebirr to account 251911000001. Transaction number: TB998811.';
    const parser = factory.resolve({ rawText: smsText, confidence: 0.92 });
    assert.ok(parser instanceof TelebirrSmsTextParser);
    const parsedSms = parser.parse({ rawText: smsText, confidence: 0.92 });
    assert.equal(parsedSms.sourceType, 'SMS_TEXT');
    assert.equal(parsedSms.amount.santim, 125000);
    assert.equal(parsedSms.payerPhone, '+251911223344');
    assert.equal(parsedSms.destinationAccount, '251911000001');

    // AC-MRG-02: QR vs OCR amount mismatch flags ReceiptQrMismatch
    const conflict = ReceiptMerger.merge(parsedSms, {
      provider: 'telebirr',
      transactionRef: 'TB998811',
      amount: Money.fromEtb(125), // QR says 125, OCR said 1250
    });
    assert.ok(conflict.mismatchReasons.some((r) => r.includes('ReceiptQrMismatch')));

    // AC-IMG-01 & AC-IMG-02: Duplicate pHash flagged, bad magic bytes quarantined
    const first = ctx.receiptImages.ingest({
      saleId: 's1',
      shopId: 'shop-bole-01',
      capturedBy: 'cashier-selam',
      imageBytes: JPEG_HEADER,
      perceptualHash: '0f0f0f0f0f0f0f0f',
      captureMode: 'SMS_MESSAGE',
      rawOcrText: smsText,
    });
    assert.equal(first.duplicateDetected, false);
    const second = ctx.receiptImages.ingest({
      saleId: 's2',
      shopId: 'shop-bole-01',
      capturedBy: 'cashier-selam',
      imageBytes: Buffer.concat([JPEG_HEADER, Buffer.from([1])]),
      perceptualHash: '0f0f0f0f0f0f0f0e', // Hamming distance 1 <= 6
      captureMode: 'SMS_MESSAGE',
      rawOcrText: smsText,
    });
    assert.equal(second.duplicateDetected, true);
    assert.throws(
      () =>
        ctx.receiptImages.ingest({
          saleId: 's3',
          shopId: 'shop-bole-01',
          capturedBy: 'cashier-selam',
          imageBytes: Buffer.from('MZ_NOT_AN_IMAGE'),
          perceptualHash: 'aaaaaaaaaaaaaaaa',
          captureMode: 'RECEIPT',
          rawOcrText: '',
        }),
      /SECURITY_QUARANTINE/
    );

    // AC-QRR-01: Unified QrRouter classifies and never auto-opens unknown URLs
    const coffee = ctx.catalog.items.get('item-coffee-500')!;
    const itemRes = ctx.qrRouter.route(coffee.qrCode.payload);
    assert.equal(itemRes.kind, 'ITEM');
    assert.equal(itemRes.item?.sku, 'COF-YIRG-500');
    const evil = ctx.qrRouter.route('https://evil.example/phish');
    assert.equal(evil.kind, 'UNKNOWN');
    assert.equal(evil.autoOpenUrl, false);
  });

  it('AC-SALE-01..05, AC-REC-01..03, AC-INV-01..03, AC-LDG-01..03, AC-SSVC-01, AC-MOR-01..03: Order Item Prompt, Tips/Fees, SMS Verification, FEFO & Two-Way Ledger', async () => {
    const ctx = createEimpsContext({
      seedDemo: true,
      externalLookup: async (_cfg, q) => q.transactionRef === 'TB777111',
    });

    const now = new Date('2026-12-10T11:25:00Z'); // 14:25 UTC+3
    const order = ctx.sales.createOrder({
      shopId: 'shop-bole-01',
      cashierId: 'cashier-selam',
      idempotencyKey: 'order-101',
    });

    // AC-SALE-05: Taking an SMS photo before registering items triggers promptRegisterItems = true
    const smsText =
      'Dear Dawit Hailu, You have received ETB 1,294.40 from 0911556677 on 10/12/2026 14:22 via telebirr to account 251911000001. Transaction number: TB777111.';
    const cap = await ctx.sales.captureReceiptOrSms({
      saleId: order.id,
      actor: CASHIER,
      imageBytes: JPEG_HEADER,
      perceptualHash: '1111222233334444',
      captureMode: 'SMS_MESSAGE',
      rawOcrText: smsText,
      ocrConfidence: 0.95,
      now,
    });
    assert.equal(cap.promptRegisterItems, true);
    assert.equal(cap.sale.status, 'awaitingItems');
    assert.equal(cap.payment.status, 'verified');
    assert.equal(cap.sale.customerName, 'Dawit Hailu');
    assert.equal(cap.sale.customerPhone, '+251911556677');
    assert.equal(cap.voucher.sourceType, 'SMS_TEXT');

    // Posting before registering items is blocked
    await assert.rejects(() => ctx.sales.post(order.id, 'post-empty', CASHIER), /ITEMS_REQUIRED/);

    // Register items + service fee + tip -> 2 x 480 = 960 net + 144 VAT (15%) + 19.20 service fee + 2.88 fee VAT + 168.32 tip = 1294.40
    ctx.sales.addLine(order.id, 'item-coffee-500', 2, CASHIER);
    ctx.sales.setFeesAndTip(
      order.id,
      { serviceFee: Money.fromEtb(19.2), tipAmount: Money.fromEtb(168.32) },
      CASHIER
    );
    assert.equal(order.grandTotal.santim, 129440);

    // Post atomically + verify idempotent retry (AC-SSVC-01)
    const posted1 = await ctx.sales.post(order.id, 'post-101', CASHIER);
    const posted2 = await ctx.sales.post(order.id, 'post-101', CASHIER);
    assert.equal(posted1.status, 'posted');
    assert.equal(posted2.salesVoucher?.irn, posted1.salesVoucher?.irn);
    assert.equal(ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500'), 23);

    // AC-LDG-01 & AC-LDG-03: Two-Way Ledger balances & Tip Payout
    assert.equal(ctx.ledger.twoWayTrialBalance().isBalanced, true);
    assert.equal(ctx.ledger.getAccountNetBalance('TipsPayable').santim, -16832);
    ctx.ledger.postTipPayout('tip-1', Money.fromEtb(168.32));
    assert.equal(ctx.ledger.getAccountNetBalance('TipsPayable').santim, 0);

    // Two-way reversal
    const revs = ctx.ledger.postReversal(order.id);
    assert.ok(revs.every((r) => r.direction === 'REVERSAL'));
    assert.equal(ctx.ledger.getAccountNetBalance('SalesRevenue').santim, 0);

    // AC-MOR-02 & AC-MOR-03: Outage Mode + sequential sync + cancellation credit note
    ctx.morGateway.simulateOutage = true;
    const outageVoucher = await ctx.vouchers.clearOrQueueOutage({
      saleId: 's-outage',
      shopId: 'shop-bole-01',
      netTotal: Money.fromEtb(100),
      vatTotal: Money.fromEtb(15),
      grossTotal: Money.fromEtb(115),
    });
    assert.equal(outageVoucher.status, 'manualPending');
    ctx.morGateway.simulateOutage = false;
    const synced = await ctx.vouchers.syncOutageQueue();
    assert.equal(synced, 1);
    assert.equal(outageVoucher.status, 'cleared');
    const cn = await ctx.vouchers.cancelVoucher(outageVoucher.id, 'Customer return');
    assert.equal(cn.status, 'cancelled');
    assert.equal(cn.grossTotal.santim, -11500);
  });

  it('AC-INV-01 & AC-INV-02: FEFO earliest expiry deducted first and negative stock blocked', () => {
    const ctx = createEimpsContext({ seedDemo: true });
    // Batch YG-12 expires 2026-12-16 (qty 25); add earlier batch expiring 2026-12-12 (qty 3)
    ctx.inventory.receiveBatch({
      id: 'batch-earlier',
      shopId: 'shop-bole-01',
      itemId: 'item-coffee-500',
      locationId: 'loc-b02',
      batchNo: 'YG-URGENT',
      expiryDate: '2026-12-12',
      quantity: 3,
      unitCost: Money.fromEtb(300),
      actor: OWNER,
    });
    const res = ctx.inventory.deductFefo({
      shopId: 'shop-bole-01',
      itemId: 'item-coffee-500',
      quantity: 5,
      referenceId: 'sale-fefo',
      actor: 'cashier-selam',
    });
    assert.equal(res.deductions[0].batchId, 'batch-earlier');
    assert.equal(res.deductions[0].qty, 3);
    assert.equal(res.deductions[1].qty, 2);

    assert.throws(
      () =>
        ctx.inventory.deductFefo({
          shopId: 'shop-bole-01',
          itemId: 'item-coffee-500',
          quantity: 999,
          referenceId: 'sale-over',
          actor: 'cashier-selam',
        }),
      /INSUFFICIENT_STOCK/
    );
  });

  it('AC-INTG-01..06 & AC-VFY-03: Payment Integration Console secrets masked, RBAC, SSRF block, SMS relay cascade & probe', async () => {
    const ctx = createEimpsContext({
      seedDemo: true,
      externalLookup: async () => {
        throw new Error('TIMEOUT'); // Force circuit failure to test cascade failover to SMS Relay
      },
    });

    // AC-INTG-01: Secrets masked on GET
    const masked = ctx.integrations.listMaskedConfigs('shop-bole-01', OWNER);
    assert.equal(masked[0].hasCredentials, true);
    assert.equal(JSON.stringify(masked).includes('tb-secret-demo'), false);

    // AC-INTG-02: Cashier & Manager blocked from writing integrations
    assert.throws(
      () =>
        ctx.integrations.upsertConfig({
          merchantId: 'm-addis-01',
          shopId: 'shop-bole-01',
          provider: 'telebirr',
          channelType: 'MERCHANT_API',
          receivingAccountNo: '999',
          receivingAccountName: 'Hijack',
          actor: CASHIER,
        }),
      /FORBIDDEN/
    );

    // AC-INTG-03: SSRF blocks private IP
    const tbCfg = ctx.integrations.configs.find((c) => c.provider === 'telebirr')!;
    assert.throws(() => ctx.integrations.testIntegration(tbCfg.id, 'https://127.0.0.1/steal', OWNER), /SSRF_BLOCKED/);

    // AC-INTG-06: Safe dry-run probe works and emits AuditRecord without touching ledger
    const beforeEntries = ctx.ledger.entries.length;
    const probe = ctx.integrations.testIntegration(tbCfg.id, 'https://transactioninfo.ethiotelecom.et/receipt/123', OWNER);
    assert.equal(probe.ok, true);
    assert.equal(ctx.ledger.entries.length, beforeEntries);

    // AC-INTG-04 & AC-INTG-05 & AC-VFY-03: Pair SMS device, sign SMS, fail API lookup -> failover to SMS match on (account, paidAt, amount)
    const dev = ctx.integrations.pairSmsRelayDevice('shop-bole-01', 'Owner Phone', OWNER);
    const paidAt = new Date('2026-12-10T12:00:00Z');
    const sig = PaymentIntegrationService.signSmsPayload(dev.id, 'cbe', 'FT26123456', 50000, dev.hmacSecret);

    assert.throws(
      () =>
        ctx.integrations.ingestSmsConfirmation({
          deviceId: dev.id,
          signature: 'bad-sig',
          provider: 'cbe',
          sender: 'CBE',
          rawBody: 'Credited ETB 500.00',
          parsedRef: 'FT26123456',
          destinationAccount: '1000123456789',
          amount: Money.fromEtb(500),
          paidAt,
        }),
      /INVALID_SMS_SIGNATURE/
    );

    ctx.integrations.ingestSmsConfirmation({
      deviceId: dev.id,
      signature: sig,
      provider: 'cbe',
      sender: 'CBE',
      rawBody: 'Credited ETB 500.00 Ref FT26123456',
      parsedRef: 'FT26123456',
      destinationAccount: '1000123456789',
      amount: Money.fromEtb(500),
      payerName: 'Hanna Bekele',
      payerPhone: '0911445566',
      paidAt,
    });

    const vfy = await ctx.verifierRegistry.verify({
      shopId: 'shop-bole-01',
      provider: 'cbe',
      transactionRef: 'FT26123456',
      destinationAccount: '1000123456789',
      amount: Money.fromEtb(500),
      paidAt,
    });
    assert.equal(vfy.verified, true);
    assert.equal(vfy.channelUsed, 'SMS_CONFIRMATION_RELAY');

    // Wrong account or wrong amount fails verification
    const wrongAmt = await ctx.verifierRegistry.verify({
      shopId: 'shop-bole-01',
      provider: 'cbe',
      transactionRef: 'FT26123456',
      destinationAccount: '1000123456789',
      amount: Money.fromEtb(505),
      paidAt,
    });
    assert.equal(wrongAmt.verified, false);
    assert.equal(wrongAmt.status, 'FLAGGED');
  });

  it('AC-CLS-01..02, AC-INS-01..02, AC-CUST-01, AC-MAN-01..02: Closing, Expiry Insights, Customer Consent, Manual Payment & Live HTTP', async () => {
    const ctx = createEimpsContext({ seedDemo: true });

    // AC-CUST-01
    assert.throws(() => ctx.operations.upsertCustomer({ phone: '0911223344', consentGiven: false }), /CONSENT_REQUIRED/);
    const cust = ctx.operations.upsertCustomer({ name: 'Biniyam', phone: '0911223344', consentGiven: true });
    assert.equal(cust.phone, '+251911223344');

    // AC-MAN-01..02
    const mp = ctx.operations.submitManualPayment({
      saleId: 's-man',
      amount: Money.fromEtb(1500),
      provider: 'cbe',
      reason: 'Mobile network down',
      actor: CASHIER,
    });
    assert.equal(mp.status, 'PendingApproval');
    assert.throws(() => ctx.operations.approveManualPayment(mp.id, CASHIER), /FORBIDDEN/);
    ctx.operations.approveManualPayment(mp.id, MANAGER);
    assert.equal(mp.status, 'Approved');

    // AC-INS-01..02
    const exp = InsightService.evaluateExpiry(ctx.inventory.batches, '2026-12-10');
    assert.equal(exp.nearExpiry7d.length, 1); // YG-12 expires 2026-12-16 (6 days)
    const restock = InsightService.computeRestock({ unitsSold: 30, daysWindow: 15, onHand: 8, leadDays: 5, safetyStock: 4 });
    assert.equal(restock.urgent, true);

    // AC-CLS-01..02
    const closing = ctx.operations.closeDay({
      shopId: 'shop-bole-01',
      businessDate: '2026-12-10',
      sales: [],
      vouchers: [],
      actualMobileMoney: Money.zero(),
      actor: MANAGER,
    });
    assert.equal(closing.status, 'locked');
    assert.throws(() => ctx.operations.reopenDay('shop-bole-01', '2026-12-10', 'Recount', MANAGER), /FORBIDDEN/);
    const reopened = ctx.operations.reopenDay('shop-bole-01', '2026-12-10', 'Recount', OWNER);
    assert.equal(reopened.status, 'reopened');

    // Live HTTP health, Bearer auth & multi-cashier endpoint verification
    const server = createServer(createHttpHandler(ctx));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      const health = await fetch(`${base}/health/ready`).then((r) => r.json() as Promise<{ status: string }>);
      assert.equal(health.status, 'ready');

      const unauthItems = await fetch(`${base}/api/v1/items`);
      assert.equal(unauthItems.status, 401);

      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: 'merchant-1234', deviceId: 'WEB-TEST' }),
      });
      assert.equal(loginRes.status, 200);
      const { token } = (await loginRes.json()) as { token: string };
      const items = await fetch(`${base}/api/v1/items`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then((r) => r.json() as Promise<unknown[]>);
      assert.equal(items.length, 2);
    } finally {
      server.close();
    }
  });

  it('AUD-CODE-001, 003, 004, 005 Regressions: Bearer RBAC, qrRaw mismatch, PII masking, privileged routes, and SSRF quarantine', async () => {
    const ctx = createEimpsContext({ seedDemo: true });

    // AUD-CODE-005: SSRF blocked external URL in verifier registry returns FLAGGED + writes AuditRecord
    const ssrfRes = await ctx.verifierRegistry.verify({
      shopId: 'shop-bole-01',
      provider: 'telebirr',
      transactionRef: 'TB-SSRF-1',
      destinationAccount: '251911000001',
      amount: Money.fromEtb(500),
      paidAt: new Date('2026-12-10T11:22:00Z'),
      receiptUrl: 'https://127.0.0.1/steal',
    });
    assert.equal(ssrfRes.verified, false);
    assert.equal(ssrfRes.status, 'FLAGGED');
    assert.equal(ssrfRes.reason, 'SSRF_BLOCKED');
    assert.ok(ctx.audit.list().some((a) => a.action === 'SSRF_BLOCKED'));

    // AUD-CODE-003: Server-provided qrRaw parsed cleanly and conflicts against OCR amount -> flagged
    const ord = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: CASHIER.userId, idempotencyKey: 'reg-qr-1' });
    const captured = await ctx.sales.captureReceiptOrSms({
      saleId: ord.id,
      actor: CASHIER,
      imageBytes: JPEG_HEADER,
      perceptualHash: '1122334455667788',
      captureMode: 'RECEIPT',
      rawOcrText: 'Telebirr Transaction Ref: TB998811 ETB 1,250.00 To Account: 251911000001 Phone: 0911667788 Paid At: 10/12/2026 14:22',
      ocrConfidence: 0.94,
      qrRaw: 'TB_RCPT|TB998811|125.00|251911000001|2026-12-10T11:22:00Z',
      now: new Date('2026-12-10T11:25:00Z'),
    });
    assert.equal(captured.payment.status, 'flagged');
    assert.ok(captured.payment.reasons.some((r) => r.includes('ReceiptQrMismatch')));

    const server = createServer(createHttpHandler(ctx));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Unknown cashier or bad/missing password login rejected 401 + audited (AUD-CODE-007)
      const badLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'ghost-cashier', role: 'CASHIER', password: 'x' }),
      });
      assert.equal(badLogin.status, 401);

      const wrongPin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: 'wrong-pin' }),
      });
      assert.equal(wrongPin.status, 401);

      const mLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: 'merchant-1234' }),
      }).then((r) => r.json() as Promise<{ token: string }>);
      const cLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'cashier-selam', role: 'CASHIER', password: 'cashier-1234' }),
      }).then((r) => r.json() as Promise<{ token: string }>);

      const mHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${mLogin.token}` };
      const cHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${cLogin.token}` };

      // AUD-CODE-009: Nested financialVouchers[].customerPhone masked on GET /api/v1/sales
      const salesList = await fetch(`${base}/api/v1/sales`, { headers: mHeaders }).then(
        (r) => r.json() as Promise<Array<{ customerPhone: string | null; financialVouchers: Array<{ customerPhone: string | null }> }>>
      );
      assert.ok(salesList.some((s) => s.financialVouchers.some((fv) => fv.customerPhone === '+2519****788')));

      // AUD-CODE-003: PII phone masked on merchant cashier list
      const cashiers = await fetch(`${base}/api/v1/merchants/m-addis-01/cashiers`, { headers: mHeaders }).then(
        (r) => r.json() as Promise<Array<{ phone: string }>>
      );
      assert.equal(cashiers.length, 2);
      assert.ok(cashiers.every((c) => c.phone.includes('****')));

      // AUD-CODE-004: Cashier forbidden on privileged voucher/ledger/audit/exception endpoints
      assert.equal((await fetch(`${base}/api/v1/vouchers/sync`, { method: 'POST', headers: cHeaders })).status, 403);
      assert.equal((await fetch(`${base}/api/v1/vouchers/v-1/cancel`, { method: 'POST', headers: cHeaders, body: '{}' })).status, 403);
      assert.equal((await fetch(`${base}/api/v1/ledger/tip-payouts`, { method: 'POST', headers: cHeaders, body: JSON.stringify({ amountEtb: 10 }) })).status, 403);
      assert.equal((await fetch(`${base}/api/v1/audit`, { headers: cHeaders })).status, 403);
      assert.equal((await fetch(`${base}/api/v1/reports/receipt-exceptions`, { headers: cHeaders })).status, 403);

      // Merchant can call privileged routes + query flagged exceptions + audit records appended
      const syncRes = await fetch(`${base}/api/v1/vouchers/sync`, { method: 'POST', headers: mHeaders });
      assert.equal(syncRes.status, 200);
      const excRes = await fetch(`${base}/api/v1/reports/receipt-exceptions`, { headers: mHeaders }).then(
        (r) => r.json() as Promise<{ exceptions: Array<{ status: string }>; quarantinedCount: number }>
      );
      assert.equal(excRes.exceptions.length, 1);
      assert.equal(excRes.exceptions[0].status, 'flagged');
      const auditRows = await fetch(`${base}/api/v1/audit`, { headers: mHeaders }).then(
        (r) => r.json() as Promise<Array<{ action: string }>>
      );
      assert.ok(auditRows.some((a) => a.action === 'VOUCHERS_OUTAGE_SYNCED'));
      assert.ok(auditRows.some((a) => a.action === 'USER_LOGIN_FAILED'));

      // AUD-CODE-007: Fail closed in production when EIMPS_AUTH_SECRET is missing
      const prevNodeEnv = process.env.NODE_ENV;
      const prevSecret = process.env.EIMPS_AUTH_SECRET;
      process.env.NODE_ENV = 'production';
      delete process.env.EIMPS_AUTH_SECRET;
      try {
        const { resolveAuthSecret } = await import('../src/shared/auth.ts');
        assert.throws(() => resolveAuthSecret(), /EIMPS_AUTH_SECRET_REQUIRED_IN_PRODUCTION/);
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevSecret !== undefined) process.env.EIMPS_AUTH_SECRET = prevSecret;
      }
    } finally {
      server.close();
    }
  });

  it('AC-TRF-01 & AC-V2-01..06: Edge Traffic Conversion, Privacy Guard, PluginEventBus/EAS, SecurityFusion, Audio Opt-In, Delivery & Promo Ledger', async () => {
    const ctx = createEimpsContext({
      seedDemo: true,
      externalLookup: async (_cfg, q) => q.transactionRef === 'TB888222',
    });
    const easSub = new EasGateSubscriber();
    easSub.attach(ctx.eventBus);

    // Register & login Cashier + Merchant over HTTP for live Slice 8 endpoints
    ctx.auth.registerCredential('merchant-1', 'MERCHANT', 'merchant-pass');
    ctx.auth.registerCredential('cashier-selam', 'CASHIER', 'cashier-pass');
    const server = createServer(createHttpHandler(ctx));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected port');
      const base = `http://127.0.0.1:${addr.port}`;

      const login = async (userId: string, role: string, password: string) => {
        const res = await fetch(`${base}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, role, password }),
        });
        return ((await res.json()) as { token: string }).token;
      };
      const merchantHeaders = {
        Authorization: `Bearer ${await login('merchant-1', 'MERCHANT', 'merchant-pass')}`,
        'Content-Type': 'application/json',
      };
      const cashierHeaders = {
        Authorization: `Bearer ${await login('cashier-selam', 'CASHIER', 'cashier-pass')}`,
        'Content-Type': 'application/json',
      };

      // Privacy guard rejects faceImage & customerPhone (AC-TRF-01)
      assert.equal(
        (
          await fetch(`${base}/api/v1/traffic/events`, {
            method: 'POST',
            headers: cashierHeaders,
            body: JSON.stringify({ shopId: 'shop-bole-01', direction: 'in', faceImage: 'base64...' }),
          })
        ).status,
        400
      );
      assert.equal(
        (
          await fetch(`${base}/api/v1/traffic/events`, {
            method: 'POST',
            headers: cashierHeaders,
            body: JSON.stringify({ shopId: 'shop-bole-01', direction: 'in', customerPhone: '+251911000000' }),
          })
        ).status,
        400
      );
      assert.equal(
        (
          await fetch(`${base}/api/v1/traffic/events`, {
            method: 'POST',
            headers: cashierHeaders,
            body: JSON.stringify({ shopId: 'shop-bole-01', direction: 'in', observedAt: 'not-a-date' }),
          })
        ).status,
        400
      );

      // Group clustering + idempotent retry (2 events within 1s = group 1; +1 event 10s later = group 2)
      const postTraffic = (body: Record<string, unknown>, key: string) =>
        fetch(`${base}/api/v1/traffic/events`, {
          method: 'POST',
          headers: { ...cashierHeaders, 'Idempotency-Key': key },
          body: JSON.stringify(body),
        });
      assert.equal((await postTraffic({ shopId: 'shop-bole-01', direction: 'in', observedAt: '2026-12-10T10:00:00Z' }, 'trf-1')).status, 201);
      assert.equal((await postTraffic({ shopId: 'shop-bole-01', direction: 'in', observedAt: '2026-12-10T10:00:00Z' }, 'trf-1')).status, 201); // deduped
      assert.equal((await postTraffic({ shopId: 'shop-bole-01', direction: 'in', observedAt: '2026-12-10T10:00:01Z' }, 'trf-2')).status, 201);
      assert.equal((await postTraffic({ shopId: 'shop-bole-01', direction: 'in', observedAt: '2026-12-10T10:00:11Z' }, 'trf-3')).status, 201);
      assert.equal((await postTraffic({ shopId: 'shop-bole-01', direction: 'out', observedAt: '2026-12-10T10:05:00Z' }, 'trf-4')).status, 201);

      // Post 1 completed sale + keep 1 draft sale (draft excluded from paid) + verify EasGateSubscriber
      const draftOrder = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: 'cashier-selam', idempotencyKey: 'trf-draft' });
      assert.equal(draftOrder.status, 'draft');

      const paidOrder = ctx.sales.createOrder({ shopId: 'shop-bole-01', cashierId: 'cashier-selam', idempotencyKey: 'trf-paid' });
      ctx.sales.addLine(paidOrder.id, 'item-coffee-500', 1, CASHIER); // 480 + 72 VAT + 9.60 fee + 1.44 fee VAT = 563.04 ETB
      assert.equal(paidOrder.grandTotal.santim, 56304);
      const smsOk =
        'Dear Sara, You have received ETB 563.04 from 0911445566 on 10/12/2026 13:10 via telebirr to account 251911000001. Transaction number: TB888222.';
      const capPaid = await ctx.sales.captureReceiptOrSms({
        saleId: paidOrder.id,
        actor: CASHIER,
        imageBytes: JPEG_HEADER,
        perceptualHash: '5555666677778888',
        captureMode: 'SMS_MESSAGE',
        rawOcrText: smsOk,
        ocrConfidence: 0.96,
        now: new Date('2026-12-10T10:12:00Z'),
      });
      assert.deepEqual(capPaid.payment.reasons, []);
      await ctx.sales.post(paidOrder.id, 'post-trf-paid', CASHIER);
      assert.deepEqual(easSub.deactivatedTags, ['COF-YIRG-500']);

      // Cashier blocked (403) from analytics; Merchant sees clustered conversion + peak UTC+3 hour (13:00)
      assert.equal((await fetch(`${base}/api/v1/analytics/traffic?shopId=shop-bole-01`, { headers: cashierHeaders })).status, 403);
      const analyticsRes = await fetch(`${base}/api/v1/analytics/traffic?shopId=shop-bole-01`, { headers: merchantHeaders });
      assert.equal(analyticsRes.status, 200);
      const report = (await analyticsRes.json()) as ReturnType<typeof ConversionService.build>;
      assert.equal(report.rawEntries, 3);
      assert.equal(report.estimatedGroups, 2);
      assert.equal(report.currentlyInside, 2);
      assert.equal(report.paid, 1);
      assert.equal(report.buyers, 1);
      assert.equal(report.abandoned, 1);
      assert.equal(report.conversionRate, 0.5);
      assert.equal(report.peakHourUtcPlus3, '13:00');

      // SecurityFusionService (AC-V2)
      const fusion = new SecurityFusionService();
      const t0 = new Date('2026-12-10T10:20:00Z');
      const t1 = new Date('2026-12-10T10:20:04Z');
      const highAlert = fusion.correlate(
        'shop-bole-01',
        [
          { source: 'EasTagDetector', at: t0 },
          { source: 'WeightDoorDetector', at: t1, hasWeightIncrease: true },
        ],
        false
      );
      assert.equal(highAlert?.confidence, 'HIGH');
      assert.equal(fusion.correlate('shop-bole-01', [{ source: 'EasTagDetector', at: t0 }], false)?.confidence, 'LOW');
      assert.equal(fusion.correlate('shop-bole-01', [{ source: 'EasTagDetector', at: t0 }], true), null);

      // AskedItemListener privacy opt-in (AC-V2)
      assert.throws(() => new AskedItemListener(false).startStream({}), /FEATURE_DISABLED/);
      assert.deepEqual(new AskedItemListener(true).startStream({ transcriptHint: 'Buna' }), {
        accepted: true,
        storedRawAudio: false,
      });

      // DeliveryService FEFO stock reservation, dispatch deduction & cancel release (AC-V2 / AUD-S8-002)
      const onHandBeforeDelivery = ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500');
      assert.throws(() => ctx.deliveries.accept('item-coffee-500', 1000, 'shop-bole-01'), /INSUFFICIENT_STOCK/);
      const d1 = ctx.deliveries.accept('item-coffee-500', 2, 'shop-bole-01');
      const d2 = ctx.deliveries.accept('item-coffee-500', 1, 'shop-bole-01');
      assert.equal(ctx.deliveries.getReserved('item-coffee-500', 'shop-bole-01'), 3);
      assert.equal(ctx.deliveries.dispatch(d1.id, 'cashier-selam').status, 'dispatched');
      assert.equal(ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500'), onHandBeforeDelivery - 2);
      assert.equal(ctx.deliveries.getReserved('item-coffee-500', 'shop-bole-01'), 1);
      assert.equal(ctx.deliveries.cancel(d2.id).status, 'cancelled');
      assert.equal(ctx.inventory.getTotalOnHand('shop-bole-01', 'item-coffee-500'), onHandBeforeDelivery - 2);
      assert.equal(ctx.deliveries.getReserved('item-coffee-500', 'shop-bole-01'), 0);

      // PromoVoucherService single-use + balanced Discounts ledger (AC-V2)
      const promo = new PromoVoucherService(ctx.ledger);
      promo.issue('ETHIO20', Money.fromEtb(20), 1);
      const redeemed = promo.redeem('ETHIO20', Money.fromEtb(100), paidOrder.id);
      assert.equal(redeemed.discount.santim, 2000);
      assert.equal(redeemed.discountedTotal.santim, 8000);
      assert.throws(() => promo.redeem('ETHIO20', Money.fromEtb(100), paidOrder.id), /VOUCHER_ALREADY_REDEEMED/);
      assert.equal(ctx.ledger.twoWayTrialBalance().isBalanced, true);
    } finally {
      server.close();
    }
  });
});
