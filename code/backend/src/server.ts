import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createEimpsContext, type EimpsContext } from './app.ts';
import { assertRole, type UserRole } from './shared/audit.ts';
import { issueAuthToken, verifyBearerHeader } from './shared/auth.ts';
import { maskPhone } from './shared/ethiopian.ts';
import { Money } from './shared/money.ts';
import type { PaymentProvider } from './payment/parsers.ts';
import type { VerificationChannelType } from './payment/integrations.ts';
import { ConversionService } from './analytics/traffic_v2.ts';
import { InsightService } from './operations/operations.ts';

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function sanitizeSaleDto<T extends {
  customerPhone?: string | null;
  payment?: { payerPhone?: string | null } | null;
  financialVouchers?: Array<{ customerPhone?: string | null }>;
}>(s: T): T {
  return {
    ...s,
    customerPhone: s.customerPhone ? maskPhone(s.customerPhone) : null,
    payment: s.payment
      ? { ...s.payment, payerPhone: s.payment.payerPhone ? maskPhone(s.payment.payerPhone) : null }
      : null,
    financialVouchers: Array.isArray(s.financialVouchers)
      ? s.financialVouchers.map((fv) => ({
          ...fv,
          customerPhone: fv.customerPhone ? maskPhone(fv.customerPhone) : null,
        }))
      : [],
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Id, Idempotency-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(body));
}

export function createHttpHandler(ctx: EimpsContext) {
  const instanceId = process.env.INSTANCE_ID ?? 'api-local';

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    try {
      // Public HA Health Probes
      if (method === 'GET' && path === '/health/live') {
        sendJson(res, 200, { status: 'alive', instanceId });
        return;
      }
      if (method === 'GET' && path === '/health/ready') {
        if (ctx.pgPool) {
          try {
            const client = await ctx.pgPool.connect();
            try {
              await client.query('SELECT 1');
            } finally {
              client.release();
            }
          } catch {
            sendJson(res, 503, { status: 'degraded', instanceId, error: 'DB_UNAVAILABLE' });
            return;
          }
        }
        sendJson(res, 200, {
          status: 'ready',
          instanceId,
          merchants: ctx.catalog.merchants.size,
          ocrWorkerConfigured: Boolean(ctx.ocrWorker),
          postgresConfigured: Boolean(ctx.pgPool),
        });
        return;
      }

      // Public Auth Token Exchange (AUD-CODE-001 & AUD-CODE-007 credential check)
      if (method === 'POST' && path === '/api/v1/auth/login') {
        const b = await readJsonBody(req);
        const userId = String(b.userId ?? '').trim();
        const rawRole = String(b.role ?? '').toUpperCase();
        const credential = typeof b.password === 'string' ? b.password : typeof b.pin === 'string' ? b.pin : undefined;
        if (!userId || (rawRole !== 'CASHIER' && rawRole !== 'MANAGER' && rawRole !== 'MERCHANT')) {
          sendJson(res, 400, { error: 'INVALID_CREDENTIALS_PAYLOAD' });
          return;
        }
        const role: UserRole = rawRole;
        if (role === 'CASHIER') {
          const exists = Array.from(ctx.catalog.memberships.values()).some((m) => m.cashierUserId === userId);
          if (!exists) {
            sendJson(res, 401, { error: 'UNKNOWN_CASHIER_ACCOUNT' });
            return;
          }
        }
        if (!ctx.auth.verifyCredentials(userId, role, credential)) {
          ctx.audit.append({
            actor: userId,
            action: 'USER_LOGIN_FAILED',
            entityType: 'AuthSession',
            entityId: userId,
            beforeJson: null,
            afterJson: JSON.stringify({ role, reason: 'INVALID_CREDENTIALS' }),
            deviceId: b.deviceId ? String(b.deviceId) : null,
          });
          sendJson(res, 401, { error: 'INVALID_CREDENTIALS' });
          return;
        }
        const actor = { userId, role, deviceId: b.deviceId ? String(b.deviceId) : undefined };
        const token = issueAuthToken(actor);
        ctx.audit.append({
          actor: userId,
          action: 'USER_LOGIN_SUCCEEDED',
          entityType: 'AuthSession',
          entityId: userId,
          beforeJson: null,
          afterJson: JSON.stringify({ role }),
          deviceId: actor.deviceId ?? null,
        });
        sendJson(res, 200, { token, actor });
        return;
      }

      // Public Cashier Self-Registration (starts PENDING_ACTIVATION)
      if (method === 'POST' && path === '/api/v1/cashiers/register') {
        const b = await readJsonBody(req);
        const m = ctx.catalog.registerCashier({
          merchantCodeOrId: String(b.merchantCodeOrId),
          shopId: b.shopId ? String(b.shopId) : undefined,
          cashierUserId: String(b.cashierUserId),
          fullName: String(b.fullName),
          phone: String(b.phone),
          deviceId: String(b.deviceId ?? 'FLUTTER-POS'),
        });
        const pin = typeof b.pin === 'string' && b.pin.length >= 4
          ? b.pin
          : process.env.NODE_ENV !== 'production'
            ? (process.env.EIMPS_DEMO_CASHIER_PIN ?? 'cashier-1234')
            : '';
        if (!pin) {
          sendJson(res, 400, { error: 'CASHIER_PIN_REQUIRED' });
          return;
        }
        ctx.auth.registerCredential(m.cashierUserId, 'CASHIER', pin);
        if (ctx.pgRepo) await ctx.pgRepo.upsertCashierMembership(m);
        sendJson(res, 201, { ...m, phone: maskPhone(m.phone) });
        return;
      }

      // HMAC-Authenticated Device Webhook (does not require Bearer user token)
      if (method === 'POST' && path === '/api/v1/integrations/sms-confirmations') {
        const b = await readJsonBody(req);
        const evt = ctx.integrations.ingestSmsConfirmation({
          deviceId: String(b.deviceId),
          signature: String(b.signature),
          provider: String(b.provider) as PaymentProvider,
          sender: String(b.sender ?? 'CBE'),
          rawBody: String(b.rawBody),
          parsedRef: String(b.parsedRef),
          destinationAccount: String(b.destinationAccount),
          amount: Money.fromEtb(Number(b.amountEtb)),
          payerName: b.payerName ? String(b.payerName) : null,
          payerPhone: b.payerPhone ? String(b.payerPhone) : null,
          paidAt: b.paidAt ? new Date(String(b.paidAt)) : new Date(),
        });
        sendJson(res, 201, evt);
        return;
      }

      // All remaining /api/v1/* endpoints require verified Bearer token (AUD-CODE-001)
      const actor = verifyBearerHeader(req.headers.authorization);

      const listCashierMatch = /^\/api\/v1\/merchants\/([^/]+)\/cashiers$/.exec(path);
      if (method === 'GET' && listCashierMatch) {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const pgCashiers = ctx.pgRepo ? await ctx.pgRepo.listCashierMemberships(listCashierMatch[1]) : [];
        const rawList = pgCashiers.length > 0 ? pgCashiers : ctx.catalog.listCashiersByMerchant(listCashierMatch[1]);
        const list = rawList.map((m) => ({
          ...m,
          phone: maskPhone(m.phone), // AUD-CODE-003 PII masking
        }));
        sendJson(res, 200, list);
        return;
      }

      const actCashierMatch = /^\/api\/v1\/merchants\/([^/]+)\/cashiers\/([^/]+)\/(activate|deactivate)$/.exec(path);
      if (method === 'POST' && actCashierMatch) {
        const [, merchantId, cashierId, op] = actCashierMatch;
        const b = await readJsonBody(req);
        const updated = op === 'activate'
          ? ctx.catalog.activateCashier(merchantId, cashierId, actor)
          : ctx.catalog.deactivateCashier(merchantId, cashierId, String(b.reason ?? 'Merchant action'), actor);
        if (ctx.pgRepo) await ctx.pgRepo.upsertCashierMembership(updated);
        sendJson(res, 200, { ...updated, phone: maskPhone(updated.phone) });
        return;
      }

      // Catalog & QR
      if (method === 'GET' && path === '/api/v1/items') {
        sendJson(res, 200, Array.from(ctx.catalog.items.values()).map((it) => ({
          id: it.id,
          sku: it.sku,
          name: it.name,
          priceEtb: it.price.toEtbString(),
          priceSantim: it.price.santim,
          defaultLocationCode: it.defaultLocationCode,
          qrPayload: it.qrCode.payload,
        })));
        return;
      }

      if (method === 'POST' && path === '/api/v1/qr/resolve') {
        const b = await readJsonBody(req);
        sendJson(res, 200, ctx.qrRouter.route(String(b.rawPayload ?? '')));
        return;
      }

      // Orders / Sales + Receipt/SMS Capture
      if (method === 'GET' && path === '/api/v1/sales') {
        const pgSales = ctx.pgRepo ? await ctx.pgRepo.listSalesFromDb() : [];
        const source = pgSales.length > 0 ? pgSales : Array.from(ctx.sales.sales.values());
        const list = source.map((s) => sanitizeSaleDto(s)); // AUD-CODE-003 & AUD-CODE-009 nested PII masking
        sendJson(res, 200, list);
        return;
      }

      if (method === 'POST' && path === '/api/v1/sales') {
        const b = await readJsonBody(req);
        const key = String(req.headers['idempotency-key'] ?? b.idempotencyKey ?? Date.now());
        const sale = ctx.sales.createOrder({
          shopId: String(b.shopId),
          cashierId: actor.userId,
          customerName: b.customerName ? String(b.customerName) : null,
          customerPhone: b.customerPhone ? String(b.customerPhone) : null,
          idempotencyKey: key,
        });
        if (ctx.pgRepo) await ctx.pgRepo.upsertSaleSnapshot(sale);
        sendJson(res, 201, sale);
        return;
      }

      const addLineMatch = /^\/api\/v1\/sales\/([^/]+)\/lines$/.exec(path);
      if (method === 'POST' && addLineMatch) {
        const b = await readJsonBody(req);
        const sale = ctx.sales.addLine(addLineMatch[1], String(b.itemId), Number(b.quantity ?? 1), actor);
        if (ctx.pgRepo) await ctx.pgRepo.upsertSaleSnapshot(sale);
        sendJson(res, 200, sale);
        return;
      }

      const feeTipMatch = /^\/api\/v1\/sales\/([^/]+)\/fees-tips$/.exec(path);
      if (method === 'PATCH' && feeTipMatch) {
        const b = await readJsonBody(req);
        const sale = ctx.sales.setFeesAndTip(
          feeTipMatch[1],
          {
            serviceFee: b.serviceFeeEtb !== undefined ? Money.fromEtb(Number(b.serviceFeeEtb)) : undefined,
            tipAmount: b.tipEtb !== undefined ? Money.fromEtb(Number(b.tipEtb)) : undefined,
          },
          actor
        );
        if (ctx.pgRepo) await ctx.pgRepo.upsertSaleSnapshot(sale);
        sendJson(res, 200, sale);
        return;
      }

      const receiptMatch = /^\/api\/v1\/sales\/([^/]+)\/receipt$/.exec(path);
      if (method === 'POST' && receiptMatch) {
        const b = await readJsonBody(req);
        const imgBytes = Buffer.from(String(b.imageBase64 ?? ''), 'base64');
        const result = await ctx.sales.captureReceiptOrSms({
          saleId: receiptMatch[1],
          actor,
          imageBytes: imgBytes,
          perceptualHash: String(b.perceptualHash ?? '0000000000000000'),
          captureMode: b.captureMode === 'SMS_MESSAGE' ? 'SMS_MESSAGE' : 'RECEIPT',
          rawOcrText: String(b.rawOcrText ?? ''),
          ocrConfidence: Number(b.ocrConfidence ?? 0.9),
          qrRaw: b.qrRaw ? String(b.qrRaw) : null,
          receiptUrl: b.receiptUrl ? String(b.receiptUrl) : undefined,
          now: b.now ? new Date(String(b.now)) : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      const payStatusMatch = /^\/api\/v1\/sales\/([^/]+)\/payment-status$/.exec(path);
      if (method === 'GET' && payStatusMatch) {
        const sale = ctx.sales.sales.get(payStatusMatch[1]);
        if (!sale) throw new Error('SALE_NOT_FOUND');
        sendJson(res, 200, {
          saleStatus: sale.status,
          payment: sale.payment,
          requiresItemRegistrationPrompt: sale.requiresItemRegistrationPrompt,
          financialVouchers: sale.financialVouchers,
        });
        return;
      }

      const confirmMatch = /^\/api\/v1\/sales\/([^/]+)\/confirm$/.exec(path);
      if (method === 'POST' && confirmMatch) {
        const key = String(req.headers['idempotency-key'] ?? `${confirmMatch[1]}-confirm`);
        const posted = await ctx.sales.post(confirmMatch[1], key, actor);
        sendJson(res, 200, posted);
        return;
      }

      // Receipt Exceptions Report (AUD-CODE-004)
      if (method === 'GET' && path === '/api/v1/reports/receipt-exceptions') {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const exceptions = Array.from(ctx.sales.sales.values())
          .filter((s) => s.payment && (s.payment.status === 'flagged' || s.payment.status === 'rejected'))
          .map((s) => ({
            saleId: s.id,
            orderNumber: s.orderNumber,
            transactionRef: s.payment!.transactionRef,
            provider: s.payment!.provider,
            amountEtb: s.payment!.amount.toEtbString(),
            status: s.payment!.status,
            reasons: s.payment!.reasons,
            voucherRawText: s.financialVouchers[0]?.rawText ?? '',
          }));
        const quarantined = ctx.receiptImages.images.filter((img) => img.status === 'quarantined');
        sendJson(res, 200, { exceptions, quarantinedCount: quarantined.length });
        return;
      }

      // Merchant Payment Verification Integration System
      const intListMatch = /^\/api\/v1\/shops\/([^/]+)\/payment-integrations$/.exec(path);
      if (method === 'GET' && intListMatch) {
        sendJson(res, 200, ctx.integrations.listMaskedConfigs(intListMatch[1], actor));
        return;
      }

      const intPutMatch = /^\/api\/v1\/shops\/([^/]+)\/payment-integrations\/([^/]+)$/.exec(path);
      if (method === 'PUT' && intPutMatch) {
        const [, shopId, provider] = intPutMatch;
        const b = await readJsonBody(req);
        const shop = ctx.catalog.shops.get(shopId);
        if (!shop) throw new Error('SHOP_NOT_FOUND');
        const cfg = ctx.integrations.upsertConfig({
          merchantId: shop.merchantId,
          shopId,
          provider: provider as PaymentProvider,
          channelType: String(b.channelType ?? 'OFFICIAL_RECEIPT_LOOKUP') as VerificationChannelType,
          priorityOrder: Number(b.priorityOrder ?? 1),
          receivingAccountNo: String(b.receivingAccountNo),
          receivingAccountName: String(b.receivingAccountName),
          allowListedHosts: Array.isArray(b.allowListedHosts) ? b.allowListedHosts.map(String) : [],
          secrets: b.secrets as Record<string, string> | undefined,
          actor,
        });
        sendJson(res, 200, { id: cfg.id, provider: cfg.provider, channelType: cfg.channelType });
        return;
      }

      const intTestMatch = /^\/api\/v1\/shops\/([^/]+)\/payment-integrations\/([^/]+)\/test$/.exec(path);
      if (method === 'POST' && intTestMatch) {
        const b = await readJsonBody(req);
        sendJson(res, 200, ctx.integrations.testIntegration(intTestMatch[2], String(b.sample ?? 'TEST-REF'), actor));
        return;
      }

      const smsPairMatch = /^\/api\/v1\/shops\/([^/]+)\/sms-devices\/pair$/.exec(path);
      if (method === 'POST' && smsPairMatch) {
        const b = await readJsonBody(req);
        const dev = ctx.integrations.pairSmsRelayDevice(smsPairMatch[1], String(b.deviceName ?? 'Merchant Phone'), actor);
        sendJson(res, 201, dev);
        return;
      }

      // Manual Payments, Daily Closing, MoR Vouchers & Two-Way Ledger
      const manualMatch = /^\/api\/v1\/sales\/([^/]+)\/manual-payment$/.exec(path);
      if (method === 'POST' && manualMatch) {
        const b = await readJsonBody(req);
        const mp = ctx.operations.submitManualPayment({
          saleId: manualMatch[1],
          amount: Money.fromEtb(Number(b.amountEtb)),
          provider: String(b.provider ?? 'cbe') as PaymentProvider,
          transactionRef: b.transactionRef ? String(b.transactionRef) : null,
          reason: String(b.reason ?? ''),
          actor,
        });
        sendJson(res, 201, mp);
        return;
      }

      const manualApproveMatch = /^\/api\/v1\/manual-payments\/([^/]+)\/approve$/.exec(path);
      if (method === 'POST' && manualApproveMatch) {
        sendJson(res, 200, ctx.operations.approveManualPayment(manualApproveMatch[1], actor));
        return;
      }

      const closeMatch = /^\/api\/v1\/closings\/([^/]+)\/(close|reopen)$/.exec(path);
      if (method === 'POST' && closeMatch) {
        const [, businessDate, op] = closeMatch;
        const b = await readJsonBody(req);
        const shopId = String(b.shopId ?? 'shop-bole-01');
        if (op === 'close') {
          const closing = ctx.operations.closeDay({
            shopId,
            businessDate,
            sales: Array.from(ctx.sales.sales.values()),
            vouchers: ctx.vouchers.vouchers,
            actualMobileMoney: Money.fromEtb(Number(b.actualMobileMoneyEtb ?? 0)),
            actor,
            overrideReason: b.overrideReason ? String(b.overrideReason) : undefined,
          });
          sendJson(res, 200, closing);
        } else {
          sendJson(res, 200, ctx.operations.reopenDay(shopId, businessDate, String(b.reason ?? ''), actor));
        }
        return;
      }

      if (method === 'GET' && path === '/api/v1/vouchers') {
        sendJson(res, 200, ctx.vouchers.vouchers);
        return;
      }

      if (method === 'POST' && path === '/api/v1/vouchers/sync') {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const synced = await ctx.vouchers.syncOutageQueue();
        ctx.audit.append({
          actor: actor.userId,
          action: 'VOUCHERS_OUTAGE_SYNCED',
          entityType: 'SalesVoucher',
          entityId: 'batch',
          beforeJson: null,
          afterJson: JSON.stringify({ synced }),
          deviceId: actor.deviceId ?? null,
        });
        sendJson(res, 200, { synced });
        return;
      }

      const voucherCancelMatch = /^\/api\/v1\/vouchers\/([^/]+)\/cancel$/.exec(path);
      if (method === 'POST' && voucherCancelMatch) {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const b = await readJsonBody(req);
        const reason = String(b.reason ?? 'Customer return');
        const creditNote = await ctx.vouchers.cancelVoucher(voucherCancelMatch[1], reason);
        ctx.audit.append({
          actor: actor.userId,
          action: 'VOUCHER_CANCELLED',
          entityType: 'SalesVoucher',
          entityId: voucherCancelMatch[1],
          beforeJson: null,
          afterJson: JSON.stringify({ creditNoteId: creditNote.id, reason }),
          deviceId: actor.deviceId ?? null,
        });
        sendJson(res, 200, creditNote);
        return;
      }

      if (method === 'POST' && path === '/api/v1/ledger/tip-payouts') {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const b = await readJsonBody(req);
        const payoutId = String(b.payoutId ?? Date.now());
        const entries = ctx.ledger.postTipPayout(payoutId, Money.fromEtb(Number(b.amountEtb)));
        ctx.audit.append({
          actor: actor.userId,
          action: 'TIP_PAYOUT_POSTED',
          entityType: 'LedgerEntry',
          entityId: payoutId,
          beforeJson: null,
          afterJson: JSON.stringify({ amountEtb: b.amountEtb }),
          deviceId: actor.deviceId ?? null,
        });
        sendJson(res, 201, entries);
        return;
      }

      if (method === 'GET' && path === '/api/v1/ledger/two-way-reconciliation') {
        sendJson(res, 200, {
          trialBalance: ctx.ledger.twoWayTrialBalance(),
          entriesCount: ctx.ledger.entries.length,
          entries: ctx.ledger.entries,
        });
        return;
      }

      if (method === 'POST' && path === '/api/v1/customers') {
        const b = await readJsonBody(req);
        sendJson(res, 201, ctx.operations.upsertCustomer({
          name: b.name ? String(b.name) : null,
          phone: String(b.phone),
          consentGiven: Boolean(b.consentGiven),
        }));
        return;
      }

      if (method === 'POST' && path === '/api/v1/demand-requests') {
        const b = await readJsonBody(req);
        sendJson(res, 201, ctx.operations.recordDemand({
          requestedText: String(b.requestedText),
          matchedItemId: b.matchedItemId ? String(b.matchedItemId) : null,
          quantityAsked: Number(b.quantityAsked ?? 1),
          actor,
        }));
        return;
      }

      if (method === 'GET' && path === '/api/v1/analytics/expiring') {
        const today = url.searchParams.get('today') ?? new Date().toISOString().slice(0, 10);
        sendJson(res, 200, InsightService.evaluateExpiry(ctx.inventory.batches, today));
        return;
      }

      // Slice 8: Edge Camera Traffic Analytics & Conversion
      if (method === 'POST' && path === '/api/v1/traffic/events') {
        const b = await readJsonBody(req);
        const key = String(req.headers['idempotency-key'] ?? b.idempotencyKey ?? Date.now());
        if ('faceImage' in b || 'customerPhone' in b) {
          sendJson(res, 400, { error: 'PRIVACY_VIOLATION: Faces and PII forbidden in traffic events' });
          return;
        }
        const observedAt = b.observedAt ? new Date(String(b.observedAt)) : new Date();
        const groupCount = b.groupCount === undefined ? 1 : Number(b.groupCount);
        if (Number.isNaN(observedAt.getTime()) || !Number.isInteger(groupCount) || groupCount <= 0) {
          sendJson(res, 400, { error: 'INVALID_TRAFFIC_EVENT_PAYLOAD' });
          return;
        }
        const evt = ctx.peopleCounter.ingest({
          shopId: String(b.shopId ?? 'shop-bole-01'),
          cameraId: String(b.cameraId ?? 'cam-door-01'),
          direction: b.direction === 'out' ? 'out' : 'in',
          groupCount,
          observedAt,
          idempotencyKey: key,
        });
        sendJson(res, 201, evt);
        return;
      }

      if (method === 'GET' && path === '/api/v1/analytics/traffic') {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        const shopId = url.searchParams.get('shopId') ?? 'shop-bole-01';
        const events = ctx.peopleCounter.listByShop(shopId);
        const sales = Array.from(ctx.sales.sales.values()).filter((s) => s.shopId === shopId);
        sendJson(res, 200, ConversionService.build({ events, sales }));
        return;
      }

      if (method === 'GET' && path === '/api/v1/audit') {
        assertRole(actor, ['MERCHANT', 'MANAGER']);
        sendJson(res, 200, ctx.audit.list());
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND', path });
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      const status = e.statusCode ?? (e.message.startsWith('FORBIDDEN') ? 403 : 400);
      sendJson(res, status, { error: e.message });
    }
  };
}

export async function bootstrapContextToPostgres(ctx: EimpsContext): Promise<void> {
  if (!ctx.pgRepo) return;
  await ctx.pgRepo.bootstrapSeedData({
    merchants: ctx.catalog.merchants.values(),
    shops: ctx.catalog.shops.values(),
    categories: ctx.catalog.categories.values(),
    locations: ctx.catalog.locations.values(),
    items: ctx.catalog.items.values(),
    batches: ctx.inventory.batches,
    memberships: ctx.catalog.memberships.values(),
    integrationConfigs: ctx.integrations.configs,
  });
}

// Start HTTP server only when executed as entrypoint
if (process.argv[1]?.endsWith('server.ts')) {
  const port = Number(process.env.PORT ?? 8000);
  const ctx = createEimpsContext({ seedDemo: true });
  void bootstrapContextToPostgres(ctx)
    .then(() => {
      const server = createServer(createHttpHandler(ctx));
      server.listen(port, () => {
        console.log(`[EIMPS] API listening on :${port} (instance=${process.env.INSTANCE_ID ?? 'api-local'})`);
      });

      const shutdown = () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 15_000).unref();
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((err) => {
      console.error('[EIMPS] Startup failed:', err);
      process.exit(1);
    });
}
