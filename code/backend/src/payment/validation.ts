import { Money } from '../shared/money.ts';
import type { ParsedReceipt, PaymentProvider } from './parsers.ts';
import { PaymentIntegrationService, PaymentVerifierRegistry } from './integrations.ts';

export type PaymentStatus = 'captured' | 'parsed' | 'validated' | 'verified' | 'rejected' | 'flagged' | 'reconciled';

export interface PaymentRecord {
  id: string;
  saleId: string;
  provider: PaymentProvider;
  transactionRef: string;
  amount: Money;
  payerName: string;
  payerPhone: string | null;
  destinationAccount: string;
  destinationName: string;
  paidAt: Date;
  sourceChannel: 'QR_AND_OCR' | 'SMS_TEXT_OCR' | 'MANUAL';
  status: PaymentStatus;
  reasons: string[];
}

export interface ValidationOutcome {
  passed: boolean;
  routeTo: 'CONTINUE' | 'FLAGGED' | 'REJECTED';
  reason?: string;
}

export interface ValidationRule {
  check(receipt: ParsedReceipt, ctx: {
    shopId: string;
    expectedTotal?: Money;
    now?: Date;
    receiptUrl?: string;
  }): Promise<ValidationOutcome> | ValidationOutcome;
}

export class CompletenessRule implements ValidationRule {
  private readonly minConfidence: number;
  constructor(minConfidence = 0.65) {
    this.minConfidence = minConfidence;
  }

  check(r: ParsedReceipt): ValidationOutcome {
    if (r.mismatchReasons.length > 0) {
      return { passed: false, routeTo: 'FLAGGED', reason: r.mismatchReasons.join('; ') };
    }
    if (!r.transactionRef || !r.destinationAccount || r.confidence < this.minConfidence) {
      return { passed: false, routeTo: 'FLAGGED', reason: 'INCOMPLETE_RECEIPT' };
    }
    return { passed: true, routeTo: 'CONTINUE' };
  }
}

export class DestinationRule implements ValidationRule {
  private readonly integrations: PaymentIntegrationService;
  constructor(integrations: PaymentIntegrationService) {
    this.integrations = integrations;
  }

  check(r: ParsedReceipt, ctx: { shopId: string }): ValidationOutcome {
    const configs = this.integrations.getAuthoritativeReceivingAccounts(ctx.shopId, r.provider);
    if (configs.length === 0) {
      return { passed: false, routeTo: 'FLAGGED', reason: 'NO_REGISTERED_RECEIVING_ACCOUNT' };
    }
    const matches = configs.some((c) => c.receivingAccountNo === r.destinationAccount);
    if (!matches) {
      return { passed: false, routeTo: 'REJECTED', reason: 'DESTINATION_MISMATCH' };
    }
    return { passed: true, routeTo: 'CONTINUE' };
  }
}

export class TimeWindowRule implements ValidationRule {
  private readonly maxAgeMinutes: number;
  constructor(maxAgeMinutes = 15) {
    this.maxAgeMinutes = maxAgeMinutes;
  }

  check(r: ParsedReceipt, ctx: { now?: Date }): ValidationOutcome {
    const now = ctx.now ?? new Date();
    const diffMs = now.getTime() - r.paidAt.getTime();
    if (diffMs < -60_000 || diffMs > this.maxAgeMinutes * 60_000) {
      return { passed: false, routeTo: 'FLAGGED', reason: 'OUTSIDE_TIME_WINDOW' };
    }
    return { passed: true, routeTo: 'CONTINUE' };
  }
}

export class AmountRule implements ValidationRule {
  check(r: ParsedReceipt, ctx: { expectedTotal?: Money }): ValidationOutcome {
    if (!r.amount.isPositive) {
      return { passed: false, routeTo: 'REJECTED', reason: 'NON_POSITIVE_AMOUNT' };
    }
    if (ctx.expectedTotal && ctx.expectedTotal.isPositive && r.amount.santim < ctx.expectedTotal.santim) {
      return { passed: false, routeTo: 'FLAGGED', reason: 'AMOUNT_MISMATCH' };
    }
    return { passed: true, routeTo: 'CONTINUE' };
  }
}

export class DuplicateRule implements ValidationRule {
  private readonly seenRefs: Set<string>;
  constructor(seenRefs: Set<string>) {
    this.seenRefs = seenRefs;
  }

  check(r: ParsedReceipt): ValidationOutcome {
    const key = `${r.provider}:${r.transactionRef}`;
    if (this.seenRefs.has(key)) {
      return { passed: false, routeTo: 'REJECTED', reason: 'DUPLICATE_TRANSACTION_REF' };
    }
    return { passed: true, routeTo: 'CONTINUE' };
  }
}

export class ProviderVerificationRule implements ValidationRule {
  private readonly registry: PaymentVerifierRegistry;
  constructor(registry: PaymentVerifierRegistry) {
    this.registry = registry;
  }

  async check(r: ParsedReceipt, ctx: { shopId: string; receiptUrl?: string }): Promise<ValidationOutcome> {
    const res = await this.registry.verify({
      shopId: ctx.shopId,
      provider: r.provider,
      transactionRef: r.transactionRef,
      destinationAccount: r.destinationAccount,
      amount: r.amount,
      paidAt: r.paidAt,
      receiptUrl: ctx.receiptUrl,
    });
    if (res.verified) return { passed: true, routeTo: 'CONTINUE' };
    return { passed: false, routeTo: 'FLAGGED', reason: res.reason ?? 'PROVIDER_VERIFICATION_FAILED' };
  }
}

export class ValidationPipeline {
  private readonly rules: ValidationRule[];
  constructor(rules: ValidationRule[]) {
    this.rules = rules;
  }

  async run(
    receipt: ParsedReceipt,
    ctx: { shopId: string; expectedTotal?: Money; now?: Date; receiptUrl?: string }
  ): Promise<{ status: PaymentStatus; reasons: string[] }> {
    const reasons: string[] = [];
    for (const rule of this.rules) {
      const res = await rule.check(receipt, ctx);
      if (!res.passed) {
        if (res.reason) reasons.push(res.reason);
        return {
          status: res.routeTo === 'REJECTED' ? 'rejected' : 'flagged',
          reasons,
        };
      }
    }
    return { status: 'verified', reasons: [] };
  }
}
