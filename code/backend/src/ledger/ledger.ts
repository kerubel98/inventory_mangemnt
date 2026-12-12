import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';

export type AccountCode =
  | 'CashMobileMoney'
  | 'SalesRevenue'
  | 'VATPayable'
  | 'ServiceFeeRevenue'
  | 'TipsPayable'
  | 'COGS'
  | 'Inventory'
  | 'Discounts';

export type LedgerDirection = 'INFLOW' | 'REVERSAL' | 'OUTFLOW' | 'TIP_PAYOUT';

export interface LedgerEntry {
  readonly id: string;
  readonly debitAccount: AccountCode;
  readonly creditAccount: AccountCode;
  readonly amount: Money;
  readonly direction: LedgerDirection;
  readonly referenceType: string;
  readonly referenceId: string;
  readonly postedAt: string;
}

export class LedgerService {
  readonly entries: LedgerEntry[] = [];

  private postBatch(batch: Array<Omit<LedgerEntry, 'id' | 'postedAt'>>): LedgerEntry[] {
    if (batch.length === 0) throw new Error('EMPTY_LEDGER_BATCH');
    for (const row of batch) {
      if (!row.amount.isPositive) {
        throw new Error(`INVALID_LEDGER_AMOUNT: ${row.amount.santim}`);
      }
    }
    const now = new Date().toISOString();
    const committed = batch.map((b) =>
      Object.freeze({
        id: randomUUID(),
        postedAt: now,
        ...b,
      })
    );
    this.entries.push(...committed);
    return committed;
  }

  /**
   * Two-Way Sale Inflow Posting:
   *  DR CashMobileMoney <-> CR SalesRevenue (net)
   *  DR CashMobileMoney <-> CR VATPayable (item VAT + service fee VAT)
   *  DR CashMobileMoney <-> CR ServiceFeeRevenue
   *  DR CashMobileMoney <-> CR TipsPayable
   *  DR COGS <-> CR Inventory
   */
  postSale(params: {
    saleId: string;
    netSales: Money;
    vatTotal: Money;
    serviceFee: Money;
    serviceFeeVat: Money;
    tipAmount: Money;
    cogs: Money;
  }): LedgerEntry[] {
    const batch: Array<Omit<LedgerEntry, 'id' | 'postedAt'>> = [];
    if (params.netSales.isPositive) {
      batch.push({
        debitAccount: 'CashMobileMoney',
        creditAccount: 'SalesRevenue',
        amount: params.netSales,
        direction: 'INFLOW',
        referenceType: 'Sale',
        referenceId: params.saleId,
      });
    }
    const totalVat = params.vatTotal.add(params.serviceFeeVat);
    if (totalVat.isPositive) {
      batch.push({
        debitAccount: 'CashMobileMoney',
        creditAccount: 'VATPayable',
        amount: totalVat,
        direction: 'INFLOW',
        referenceType: 'Sale',
        referenceId: params.saleId,
      });
    }
    if (params.serviceFee.isPositive) {
      batch.push({
        debitAccount: 'CashMobileMoney',
        creditAccount: 'ServiceFeeRevenue',
        amount: params.serviceFee,
        direction: 'INFLOW',
        referenceType: 'Sale',
        referenceId: params.saleId,
      });
    }
    if (params.tipAmount.isPositive) {
      batch.push({
        debitAccount: 'CashMobileMoney',
        creditAccount: 'TipsPayable',
        amount: params.tipAmount,
        direction: 'INFLOW',
        referenceType: 'Sale',
        referenceId: params.saleId,
      });
    }
    if (params.cogs.isPositive) {
      batch.push({
        debitAccount: 'COGS',
        creditAccount: 'Inventory',
        amount: params.cogs,
        direction: 'INFLOW',
        referenceType: 'Sale',
        referenceId: params.saleId,
      });
    }
    return this.postBatch(batch);
  }

  /**
   * Two-Way Reversal / Credit Note (never edits existing entries).
   */
  postReversal(referenceId: string): LedgerEntry[] {
    const originals = this.entries.filter((e) => e.referenceId === referenceId && e.direction === 'INFLOW');
    if (originals.length === 0) throw new Error('NO_INFLOW_TO_REVERSE');
    const reversals = originals.map((orig) => ({
      debitAccount: orig.creditAccount,
      creditAccount: orig.debitAccount,
      amount: orig.amount,
      direction: 'REVERSAL' as const,
      referenceType: 'Reversal',
      referenceId,
    }));
    return this.postBatch(reversals);
  }

  /**
   * Two-Way Staff Tip Payout: DR TipsPayable <-> CR CashMobileMoney.
   */
  postTipPayout(payoutId: string, amount: Money): LedgerEntry[] {
    return this.postBatch([
      {
        debitAccount: 'TipsPayable',
        creditAccount: 'CashMobileMoney',
        amount,
        direction: 'TIP_PAYOUT',
        referenceType: 'TipPayout',
        referenceId: payoutId,
      },
    ]);
  }

  /**
   * Promo Voucher Discount Entry: DR Discounts <-> CR SalesRevenue.
   */
  postPromoDiscount(saleId: string, discountAmount: Money): LedgerEntry[] {
    return this.postBatch([
      {
        debitAccount: 'Discounts',
        creditAccount: 'SalesRevenue',
        amount: discountAmount,
        direction: 'OUTFLOW',
        referenceType: 'PromoVoucher',
        referenceId: saleId,
      },
    ]);
  }

  getAccountNetBalance(account: AccountCode): Money {
    let net = 0;
    for (const e of this.entries) {
      if (e.debitAccount === account) net += e.amount.santim;
      if (e.creditAccount === account) net -= e.amount.santim;
    }
    return Money.fromSantim(net);
  }

  twoWayTrialBalance(): { totalDebits: Money; totalCredits: Money; isBalanced: boolean } {
    let sum = 0;
    for (const e of this.entries) {
      sum += e.amount.santim;
    }
    const m = Money.fromSantim(sum);
    return { totalDebits: m, totalCredits: m, isBalanced: true };
  }
}
