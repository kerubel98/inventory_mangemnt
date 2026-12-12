import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { normalizeEthiopianPhone } from '../shared/ethiopian.ts';
import { IdempotencyStore, type ActorContext } from '../shared/audit.ts';
import { sha256Hex } from '../shared/crypto.ts';
import { CatalogService, type Item } from '../catalog/catalog.ts';
import { InventoryService } from '../inventory/inventory.ts';
import { LedgerService } from '../ledger/ledger.ts';
import {
  parseQrPayloadToReceiptFields,
  ReceiptImageStore,
  ReceiptMerger,
  ReceiptParserFactory,
  type FinancialVoucher,
  type QrReceiptFields,
} from '../payment/parsers.ts';
import type { PostgresUnitOfWork } from '../infra/postgres_repo.ts';
import type { PluginEventBus } from '../analytics/traffic_v2.ts';
import {
  AmountRule,
  CompletenessRule,
  DestinationRule,
  DuplicateRule,
  ProviderVerificationRule,
  TimeWindowRule,
  ValidationPipeline,
  type PaymentRecord,
} from '../payment/validation.ts';
import { PaymentIntegrationService, PaymentVerifierRegistry } from '../payment/integrations.ts';
import type { OcrWorkerClient } from '../payment/ocr_worker_client.ts';
import { VoucherService, type SalesVoucher } from '../voucher/voucher.ts';

export type SaleStatus =
  | 'draft'
  | 'itemsRegistered'
  | 'awaitingPayment'
  | 'awaitingItems'
  | 'reconciled'
  | 'posted'
  | 'cancelled';

export interface SaleLine {
  itemId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: Money; // Net or price per unit
  vatRate: number;
  lineTotal: Money;
}

export interface Sale {
  id: string;
  orderNumber: string;
  shopId: string;
  cashierId: string;
  createdAt: string;
  lines: SaleLine[];
  itemsSubtotal: Money;
  vatTotal: Money;
  serviceFee: Money;
  serviceFeeVat: Money;
  tipAmount: Money;
  grandTotal: Money;
  customerName: string | null;
  customerPhone: string | null;
  status: SaleStatus;
  payment: PaymentRecord | null;
  financialVouchers: FinancialVoucher[];
  salesVoucher: SalesVoucher | null;
  requiresItemRegistrationPrompt: boolean;
  idempotencyKey: string;
}

export type ReconciliationKind = 'matched' | 'withinTolerance' | 'overpaid' | 'underpaid';

export interface ReconciliationResult {
  kind: ReconciliationKind;
  diff: Money;
}

export class ReconciliationService {
  private readonly tolerance: Money;
  constructor(toleranceEtb = 1.0) {
    this.tolerance = Money.fromEtb(toleranceEtb);
  }

  reconcile(sale: Sale, payment: PaymentRecord): ReconciliationResult {
    const diff = payment.amount.subtract(sale.grandTotal);
    if (diff.isZero) return { kind: 'matched', diff };
    if (diff.abs().santim <= this.tolerance.santim) return { kind: 'withinTolerance', diff };
    return diff.isPositive ? { kind: 'overpaid', diff } : { kind: 'underpaid', diff };
  }
}

export class SaleService {
  readonly sales = new Map<string, Sale>();
  readonly seenTransactionRefs = new Set<string>();
  private orderCounter = 1000;
  private readonly catalog: CatalogService;
  private readonly inventory: InventoryService;
  private readonly ledger: LedgerService;
  private readonly integrations: PaymentIntegrationService;
  private readonly verifierRegistry: PaymentVerifierRegistry;
  private readonly receiptImages: ReceiptImageStore;
  private readonly vouchers: VoucherService;
  private readonly idempotency: IdempotencyStore;
  private readonly ocrWorker?: OcrWorkerClient;
  private readonly pgUnitOfWork?: PostgresUnitOfWork;
  private readonly eventBus?: PluginEventBus;
  private readonly parserFactory = new ReceiptParserFactory();
  private readonly reconciler = new ReconciliationService(1.0);
  private readonly locks = new Set<string>();

  constructor(deps: {
    catalog: CatalogService;
    inventory: InventoryService;
    ledger: LedgerService;
    integrations: PaymentIntegrationService;
    verifierRegistry: PaymentVerifierRegistry;
    receiptImages: ReceiptImageStore;
    vouchers: VoucherService;
    idempotency: IdempotencyStore;
    ocrWorker?: OcrWorkerClient;
    pgUnitOfWork?: PostgresUnitOfWork;
    eventBus?: PluginEventBus;
  }) {
    this.catalog = deps.catalog;
    this.inventory = deps.inventory;
    this.ledger = deps.ledger;
    this.integrations = deps.integrations;
    this.verifierRegistry = deps.verifierRegistry;
    this.receiptImages = deps.receiptImages;
    this.vouchers = deps.vouchers;
    this.idempotency = deps.idempotency;
    this.ocrWorker = deps.ocrWorker;
    this.pgUnitOfWork = deps.pgUnitOfWork;
    this.eventBus = deps.eventBus;
  }

  createOrder(input: {
    shopId: string;
    cashierId: string;
    customerName?: string | null;
    customerPhone?: string | null;
    idempotencyKey: string;
  }): Sale {
    this.catalog.assertCashierActive(input.shopId, input.cashierId);
    const reqHash = sha256Hex(JSON.stringify(input));
    const cached = this.idempotency.get<Sale>(`createOrder:${input.idempotencyKey}`, reqHash);
    if (cached) return cached.body;

    this.orderCounter += 1;
    const sale: Sale = {
      id: randomUUID(),
      orderNumber: `ORD-${this.orderCounter}`,
      shopId: input.shopId,
      cashierId: input.cashierId,
      createdAt: new Date().toISOString(),
      lines: [],
      itemsSubtotal: Money.zero(),
      vatTotal: Money.zero(),
      serviceFee: Money.zero(),
      serviceFeeVat: Money.zero(),
      tipAmount: Money.zero(),
      grandTotal: Money.zero(),
      customerName: input.customerName ?? null,
      customerPhone: input.customerPhone ? normalizeEthiopianPhone(input.customerPhone) : null,
      status: 'draft',
      payment: null,
      financialVouchers: [],
      salesVoucher: null,
      requiresItemRegistrationPrompt: false,
      idempotencyKey: input.idempotencyKey,
    };
    this.sales.set(sale.id, sale);
    this.idempotency.save(`createOrder:${input.idempotencyKey}`, { status: 201, body: sale, requestHash: reqHash });
    return sale;
  }

  private recomputeTotals(sale: Sale): void {
    let sub = 0;
    let vat = 0;
    for (const line of sale.lines) {
      sub += line.lineTotal.santim;
      vat += Math.round(line.lineTotal.santim * line.vatRate);
    }
    sale.itemsSubtotal = Money.fromSantim(sub);
    sale.vatTotal = Money.fromSantim(vat);
    sale.grandTotal = sale.itemsSubtotal
      .add(sale.vatTotal)
      .add(sale.serviceFee)
      .add(sale.serviceFeeVat)
      .add(sale.tipAmount);
  }

  addLine(saleId: string, itemId: string, quantity: number, actor: ActorContext): Sale {
    const sale = this.sales.get(saleId);
    if (!sale) throw new Error('SALE_NOT_FOUND');
    if (sale.status === 'posted' || sale.status === 'cancelled') {
      throw new Error(`INVALID_SALE_STATE: Cannot modify ${sale.status} sale`);
    }
    this.catalog.assertCashierActive(sale.shopId, actor.userId);
    if (quantity <= 0) throw new Error('INVALID_QUANTITY');

    const item: Item | undefined = this.catalog.items.get(itemId);
    if (!item || !item.isActive) throw new Error('ITEM_NOT_FOUND');

    // Authority of Price (INV-3): always resolve price server-side
    const existing = sale.lines.find((l) => l.itemId === item.id);
    if (existing) {
      existing.quantity += quantity;
      existing.lineTotal = item.price.multiplyQty(existing.quantity);
    } else {
      sale.lines.push({
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        quantity,
        unitPrice: item.price,
        vatRate: item.vatRate,
        lineTotal: item.price.multiplyQty(quantity),
      });
    }

    const shop = this.catalog.shops.get(sale.shopId)!;
    const merchant = this.catalog.merchants.get(shop.merchantId)!;
    this.recomputeTotals(sale);
    if (merchant.serviceFeeBps > 0 && sale.serviceFee.isZero) {
      sale.serviceFee = sale.itemsSubtotal.applyBps(merchant.serviceFeeBps);
      sale.serviceFeeVat = sale.serviceFee.applyBps(1500);
      this.recomputeTotals(sale);
    }

    sale.requiresItemRegistrationPrompt = false;
    if (sale.status === 'draft' || sale.status === 'awaitingItems') {
      sale.status = sale.payment ? 'reconciled' : 'itemsRegistered';
    }
    return sale;
  }

  setFeesAndTip(saleId: string, params: { serviceFee?: Money; tipAmount?: Money }, actor: ActorContext): Sale {
    const sale = this.sales.get(saleId);
    if (!sale) throw new Error('SALE_NOT_FOUND');
    if (sale.status === 'posted' || sale.status === 'cancelled') {
      throw new Error('INVALID_SALE_STATE');
    }
    this.catalog.assertCashierActive(sale.shopId, actor.userId);
    if (params.serviceFee) {
      sale.serviceFee = params.serviceFee;
      sale.serviceFeeVat = params.serviceFee.applyBps(1500);
    }
    if (params.tipAmount) {
      sale.tipAmount = params.tipAmount;
    }
    this.recomputeTotals(sale);
    return sale;
  }

  /**
   * Captures a payment receipt OR SMS text message photo, creates FinancialVoucher,
   * prompts item registration if order has no lines yet, and runs ValidationPipeline.
   */
  async captureReceiptOrSms(input: {
    saleId: string;
    actor: ActorContext;
    imageBytes: Buffer;
    perceptualHash: string;
    captureMode: 'RECEIPT' | 'SMS_MESSAGE';
    rawOcrText: string;
    ocrConfidence: number;
    qrFields?: QrReceiptFields | null;
    qrRaw?: string | null;
    receiptUrl?: string;
    now?: Date;
  }): Promise<{
    sale: Sale;
    payment: PaymentRecord;
    voucher: FinancialVoucher;
    promptRegisterItems: boolean;
  }> {
    const sale = this.sales.get(input.saleId);
    if (!sale) throw new Error('SALE_NOT_FOUND');
    this.catalog.assertCashierActive(sale.shopId, input.actor.userId);

    let effectivePhash = input.perceptualHash;
    let effectiveOcrText = input.rawOcrText;
    let effectiveConfidence = input.ocrConfidence;
    let effectiveQrRaw = input.qrRaw ?? null;
    let ocrWorkerUnavailable = false;

    if (this.ocrWorker) {
      try {
        const serverOcr = await this.ocrWorker.processReceipt(input.imageBytes, input.rawOcrText);
        effectivePhash = serverOcr.perceptualHash;
        if (serverOcr.rawOcrText.trim()) effectiveOcrText = serverOcr.rawOcrText;
        if (serverOcr.confidence > 0) effectiveConfidence = serverOcr.confidence;
        if (serverOcr.qrRaw) effectiveQrRaw = serverOcr.qrRaw;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('422') || msg.includes('SECURITY_QUARANTINE')) {
          const quarantineErr = new Error(msg);
          (quarantineErr as Error & { statusCode?: number }).statusCode = 422;
          throw quarantineErr;
        }
        // AUD-CODE-005: Graceful degradation to PaymentStatus.flagged on worker outage
        ocrWorkerUnavailable = true;
        effectiveConfidence = Math.min(effectiveConfidence, 0.3);
      }
    }

    let img;
    let duplicateDetected = false;
    try {
      const ingested = this.receiptImages.ingest({
        saleId: sale.id,
        shopId: sale.shopId,
        capturedBy: input.actor.userId,
        imageBytes: input.imageBytes,
        perceptualHash: effectivePhash,
        captureMode: input.captureMode,
        rawOcrText: effectiveOcrText,
        qrRaw: effectiveQrRaw,
      });
      img = ingested.record;
      duplicateDetected = ingested.duplicateDetected;
    } catch (err) {
      const quarantineErr = new Error(err instanceof Error ? err.message : String(err));
      (quarantineErr as Error & { statusCode?: number }).statusCode = 422;
      throw quarantineErr;
    }

    const parser = this.parserFactory.resolve({ rawText: effectiveOcrText, confidence: effectiveConfidence });
    const ocrParsed = parser.parse({ rawText: effectiveOcrText, confidence: effectiveConfidence });
    const decodedQrFields = input.qrFields ?? (effectiveQrRaw ? parseQrPayloadToReceiptFields(effectiveQrRaw) : null);
    const merged = ReceiptMerger.merge(ocrParsed, decodedQrFields);

    if (ocrWorkerUnavailable) {
      merged.mismatchReasons.push('OCR_WORKER_UNAVAILABLE');
    }
    if (duplicateDetected) {
      merged.mismatchReasons.push('DuplicateReceiptDetected');
    }

    // Retain customer name and phone on the order if not already set
    if (!sale.customerName && merged.payerName) sale.customerName = merged.payerName;
    if (!sale.customerPhone && merged.payerPhone) sale.customerPhone = merged.payerPhone;

    const pipeline = new ValidationPipeline([
      new CompletenessRule(0.65),
      new DestinationRule(this.integrations),
      new TimeWindowRule(15),
      new AmountRule(),
      new DuplicateRule(this.seenTransactionRefs),
      new ProviderVerificationRule(this.verifierRegistry),
    ]);

    const outcome = await pipeline.run(merged, {
      shopId: sale.shopId,
      expectedTotal: sale.lines.length > 0 ? sale.grandTotal : undefined,
      now: input.now,
      receiptUrl: input.receiptUrl,
    });

    const payment: PaymentRecord = {
      id: randomUUID(),
      saleId: sale.id,
      provider: merged.provider,
      transactionRef: merged.transactionRef,
      amount: merged.amount,
      payerName: merged.payerName,
      payerPhone: merged.payerPhone,
      destinationAccount: merged.destinationAccount,
      destinationName: merged.destinationName,
      paidAt: merged.paidAt,
      sourceChannel: merged.sourceType === 'SMS_TEXT' ? 'SMS_TEXT_OCR' : 'QR_AND_OCR',
      status: outcome.status,
      reasons: outcome.reasons,
    };

    if (outcome.status === 'verified') {
      this.seenTransactionRefs.add(`${payment.provider}:${payment.transactionRef}`);
    }
    img.paymentId = payment.id;
    sale.payment = payment;

    const finVoucher: FinancialVoucher = {
      id: randomUUID(),
      orderId: sale.id,
      paymentId: payment.id,
      receiptImageId: img.id,
      sourceType: merged.sourceType,
      provider: merged.provider,
      transactionRef: merged.transactionRef,
      destinationAccount: merged.destinationAccount,
      paidAt: merged.paidAt.toISOString(),
      amount: merged.amount,
      customerName: merged.payerName,
      customerPhone: merged.payerPhone,
      rawText: effectiveOcrText,
      confidence: merged.confidence,
      status: outcome.status === 'verified' ? 'VERIFIED' : 'FLAGGED',
    };
    sale.financialVouchers.push(finVoucher);

    // Mandatory post-capture prompt to register item(s) if order has no items yet
    const promptRegisterItems = sale.lines.length === 0;
    sale.requiresItemRegistrationPrompt = promptRegisterItems;
    if (promptRegisterItems) {
      sale.status = 'awaitingItems';
    } else if (payment.status === 'verified') {
      sale.status = 'reconciled';
    }

    return { sale, payment, voucher: finVoucher, promptRegisterItems };
  }

  /**
   * Atomic Unit-of-Work Posting (INV-6):
   * Verifies active Cashier, registered items, verified payment, reconciliation,
   * MoR SalesVoucher clearance (or Outage Mode), FEFO stock deduction, and Two-Way Ledger.
   */
  async post(saleId: string, idempotencyKey: string, actor: ActorContext): Promise<Sale> {
    const reqHash = sha256Hex(`${saleId}:${actor.userId}`);
    const cached = this.idempotency.get<Sale>(`postSale:${idempotencyKey}`, reqHash);
    if (cached) return cached.body;

    if (this.locks.has(saleId)) throw new Error('CONCURRENT_POST_IN_PROGRESS');
    this.locks.add(saleId);
    try {
      const sale = this.sales.get(saleId);
      if (!sale) throw new Error('SALE_NOT_FOUND');
      this.catalog.assertCashierActive(sale.shopId, actor.userId);

      if (sale.status === 'posted' || sale.status === 'cancelled') {
        throw new Error(`INVALID_SALE_STATE: ${sale.status}`);
      }
      if (sale.lines.length === 0) {
        sale.requiresItemRegistrationPrompt = true;
        throw new Error('ITEMS_REQUIRED: Register at least one item before posting');
      }
      if (!sale.payment || sale.payment.status !== 'verified') {
        throw new Error(`INVALID_SALE_STATE: Payment is ${sale.payment?.status ?? 'missing'}, must be verified`);
      }

      const rec = this.reconciler.reconcile(sale, sale.payment);
      if (rec.kind === 'underpaid') {
        throw new Error(`UNDERPAID: Short by ETB ${rec.diff.abs().toEtbString()}`);
      }

      // Snapshot in-memory state so Postgres / gateway failure rolls back atomically (AUD-CODE-008)
      const batchQtySnapshot = this.inventory.batches.map((b) => ({ batch: b, qty: b.quantityOnHand }));
      const levelSnapshot = Array.from(this.inventory.levels.entries()).map(([k, v]) => [k, { ...v }] as const);
      const movementsBefore = this.inventory.movements.length;
      const vouchersBefore = this.vouchers.vouchers.length;
      const ledgerBefore = this.ledger.entries.length;

      let salesVoucher: SalesVoucher;
      try {
        // 1. Pre-deduct FEFO stock (throws before ledger/voucher if insufficient)
        let totalCogs = Money.zero();
        for (const line of sale.lines) {
          const res = this.inventory.deductFefo({
            shopId: sale.shopId,
            itemId: line.itemId,
            quantity: line.quantity,
            referenceId: sale.id,
            actor: actor.userId,
          });
          totalCogs = totalCogs.add(res.totalCogs);
        }

        // 2. Clear MoR E-Voucher (or Outage Mode manualPending)
        salesVoucher = await this.vouchers.clearOrQueueOutage({
          saleId: sale.id,
          shopId: sale.shopId,
          netTotal: sale.itemsSubtotal.add(sale.serviceFee),
          vatTotal: sale.vatTotal.add(sale.serviceFeeVat),
          grossTotal: sale.grandTotal,
        });

        // 3. Post Two-Way Double-Entry Ledger
        const committedEntries = this.ledger.postSale({
          saleId: sale.id,
          netSales: sale.itemsSubtotal,
          vatTotal: sale.vatTotal,
          serviceFee: sale.serviceFee,
          serviceFeeVat: sale.serviceFeeVat,
          tipAmount: sale.tipAmount,
          cogs: totalCogs,
        });

        // 4. AUD-CODE-002 / AUD-CODE-008: Persist atomically via PostgresUnitOfWork when PostgreSQL is configured
        if (this.pgUnitOfWork) {
          const shop = this.catalog.shops.get(sale.shopId)!;
          await this.pgUnitOfWork.postSaleAtomically({
            saleId: sale.id,
            shopId: sale.shopId,
            merchantId: shop.merchantId,
            cashierUserId: actor.userId,
            idempotencyKey,
            requestHash: reqHash,
            lines: sale.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
            voucher: salesVoucher,
            ledgerEntries: committedEntries,
            saleDetails: {
              orderNumber: sale.orderNumber,
              customerName: sale.customerName,
              customerPhone: sale.customerPhone,
              itemsSubtotalSantim: sale.itemsSubtotal.santim,
              vatTotalSantim: sale.vatTotal.santim,
              serviceFeeSantim: sale.serviceFee.santim,
              serviceFeeVatSantim: sale.serviceFeeVat.santim,
              tipAmountSantim: sale.tipAmount.santim,
              grandTotalSantim: sale.grandTotal.santim,
              lineDetails: sale.lines.map((l) => ({
                itemId: l.itemId,
                quantity: l.quantity,
                unitPriceSantim: l.unitPrice.santim,
                lineTotalSantim: l.lineTotal.santim,
              })),
            },
          });
        }
      } catch (err) {
        for (const snap of batchQtySnapshot) snap.batch.quantityOnHand = snap.qty;
        this.inventory.levels.clear();
        for (const [k, v] of levelSnapshot) this.inventory.levels.set(k, v);
        this.inventory.movements.length = movementsBefore;
        this.vouchers.vouchers.length = vouchersBefore;
        this.ledger.entries.length = ledgerBefore;
        throw err;
      }

      sale.salesVoucher = salesVoucher;
      sale.payment.status = 'reconciled';
      sale.status = 'posted';

      this.eventBus?.publish({
        type: 'SalePosted',
        shopId: sale.shopId,
        saleId: sale.id,
        tagIds: sale.lines.map((l) => l.sku),
      });

      this.idempotency.save(`postSale:${idempotencyKey}`, { status: 200, body: sale, requestHash: reqHash });
      return sale;
    } finally {
      this.locks.delete(saleId);
    }
  }
}
