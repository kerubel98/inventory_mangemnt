import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createEimpsContext } from '../src/app.ts';
import { createHttpHandler } from '../src/server.ts';
import { PaymentIntegrationService } from '../src/payment/integrations.ts';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeSamplePng(): Buffer {
  const width = 16;
  const height = 16;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  const raw = Buffer.alloc(height * (1 + width));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width)] = 0;
    for (let x = 0; x < width; x++) raw[y * (1 + width) + 1 + x] = (x * 15 + y * 5) % 256;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', deflateSync(raw)),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function waitForHealth(url: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Service never became ready: ${url}`);
}

describe('EIMPS Live Cross-Process Full-Stack HTTP E2E', () => {
  it('Full lifecycle: Cashier register/activate -> SMS Relay -> Live Python OCR Worker -> Item Prompt -> Tips/Fees -> Atomic Post -> Daily Closing', async () => {
    const ocrPort = 18100;
    const ocrDir = resolve(import.meta.dirname, '../../ocr-worker');
    const ocrProc = spawn('python', ['worker.py'], {
      cwd: ocrDir,
      env: { ...process.env, PORT: String(ocrPort) },
      stdio: 'ignore',
    });

    let apiServer: ReturnType<typeof createServer> | null = null;
    try {
      await waitForHealth(`http://127.0.0.1:${ocrPort}/health/ready`);

      const ctx = createEimpsContext({
        seedDemo: true,
        ocrWorkerUrl: `http://127.0.0.1:${ocrPort}`,
      });
      apiServer = createServer(createHttpHandler(ctx));
      await new Promise<void>((r) => apiServer!.listen(0, '127.0.0.1', r));
      const apiPort = (apiServer.address() as { port: number }).port;
      const base = `http://127.0.0.1:${apiPort}`;

      const jsonHeaders = { 'Content-Type': 'application/json' };
      const cashierId = 'cashier-e2e';

      // AUD-CODE-001: Unauthenticated & spoofed X-Actor-Id calls must return 401
      const unauthSales = await fetch(`${base}/api/v1/sales`);
      assert.equal(unauthSales.status, 401);
      const spoofedSales = await fetch(`${base}/api/v1/sales`, {
        headers: { 'X-Actor-Id': 'merchant-1', 'X-Actor-Role': 'MERCHANT' },
      });
      assert.equal(spoofedSales.status, 401);

      // AUD-CODE-007: Login without password or with wrong password must return 401
      const noPwdLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT' }),
      });
      assert.equal(noPwdLogin.status, 401);

      const merchantLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: 'merchant-1234', deviceId: 'WEB-E2E' }),
      });
      assert.equal(merchantLogin.status, 200);
      const { token: merchantToken } = (await merchantLogin.json()) as { token: string };
      const merchantHeaders = { ...jsonHeaders, Authorization: `Bearer ${merchantToken}` };

      // 1. Cashier self-registers with PIN -> starts PENDING_ACTIVATION with masked phone -> logs in -> blocked 403 on create order
      const regRes = await fetch(`${base}/api/v1/cashiers/register`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          merchantCodeOrId: 'ADDIS01',
          shopId: 'shop-bole-01',
          cashierUserId: cashierId,
          fullName: 'E2E Cashier',
          phone: '0911889900',
          pin: 'cashier-e2e-pin',
          deviceId: 'E2E-FLUTTER',
        }),
      });
      assert.equal(regRes.status, 201);
      const regBody = (await regRes.json()) as { phone: string; status: string };
      assert.equal(regBody.status, 'PENDING_ACTIVATION');
      assert.match(regBody.phone, /\*\*\*\*/);

      const cashierLogin = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ userId: cashierId, role: 'CASHIER', password: 'cashier-e2e-pin', deviceId: 'E2E-FLUTTER' }),
      });
      assert.equal(cashierLogin.status, 200);
      const { token: cashierToken } = (await cashierLogin.json()) as { token: string };
      const cashierHeaders = { ...jsonHeaders, Authorization: `Bearer ${cashierToken}` };

      const blockedOrder = await fetch(`${base}/api/v1/sales`, {
        method: 'POST',
        headers: { ...cashierHeaders, 'Idempotency-Key': 'e2e-blk' },
        body: JSON.stringify({ shopId: 'shop-bole-01' }),
      });
      assert.equal(blockedOrder.status, 403);

      // 2. Merchant activates Cashier
      const actRes = await fetch(`${base}/api/v1/merchants/m-addis-01/cashiers/${cashierId}/activate`, {
        method: 'POST',
        headers: merchantHeaders,
        body: '{}',
      });
      assert.equal(actRes.status, 200);

      // 3. Pair SMS Relay & ingest signed CBE confirmation (total 602.00 ETB = 552.00 coffee+VAT + 10.00 fee + 1.50 feeVAT + 38.50 tip)
      const pairRes = await fetch(`${base}/api/v1/shops/shop-bole-01/sms-devices/pair`, {
        method: 'POST',
        headers: merchantHeaders,
        body: JSON.stringify({ deviceName: 'E2E Phone' }),
      });
      const dev = (await pairRes.json()) as { id: string; hmacSecret: string };
      const now = new Date('2026-12-10T11:25:00Z'); // 14:25 UTC+3
      const paidAt = new Date('2026-12-10T11:22:00Z'); // 14:22 UTC+3
      const sig = PaymentIntegrationService.signSmsPayload(dev.id, 'cbe', 'FT26E2E999', 60200, dev.hmacSecret);

      const smsIngest = await fetch(`${base}/api/v1/integrations/sms-confirmations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: dev.id,
          signature: sig,
          provider: 'cbe',
          sender: 'CBE',
          rawBody: 'Your Account 1000123456789 has been credited with ETB 602.00 from Sara Tadesse 0911334455 on 10/12/2026 14:22 FT26E2E999',
          parsedRef: 'FT26E2E999',
          destinationAccount: '1000123456789',
          amountEtb: 602.0,
          payerName: 'Sara Tadesse',
          payerPhone: '0911334455',
          paidAt: paidAt.toISOString(),
        }),
      });
      assert.equal(smsIngest.status, 201);

      // 4. Cashier creates Order & uploads photographed SMS text -> calls LIVE Python OCR Worker -> prompts item registration
      const ordRes = await fetch(`${base}/api/v1/sales`, {
        method: 'POST',
        headers: { ...cashierHeaders, 'Idempotency-Key': 'e2e-ord-1' },
        body: JSON.stringify({ shopId: 'shop-bole-01' }),
      });
      assert.equal(ordRes.status, 201);
      const ord = (await ordRes.json()) as { id: string };

      const rcptRes = await fetch(`${base}/api/v1/sales/${ord.id}/receipt`, {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          imageBase64: makeSamplePng().toString('base64'),
          captureMode: 'SMS_MESSAGE',
          rawOcrText: 'Your Account 1000123456789 has been credited with ETB 602.00 from Sara Tadesse 0911334455 on 10/12/2026 14:22 FT26E2E999',
          ocrConfidence: 0.94,
          now: now.toISOString(),
        }),
      });
      assert.equal(rcptRes.status, 200);
      const rcptData = (await rcptRes.json()) as {
        promptRegisterItems: boolean;
        payment: { status: string };
        voucher: { sourceType: string; customerName: string; customerPhone: string };
      };
      assert.equal(rcptData.promptRegisterItems, true);
      assert.equal(rcptData.payment.status, 'verified');
      assert.equal(rcptData.voucher.sourceType, 'SMS_TEXT');
      assert.equal(rcptData.voucher.customerName, 'Sara Tadesse');
      assert.equal(rcptData.voucher.customerPhone, '+251911334455');

      // 5. Register Item + Set Fees/Tips -> Confirm Atomic Sale
      await fetch(`${base}/api/v1/sales/${ord.id}/lines`, {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({ itemId: 'item-coffee-500', quantity: 1 }),
      });
      await fetch(`${base}/api/v1/sales/${ord.id}/fees-tips`, {
        method: 'PATCH',
        headers: cashierHeaders,
        body: JSON.stringify({ serviceFeeEtb: 10.0, tipEtb: 38.5 }),
      });
      const confirmRes = await fetch(`${base}/api/v1/sales/${ord.id}/confirm`, {
        method: 'POST',
        headers: { ...cashierHeaders, 'Idempotency-Key': 'e2e-post-1' },
        body: '{}',
      });
      assert.equal(confirmRes.status, 200);
      const posted = (await confirmRes.json()) as { status: string; grandTotal: { santim: number }; salesVoucher: { status: string } };
      assert.equal(posted.status, 'posted');
      assert.equal(posted.grandTotal.santim, 60200);
      assert.equal(posted.salesVoucher.status, 'cleared');

      // 6. Verify Two-Way Ledger, PII masking (including nested financialVouchers) on GET /sales, & Lock Daily Closing
      const salesListRes = await fetch(`${base}/api/v1/sales`, { headers: merchantHeaders });
      assert.equal(salesListRes.status, 200);
      const salesList = (await salesListRes.json()) as Array<{
        customerPhone: string | null;
        financialVouchers: Array<{ customerPhone: string | null }>;
      }>;
      assert.ok(salesList.some((s) => s.customerPhone?.includes('****')));
      assert.ok(salesList.every((s) => s.financialVouchers.every((fv) => !fv.customerPhone || fv.customerPhone.includes('****'))));

      const ledgerRes = await fetch(`${base}/api/v1/ledger/two-way-reconciliation`, { headers: merchantHeaders });
      const ledger = (await ledgerRes.json()) as { trialBalance: { isBalanced: boolean } };
      assert.equal(ledger.trialBalance.isBalanced, true);

      const closeRes = await fetch(`${base}/api/v1/closings/2026-12-10/close`, {
        method: 'POST',
        headers: merchantHeaders,
        body: JSON.stringify({ shopId: 'shop-bole-01', actualMobileMoneyEtb: 602.0 }),
      });
      assert.equal(closeRes.status, 200);
      const closing = (await closeRes.json()) as { status: string; variance: { santim: number } };
      assert.equal(closing.status, 'locked');
      assert.equal(closing.variance.santim, 0);
    } finally {
      apiServer?.close();
      ocrProc.kill();
    }
  });
});
