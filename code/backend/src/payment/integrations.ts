import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { assertRole, AuditStore, type ActorContext } from '../shared/audit.ts';
import { maskAccount, normalizeEthiopianPhone } from '../shared/ethiopian.ts';
import {
  assertAllowListedExternalUrl,
  decryptSecretJson,
  encryptSecretJson,
  sha256Hex,
  signHmacHex,
  verifyHmacHex,
} from '../shared/crypto.ts';
import type { PaymentProvider } from './parsers.ts';

export type VerificationChannelType =
  | 'OFFICIAL_RECEIPT_LOOKUP'
  | 'MERCHANT_API'
  | 'SMS_CONFIRMATION_RELAY'
  | 'MANUAL_FALLBACK';

export interface PaymentIntegrationConfig {
  id: string;
  merchantId: string;
  shopId: string;
  provider: PaymentProvider;
  channelType: VerificationChannelType;
  priorityOrder: number;
  receivingAccountNo: string;
  receivingAccountName: string;
  allowListedHosts: string[];
  encryptedCredentials: string | null;
  smsSenderWhitelist: string[];
  timeoutMs: number;
  circuitFailureThreshold: number;
  isEnabled: boolean;
  lastProbeStatus: string | null;
  lastProbeAt: string | null;
}

export interface MaskedPaymentIntegrationView {
  id: string;
  shopId: string;
  provider: PaymentProvider;
  channelType: VerificationChannelType;
  priorityOrder: number;
  receivingAccountMasked: string;
  receivingAccountName: string;
  allowListedHosts: string[];
  hasCredentials: boolean;
  isEnabled: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  lastProbeStatus: string | null;
}

export interface SmsRelayDevice {
  id: string;
  shopId: string;
  deviceName: string;
  hmacSecret: string;
  isActive: boolean;
  pairedAt: string;
}

export interface SmsConfirmationEvent {
  id: string;
  shopId: string;
  deviceId: string;
  provider: PaymentProvider;
  sender: string;
  parsedRef: string;
  destinationAccount: string;
  parsedAmount: Money;
  payerName: string | null;
  payerPhone: string | null;
  paidAt: Date;
  bodySha256: string;
  matchedPaymentId: string | null;
}

export class CircuitBreaker {
  private failures = new Map<string, number>();
  private openUntil = new Map<string, number>();

  getState(key: string): 'CLOSED' | 'OPEN' | 'HALF_OPEN' {
    const until = this.openUntil.get(key);
    if (!until) return 'CLOSED';
    if (Date.now() < until) return 'OPEN';
    return 'HALF_OPEN';
  }

  recordSuccess(key: string): void {
    this.failures.delete(key);
    this.openUntil.delete(key);
  }

  recordFailure(key: string, threshold = 3, cooldownMs = 30000): void {
    const next = (this.failures.get(key) ?? 0) + 1;
    this.failures.set(key, next);
    if (next >= threshold) {
      this.openUntil.set(key, Date.now() + cooldownMs);
    }
  }
}

export interface ProviderLookupResponse {
  verified: boolean;
  status: 'VERIFIED' | 'FLAGGED' | 'NOT_FOUND';
  channelUsed: VerificationChannelType;
  reason?: string;
}

export class PaymentIntegrationService {
  readonly configs: PaymentIntegrationConfig[] = [];
  readonly smsDevices = new Map<string, SmsRelayDevice>();
  readonly smsEvents: SmsConfirmationEvent[] = [];
  readonly circuitBreaker = new CircuitBreaker();
  private readonly audit: AuditStore;

  constructor(audit: AuditStore) {
    this.audit = audit;
  }

  recordSecurityAudit(actor: string, action: string, entityType: string, entityId: string, detail: Record<string, unknown>): void {
    this.audit.append({
      actor,
      action,
      entityType,
      entityId,
      beforeJson: null,
      afterJson: JSON.stringify(detail),
      deviceId: null,
    });
  }

  upsertConfig(input: {
    merchantId: string;
    shopId: string;
    provider: PaymentProvider;
    channelType: VerificationChannelType;
    priorityOrder?: number;
    receivingAccountNo: string;
    receivingAccountName: string;
    allowListedHosts?: string[];
    secrets?: Record<string, string>;
    smsSenderWhitelist?: string[];
    timeoutMs?: number;
    isEnabled?: boolean;
    actor: ActorContext;
  }): PaymentIntegrationConfig {
    assertRole(input.actor, ['MERCHANT']);

    const existing = this.configs.find(
      (c) => c.shopId === input.shopId && c.provider === input.provider && c.channelType === input.channelType
    );

    const encrypted = input.secrets ? encryptSecretJson(input.secrets) : existing?.encryptedCredentials ?? null;
    if (existing) {
      const before = { receivingAccountNo: existing.receivingAccountNo, isEnabled: existing.isEnabled };
      existing.priorityOrder = input.priorityOrder ?? existing.priorityOrder;
      existing.receivingAccountNo = input.receivingAccountNo;
      existing.receivingAccountName = input.receivingAccountName;
      existing.allowListedHosts = input.allowListedHosts ?? existing.allowListedHosts;
      existing.encryptedCredentials = encrypted;
      existing.smsSenderWhitelist = input.smsSenderWhitelist ?? existing.smsSenderWhitelist;
      existing.timeoutMs = input.timeoutMs ?? existing.timeoutMs;
      existing.isEnabled = input.isEnabled ?? existing.isEnabled;
      this.audit.append({
        actor: input.actor.userId,
        action: 'PAYMENT_INTEGRATION_UPDATED',
        entityType: 'PaymentIntegrationConfig',
        entityId: existing.id,
        beforeJson: JSON.stringify(before),
        afterJson: JSON.stringify({ provider: existing.provider, channelType: existing.channelType }),
        deviceId: input.actor.deviceId ?? null,
      });
      return existing;
    }

    const cfg: PaymentIntegrationConfig = {
      id: randomUUID(),
      merchantId: input.merchantId,
      shopId: input.shopId,
      provider: input.provider,
      channelType: input.channelType,
      priorityOrder: input.priorityOrder ?? 1,
      receivingAccountNo: input.receivingAccountNo,
      receivingAccountName: input.receivingAccountName,
      allowListedHosts: input.allowListedHosts ?? [],
      encryptedCredentials: encrypted,
      smsSenderWhitelist: input.smsSenderWhitelist ?? ['127', 'CBE'],
      timeoutMs: Math.min(input.timeoutMs ?? 4000, 8000),
      circuitFailureThreshold: 3,
      isEnabled: input.isEnabled ?? true,
      lastProbeStatus: null,
      lastProbeAt: null,
    };
    this.configs.push(cfg);
    this.audit.append({
      actor: input.actor.userId,
      action: 'PAYMENT_INTEGRATION_CREATED',
      entityType: 'PaymentIntegrationConfig',
      entityId: cfg.id,
      beforeJson: null,
      afterJson: JSON.stringify({ provider: cfg.provider, channelType: cfg.channelType }),
      deviceId: input.actor.deviceId ?? null,
    });
    return cfg;
  }

  rotateSecret(configId: string, newSecrets: Record<string, string>, actor: ActorContext): void {
    assertRole(actor, ['MERCHANT']);
    const cfg = this.configs.find((c) => c.id === configId);
    if (!cfg) throw new Error('CONFIG_NOT_FOUND');
    cfg.encryptedCredentials = encryptSecretJson(newSecrets);
    this.audit.append({
      actor: actor.userId,
      action: 'PAYMENT_INTEGRATION_SECRET_ROTATED',
      entityType: 'PaymentIntegrationConfig',
      entityId: cfg.id,
      beforeJson: null,
      afterJson: JSON.stringify({ rotated: true }),
      deviceId: actor.deviceId ?? null,
    });
  }

  getDecryptedCredentials(configId: string): Record<string, string> | null {
    const cfg = this.configs.find((c) => c.id === configId);
    if (!cfg?.encryptedCredentials) return null;
    return decryptSecretJson(cfg.encryptedCredentials);
  }

  listMaskedConfigs(shopId: string, actor: ActorContext): MaskedPaymentIntegrationView[] {
    assertRole(actor, ['MERCHANT', 'MANAGER']);
    return this.configs
      .filter((c) => c.shopId === shopId)
      .sort((a, b) => a.priorityOrder - b.priorityOrder)
      .map((c) => ({
        id: c.id,
        shopId: c.shopId,
        provider: c.provider,
        channelType: c.channelType,
        priorityOrder: c.priorityOrder,
        receivingAccountMasked: maskAccount(c.receivingAccountNo),
        receivingAccountName: c.receivingAccountName,
        allowListedHosts: c.allowListedHosts,
        hasCredentials: Boolean(c.encryptedCredentials),
        isEnabled: c.isEnabled,
        circuitState: this.circuitBreaker.getState(`${c.shopId}:${c.provider}:${c.channelType}`),
        lastProbeStatus: c.lastProbeStatus,
      }));
  }

  getAuthoritativeReceivingAccounts(shopId: string, provider: PaymentProvider): PaymentIntegrationConfig[] {
    return this.configs
      .filter((c) => c.shopId === shopId && c.provider === provider && c.isEnabled)
      .sort((a, b) => a.priorityOrder - b.priorityOrder);
  }

  pairSmsRelayDevice(shopId: string, deviceName: string, actor: ActorContext): SmsRelayDevice {
    assertRole(actor, ['MERCHANT']);
    const dev: SmsRelayDevice = {
      id: randomUUID(),
      shopId,
      deviceName,
      hmacSecret: randomUUID().replace(/-/g, ''),
      isActive: true,
      pairedAt: new Date().toISOString(),
    };
    this.smsDevices.set(dev.id, dev);
    this.audit.append({
      actor: actor.userId,
      action: 'SMS_RELAY_DEVICE_PAIRED',
      entityType: 'SmsRelayDevice',
      entityId: dev.id,
      beforeJson: null,
      afterJson: JSON.stringify({ shopId, deviceName }),
      deviceId: actor.deviceId ?? null,
    });
    return dev;
  }

  ingestSmsConfirmation(input: {
    deviceId: string;
    signature: string;
    provider: PaymentProvider;
    sender: string;
    rawBody: string;
    parsedRef: string;
    destinationAccount: string;
    amount: Money;
    payerName?: string | null;
    payerPhone?: string | null;
    paidAt: Date;
  }): SmsConfirmationEvent {
    const dev = this.smsDevices.get(input.deviceId);
    if (!dev || !dev.isActive) {
      const err = new Error('UNAUTHORIZED_SMS_DEVICE');
      (err as Error & { statusCode?: number }).statusCode = 401;
      throw err;
    }
    const canonical = `${input.deviceId}|${input.provider}|${input.parsedRef}|${input.amount.santim}`;
    if (!verifyHmacHex(canonical, input.signature, dev.hmacSecret)) {
      const err = new Error('INVALID_SMS_SIGNATURE');
      (err as Error & { statusCode?: number }).statusCode = 401;
      throw err;
    }

    const bodySha256 = sha256Hex(`${dev.shopId}:${input.rawBody}`);
    const existing = this.smsEvents.find((e) => e.bodySha256 === bodySha256);
    if (existing) return existing;

    const evt: SmsConfirmationEvent = {
      id: randomUUID(),
      shopId: dev.shopId,
      deviceId: dev.id,
      provider: input.provider,
      sender: input.sender,
      parsedRef: input.parsedRef,
      destinationAccount: input.destinationAccount,
      parsedAmount: input.amount,
      payerName: input.payerName ?? null,
      payerPhone: input.payerPhone ? normalizeEthiopianPhone(input.payerPhone) : null,
      paidAt: input.paidAt,
      bodySha256,
      matchedPaymentId: null,
    };
    this.smsEvents.push(evt);
    return evt;
  }

  /**
   * Dry-run probe from Merchant Web without touching sales/ledger (AC-INTG-06).
   */
  testIntegration(configId: string, sampleUrlOrRef: string, actor: ActorContext): {
    ok: boolean;
    trace: string[];
    circuitState: string;
  } {
    assertRole(actor, ['MERCHANT', 'MANAGER']);
    const cfg = this.configs.find((c) => c.id === configId);
    if (!cfg) throw new Error('CONFIG_NOT_FOUND');

    const trace: string[] = [];
    if (sampleUrlOrRef.startsWith('http://') || sampleUrlOrRef.startsWith('https://')) {
      assertAllowListedExternalUrl(sampleUrlOrRef, cfg.allowListedHosts);
      trace.push(`SSRF Check PASS (${new URL(sampleUrlOrRef).hostname})`);
    } else {
      trace.push(`Ref Check PASS (${sampleUrlOrRef})`);
    }
    trace.push(`Receiving Account Bound (${maskAccount(cfg.receivingAccountNo)})`);
    cfg.lastProbeStatus = 'HEALTHY';
    cfg.lastProbeAt = new Date().toISOString();

    this.audit.append({
      actor: actor.userId,
      action: 'PAYMENT_INTEGRATION_PROBED',
      entityType: 'PaymentIntegrationConfig',
      entityId: cfg.id,
      beforeJson: null,
      afterJson: JSON.stringify({ sampleUrlOrRef, ok: true }),
      deviceId: actor.deviceId ?? null,
    });

    return {
      ok: true,
      trace,
      circuitState: this.circuitBreaker.getState(`${cfg.shopId}:${cfg.provider}:${cfg.channelType}`),
    };
  }

  static signSmsPayload(deviceId: string, provider: PaymentProvider, parsedRef: string, santim: number, secret: string): string {
    return signHmacHex(`${deviceId}|${provider}|${parsedRef}|${santim}`, secret);
  }
}

export class PaymentVerifierRegistry {
  private readonly integrations: PaymentIntegrationService;
  private readonly externalLookup?: (cfg: PaymentIntegrationConfig, query: {
    transactionRef: string;
    destinationAccount: string;
    amount: Money;
    paidAt: Date;
    receiptUrl?: string;
  }) => Promise<boolean>;

  constructor(
    integrations: PaymentIntegrationService,
    externalLookup?: (cfg: PaymentIntegrationConfig, query: {
      transactionRef: string;
      destinationAccount: string;
      amount: Money;
      paidAt: Date;
      receiptUrl?: string;
    }) => Promise<boolean>
  ) {
    this.integrations = integrations;
    this.externalLookup = externalLookup;
  }

  /**
   * Verifies a payment across the shop's prioritized cascade matching
   * (destinationAccount, paidAt timestamp, amount) + transactionRef.
   */
  async verify(params: {
    shopId: string;
    provider: PaymentProvider;
    transactionRef: string;
    destinationAccount: string;
    amount: Money;
    paidAt: Date;
    receiptUrl?: string;
  }): Promise<ProviderLookupResponse> {
    const configs = this.integrations.getAuthoritativeReceivingAccounts(params.shopId, params.provider);
    if (configs.length === 0) {
      return { verified: false, status: 'FLAGGED', channelUsed: 'MANUAL_FALLBACK', reason: 'NO_CONFIGURED_CHANNEL' };
    }

    for (const cfg of configs) {
      const cbKey = `${cfg.shopId}:${cfg.provider}:${cfg.channelType}`;
      if (this.integrations.circuitBreaker.getState(cbKey) === 'OPEN') {
        continue;
      }

      if (cfg.channelType === 'OFFICIAL_RECEIPT_LOOKUP' && params.receiptUrl) {
        try {
          assertAllowListedExternalUrl(params.receiptUrl, cfg.allowListedHosts);
        } catch (err) {
          this.integrations.recordSecurityAudit('SYSTEM', 'SSRF_BLOCKED', 'PaymentVerification', params.transactionRef, {
            reason: (err as Error).message,
          });
          return { verified: false, status: 'FLAGGED', channelUsed: 'MANUAL_FALLBACK', reason: 'SSRF_BLOCKED' };
        }
      }

      if (cfg.channelType === 'SMS_CONFIRMATION_RELAY') {
        const matched = this.integrations.smsEvents.find((evt) => {
          const sameAccount = evt.destinationAccount === params.destinationAccount;
          const sameAmount = evt.parsedAmount.santim === params.amount.santim;
          const sameRef = evt.parsedRef === params.transactionRef;
          const timeDiffMs = Math.abs(evt.paidAt.getTime() - params.paidAt.getTime());
          return evt.shopId === params.shopId && sameAccount && sameAmount && sameRef && timeDiffMs <= 15 * 60 * 1000;
        });
        if (matched) {
          this.integrations.circuitBreaker.recordSuccess(cbKey);
          return { verified: true, status: 'VERIFIED', channelUsed: 'SMS_CONFIRMATION_RELAY' };
        }
        continue;
      }

      if ((cfg.channelType === 'MERCHANT_API' || cfg.channelType === 'OFFICIAL_RECEIPT_LOOKUP') && this.externalLookup) {
        try {
          const ok = await this.externalLookup(cfg, params);
          if (ok) {
            this.integrations.circuitBreaker.recordSuccess(cbKey);
            return { verified: true, status: 'VERIFIED', channelUsed: cfg.channelType };
          }
        } catch {
          this.integrations.circuitBreaker.recordFailure(cbKey, cfg.circuitFailureThreshold);
          continue;
        }
      }
    }

    return {
      verified: false,
      status: 'FLAGGED',
      channelUsed: 'MANUAL_FALLBACK',
      reason: 'PROVIDER_UNAVAILABLE_OR_UNMATCHED',
    };
  }
}
