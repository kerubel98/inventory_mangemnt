import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { normalizeEthiopianPhone } from '../shared/ethiopian.ts';
import { assertRole, AuditStore, type ActorContext } from '../shared/audit.ts';
import type { PaymentProvider } from '../payment/parsers.ts';
import type { Sale } from '../sale/sale.ts';
import type { StockBatch } from '../inventory/inventory.ts';
import type { SalesVoucher } from '../voucher/voucher.ts';

export interface ManualPayment {
  id: string;
  saleId: string;
  amount: Money;
  provider: PaymentProvider;
  transactionRef: string | null;
  reason: string;
  enteredBy: string;
  approvedBy: string | null;
  status: 'PendingApproval' | 'AutoApproved' | 'Approved' | 'Rejected';
}

export interface Customer {
  id: string;
  name: string | null;
  phone: string;
  consentGiven: boolean;
  consentAt: string;
}

export interface DemandRequest {
  id: string;
  requestedText: string;
  matchedItemId: string | null;
  quantityAsked: number;
  recordedBy: string;
  at: string;
  status: 'open' | 'sourced' | 'stocked' | 'dismissed';
}

export interface DailyClosing {
  id: string;
  shopId: string;
  businessDate: string;
  closedBy: string;
  closedAt: string;
  expectedMobileMoney: Money;
  actualMobileMoney: Money;
  variance: Money;
  status: 'open' | 'closed' | 'locked' | 'reopened';
  notes: string;
}

export class OperationsService {
  readonly manualPayments: ManualPayment[] = [];
  readonly customers = new Map<string, Customer>();
  readonly demandRequests: DemandRequest[] = [];
  readonly closings = new Map<string, DailyClosing>();
  private readonly audit: AuditStore;

  constructor(audit: AuditStore) {
    this.audit = audit;
  }

  submitManualPayment(input: {
    saleId: string;
    amount: Money;
    provider: PaymentProvider;
    transactionRef?: string | null;
    reason: string;
    actor: ActorContext;
    autoApproveLimitSantim?: number;
  }): ManualPayment {
    if (!input.reason.trim()) throw new Error('MANUAL_PAYMENT_REASON_REQUIRED');
    const limit = input.autoApproveLimitSantim ?? 50_000; // ETB 500
    const status = input.amount.santim <= limit ? 'AutoApproved' : 'PendingApproval';
    const mp: ManualPayment = {
      id: randomUUID(),
      saleId: input.saleId,
      amount: input.amount,
      provider: input.provider,
      transactionRef: input.transactionRef ?? null,
      reason: input.reason,
      enteredBy: input.actor.userId,
      approvedBy: status === 'AutoApproved' ? 'SYSTEM' : null,
      status,
    };
    this.manualPayments.push(mp);
    return mp;
  }

  approveManualPayment(id: string, actor: ActorContext): ManualPayment {
    assertRole(actor, ['MANAGER', 'MERCHANT']);
    const mp = this.manualPayments.find((m) => m.id === id);
    if (!mp) throw new Error('MANUAL_PAYMENT_NOT_FOUND');
    mp.status = 'Approved';
    mp.approvedBy = actor.userId;
    this.audit.append({
      actor: actor.userId,
      action: 'MANUAL_PAYMENT_APPROVED',
      entityType: 'ManualPayment',
      entityId: mp.id,
      beforeJson: null,
      afterJson: JSON.stringify({ status: mp.status }),
      deviceId: actor.deviceId ?? null,
    });
    return mp;
  }

  upsertCustomer(input: { name?: string | null; phone: string; consentGiven: boolean }): Customer {
    if (!input.consentGiven) {
      throw new Error('CONSENT_REQUIRED');
    }
    const normalized = normalizeEthiopianPhone(input.phone);
    const existing = this.customers.get(normalized);
    if (existing) {
      if (input.name) existing.name = input.name;
      return existing;
    }
    const c: Customer = {
      id: randomUUID(),
      name: input.name ?? null,
      phone: normalized,
      consentGiven: true,
      consentAt: new Date().toISOString(),
    };
    this.customers.set(normalized, c);
    return c;
  }

  recordDemand(input: { requestedText: string; matchedItemId?: string | null; quantityAsked: number; actor: ActorContext }): DemandRequest {
    const req: DemandRequest = {
      id: randomUUID(),
      requestedText: input.requestedText,
      matchedItemId: input.matchedItemId ?? null,
      quantityAsked: input.quantityAsked,
      recordedBy: input.actor.userId,
      at: new Date().toISOString(),
      status: 'open',
    };
    this.demandRequests.push(req);
    return req;
  }

  closeDay(params: {
    shopId: string;
    businessDate: string;
    sales: Sale[];
    vouchers: SalesVoucher[];
    actualMobileMoney: Money;
    actor: ActorContext;
    overrideReason?: string;
  }): DailyClosing {
    assertRole(params.actor, ['MANAGER', 'MERCHANT']);

    const openSales = params.sales.filter((s) => s.shopId === params.shopId && s.status !== 'posted' && s.status !== 'cancelled');
    const pendingManual = this.manualPayments.filter((m) => m.status === 'PendingApproval');
    const pendingOutageVouchers = params.vouchers.filter((v) => v.shopId === params.shopId && v.status === 'manualPending');

    if ((openSales.length > 0 || pendingManual.length > 0 || pendingOutageVouchers.length > 0) && !params.overrideReason) {
      throw new Error('CLOSING_PRECONDITION_FAILED: Pending sales, manual payments, or outage vouchers exist');
    }

    const expected = params.sales
      .filter((s) => s.shopId === params.shopId && s.status === 'posted')
      .reduce((acc, s) => acc + s.grandTotal.santim, 0);
    const expectedMoney = Money.fromSantim(expected);
    const closing: DailyClosing = {
      id: randomUUID(),
      shopId: params.shopId,
      businessDate: params.businessDate,
      closedBy: params.actor.userId,
      closedAt: new Date().toISOString(),
      expectedMobileMoney: expectedMoney,
      actualMobileMoney: params.actualMobileMoney,
      variance: params.actualMobileMoney.subtract(expectedMoney),
      status: 'locked',
      notes: params.overrideReason ?? 'Clean closing',
    };
    this.closings.set(`${params.shopId}:${params.businessDate}`, closing);
    this.audit.append({
      actor: params.actor.userId,
      action: 'DAILY_CLOSING_LOCKED',
      entityType: 'DailyClosing',
      entityId: closing.id,
      beforeJson: null,
      afterJson: JSON.stringify({ businessDate: params.businessDate, varianceSantim: closing.variance.santim }),
      deviceId: params.actor.deviceId ?? null,
    });
    return closing;
  }

  reopenDay(shopId: string, businessDate: string, reason: string, actor: ActorContext): DailyClosing {
    assertRole(actor, ['MERCHANT']);
    if (!reason.trim()) throw new Error('REOPEN_REASON_REQUIRED');
    const closing = this.closings.get(`${shopId}:${businessDate}`);
    if (!closing) throw new Error('CLOSING_NOT_FOUND');
    closing.status = 'reopened';
    closing.notes = reason;
    this.audit.append({
      actor: actor.userId,
      action: 'DAILY_CLOSING_REOPENED',
      entityType: 'DailyClosing',
      entityId: closing.id,
      beforeJson: JSON.stringify({ status: 'locked' }),
      afterJson: JSON.stringify({ status: 'reopened', reason }),
      deviceId: actor.deviceId ?? null,
    });
    return closing;
  }
}

export class InsightService {
  static evaluateExpiry(batches: StockBatch[], todayYmd: string): {
    nearExpiry7d: StockBatch[];
    expiringSoon30d: StockBatch[];
  } {
    const todayMs = new Date(`${todayYmd}T00:00:00Z`).getTime();
    const nearExpiry7d: StockBatch[] = [];
    const expiringSoon30d: StockBatch[] = [];
    for (const b of batches) {
      if (!b.expiryDate || b.quantityOnHand <= 0) continue;
      const expMs = new Date(`${b.expiryDate}T00:00:00Z`).getTime();
      const days = Math.ceil((expMs - todayMs) / 86_400_000);
      if (days <= 7) nearExpiry7d.push(b);
      else if (days <= 30) expiringSoon30d.push(b);
    }
    return { nearExpiry7d, expiringSoon30d };
  }

  static computeRestock(params: { unitsSold: number; daysWindow: number; onHand: number; leadDays: number; safetyStock: number }): {
    velocityPerDay: number;
    daysOfCover: number;
    reorderPoint: number;
    urgent: boolean;
  } {
    const velocityPerDay = params.unitsSold / params.daysWindow;
    const daysOfCover = velocityPerDay > 0 ? params.onHand / velocityPerDay : Infinity;
    const reorderPoint = velocityPerDay * params.leadDays + params.safetyStock;
    return {
      velocityPerDay,
      daysOfCover,
      reorderPoint,
      urgent: params.onHand <= reorderPoint,
    };
  }
}
