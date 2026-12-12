import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';

export type VoucherStatus = 'draft' | 'submitted' | 'cleared' | 'rejected' | 'manualPending' | 'cancelled';

export interface SalesVoucher {
  id: string;
  saleId: string;
  shopId: string;
  voucherNo: number;
  status: VoucherStatus;
  irn: string | null;
  rrn: string | null;
  qrPayload: string | null;
  isManual: boolean;
  manualBookNo: string | null;
  netTotal: Money;
  vatTotal: Money;
  grossTotal: Money;
  creditNoteOfId?: string | null;
  issuedAt: string;
}

export interface TaxRateRule {
  categoryCode: string;
  rate: number;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null;
}

export class TaxService {
  private readonly rules: TaxRateRule[] = [
    { categoryCode: 'STANDARD', rate: 0.15, effectiveFrom: '2000-01-01', effectiveTo: null },
    { categoryCode: 'ZERO', rate: 0.0, effectiveFrom: '2000-01-01', effectiveTo: null },
    { categoryCode: 'EXEMPT', rate: 0.0, effectiveFrom: '2000-01-01', effectiveTo: null },
  ];
  readonly lockedPeriods = new Set<string>();

  addRateRule(rule: TaxRateRule): void {
    this.rules.push(rule);
  }

  getEffectiveRate(categoryCode: string, dateYmd: string): number {
    const matches = this.rules
      .filter(
        (r) =>
          r.categoryCode === categoryCode &&
          r.effectiveFrom <= dateYmd &&
          (!r.effectiveTo || r.effectiveTo >= dateYmd)
      )
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return matches[0]?.rate ?? 0.15;
  }

  lockPeriod(periodKey: string): void {
    this.lockedPeriods.add(periodKey);
  }

  assertPeriodOpen(periodKey: string): void {
    if (this.lockedPeriods.has(periodKey)) {
      throw new Error(`TAX_PERIOD_LOCKED: ${periodKey}`);
    }
  }
}

export interface EInvoiceGateway {
  submit(v: SalesVoucher): Promise<{ irn: string; rrn: string; qrPayload: string }>;
  cancel(v: SalesVoucher, reason: string): Promise<{ creditNoteIrn: string }>;
}

export class SandboxEInvoiceAdapter implements EInvoiceGateway {
  simulateOutage = false;

  async submit(v: SalesVoucher): Promise<{ irn: string; rrn: string; qrPayload: string }> {
    if (this.simulateOutage) {
      throw new Error('MOR_GATEWAY_UNREACHABLE');
    }
    const irn = `IRN-${v.shopId.slice(0, 4).toUpperCase()}-${String(v.voucherNo).padStart(6, '0')}`;
    const rrn = `RRN-${randomUUID().slice(0, 8).toUpperCase()}`;
    return { irn, rrn, qrPayload: `MOR1|${irn}|${rrn}|${v.grossTotal.santim}` };
  }

  async cancel(v: SalesVoucher, _reason: string): Promise<{ creditNoteIrn: string }> {
    return { creditNoteIrn: `CN-${v.irn ?? v.voucherNo}` };
  }
}

export class VoucherService {
  readonly vouchers: SalesVoucher[] = [];
  private readonly shopSequences = new Map<string, number>();
  private readonly gateway: EInvoiceGateway;

  constructor(gateway: EInvoiceGateway) {
    this.gateway = gateway;
  }

  private nextVoucherNo(shopId: string): number {
    const next = (this.shopSequences.get(shopId) ?? 0) + 1;
    this.shopSequences.set(shopId, next);
    return next;
  }

  async clearOrQueueOutage(params: {
    saleId: string;
    shopId: string;
    netTotal: Money;
    vatTotal: Money;
    grossTotal: Money;
    manualBookNo?: string | null;
  }): Promise<SalesVoucher> {
    const voucher: SalesVoucher = {
      id: randomUUID(),
      saleId: params.saleId,
      shopId: params.shopId,
      voucherNo: this.nextVoucherNo(params.shopId),
      status: 'submitted',
      irn: null,
      rrn: null,
      qrPayload: null,
      isManual: false,
      manualBookNo: params.manualBookNo ?? null,
      netTotal: params.netTotal,
      vatTotal: params.vatTotal,
      grossTotal: params.grossTotal,
      issuedAt: new Date().toISOString(),
    };

    try {
      const cleared = await this.gateway.submit(voucher);
      voucher.irn = cleared.irn;
      voucher.rrn = cleared.rrn;
      voucher.qrPayload = cleared.qrPayload;
      voucher.status = 'cleared';
    } catch {
      voucher.isManual = true;
      voucher.status = 'manualPending';
      voucher.manualBookNo = params.manualBookNo ?? `OUTAGE-${voucher.voucherNo}`;
    }
    this.vouchers.push(voucher);
    return voucher;
  }

  async syncOutageQueue(): Promise<number> {
    let synced = 0;
    const pending = this.vouchers
      .filter((v) => v.status === 'manualPending')
      .sort((a, b) => a.voucherNo - b.voucherNo);
    for (const v of pending) {
      const res = await this.gateway.submit(v);
      v.irn = res.irn;
      v.rrn = res.rrn;
      v.qrPayload = res.qrPayload;
      v.status = 'cleared';
      synced += 1;
    }
    return synced;
  }

  async cancelVoucher(voucherId: string, reason: string): Promise<SalesVoucher> {
    const orig = this.vouchers.find((v) => v.id === voucherId);
    if (!orig || orig.status !== 'cleared') throw new Error('VOUCHER_NOT_CLEARED');
    const res = await this.gateway.cancel(orig, reason);
    const creditNote: SalesVoucher = {
      id: randomUUID(),
      saleId: orig.saleId,
      shopId: orig.shopId,
      voucherNo: this.nextVoucherNo(orig.shopId),
      status: 'cancelled',
      irn: res.creditNoteIrn,
      rrn: orig.rrn,
      qrPayload: `MOR1|${res.creditNoteIrn}|CREDIT`,
      isManual: false,
      manualBookNo: null,
      netTotal: Money.fromSantim(-orig.netTotal.santim),
      vatTotal: Money.fromSantim(-orig.vatTotal.santim),
      grossTotal: Money.fromSantim(-orig.grossTotal.santim),
      creditNoteOfId: orig.id,
      issuedAt: new Date().toISOString(),
    };
    this.vouchers.push(creditNote);
    return creditNote;
  }
}
