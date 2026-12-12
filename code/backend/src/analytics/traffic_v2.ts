import { randomUUID } from 'node:crypto';
import type { InventoryService } from '../inventory/inventory.ts';
import type { LedgerService } from '../ledger/ledger.ts';
import { Money } from '../shared/money.ts';
import type { Sale } from '../sale/sale.ts';

export interface Camera {
  readonly id: string;
  readonly shopId: string;
  readonly zone: string;
}

export interface FootTrafficEvent {
  readonly id: string;
  readonly shopId: string;
  readonly cameraId: string;
  readonly direction: 'in' | 'out';
  readonly groupCount: number;
  readonly observedAt: Date;
  readonly idempotencyKey: string;
}

export interface PeopleCounter {
  ingest(event: Omit<FootTrafficEvent, 'id'>): FootTrafficEvent;
  listByShop(shopId: string): FootTrafficEvent[];
}

/**
 * Privacy-preserving edge counter: accepts grouped anonymous counts only,
 * deduplicates by idempotencyKey, and never persists faces/PII (Slice 8).
 */
export class EdgeAiPeopleCounter implements PeopleCounter {
  private readonly events: FootTrafficEvent[] = [];
  private readonly seenKeys = new Set<string>();

  ingest(input: Omit<FootTrafficEvent, 'id'> & { faceImage?: unknown; customerPhone?: unknown }): FootTrafficEvent {
    if ('faceImage' in input || 'customerPhone' in input) {
      throw new Error('PRIVACY_VIOLATION: Edge traffic events must not include faces or PII');
    }
    if (Number.isNaN(input.observedAt.getTime())) {
      throw new Error('INVALID_TRAFFIC_TIMESTAMP');
    }
    if (!Number.isInteger(input.groupCount) || input.groupCount <= 0) {
      throw new Error('INVALID_GROUP_COUNT');
    }
    if (this.seenKeys.has(input.idempotencyKey)) {
      return this.events.find((e) => e.idempotencyKey === input.idempotencyKey)!;
    }
    const evt: FootTrafficEvent = {
      id: randomUUID(),
      shopId: input.shopId,
      cameraId: input.cameraId,
      direction: input.direction,
      groupCount: input.groupCount,
      observedAt: input.observedAt,
      idempotencyKey: input.idempotencyKey,
    };
    this.seenKeys.add(evt.idempotencyKey);
    this.events.push(evt);
    return evt;
  }

  listByShop(shopId: string): FootTrafficEvent[] {
    return this.events.filter((e) => e.shopId === shopId);
  }
}

export interface TrafficConversionReport {
  rawEntries: number;
  estimatedGroups: number;
  currentlyInside: number;
  buyers: number;
  paid: number;
  abandoned: number;
  conversionRate: number;
  peakHourUtcPlus3: string | null;
}

export class ConversionService {
  /**
   * Computes group-clustered foot traffic vs paid sales (AC-TRF-01):
   * - Clusters `in` events within `groupWindowSeconds` (default 3s) into 1 visitor group.
   * - Excludes `draft` sales from `buyers`/`paid`.
   */
  static build(params: {
    events: FootTrafficEvent[];
    sales: Sale[];
    groupWindowSeconds?: number;
  }): TrafficConversionReport {
    const windowMs = (params.groupWindowSeconds ?? 3) * 1000;
    const inEvents = params.events
      .filter((e) => e.direction === 'in')
      .sort((a, b) => a.observedAt.getTime() - b.observedAt.getTime());
    const outEvents = params.events.filter((e) => e.direction === 'out');

    const rawEntries = inEvents.reduce((sum, e) => sum + e.groupCount, 0);
    const rawExits = outEvents.reduce((sum, e) => sum + e.groupCount, 0);

    let estimatedGroups = 0;
    let lastGroupTs = -Infinity;
    const hourCounts = new Map<string, number>();

    for (const ev of inEvents) {
      const ts = ev.observedAt.getTime();
      if (ts - lastGroupTs > windowMs) {
        estimatedGroups += 1;
        lastGroupTs = ts;
      }
      const addisHour = String((ev.observedAt.getUTCHours() + 3) % 24).padStart(2, '0') + ':00';
      hourCounts.set(addisHour, (hourCounts.get(addisHour) ?? 0) + ev.groupCount);
    }

    const paidSales = params.sales.filter((s) => s.status === 'posted' || s.status === 'reconciled');
    const paid = paidSales.length;
    const buyers = paid;
    const currentlyInside = Math.max(0, rawEntries - rawExits);
    const abandoned = Math.max(0, estimatedGroups - paid);
    const conversionRate = estimatedGroups > 0 ? Number((paid / estimatedGroups).toFixed(4)) : 0;

    let peakHourUtcPlus3: string | null = null;
    let maxHourCount = 0;
    for (const [hr, count] of hourCounts.entries()) {
      if (count > maxHourCount) {
        maxHourCount = count;
        peakHourUtcPlus3 = hr;
      }
    }

    return {
      rawEntries,
      estimatedGroups,
      currentlyInside,
      buyers,
      paid,
      abandoned,
      conversionRate,
      peakHourUtcPlus3,
    };
  }
}

// ---------- V2 Plugin Event Bus & Hardware Contracts (Slice 8 / Section 31) ----------

export type DomainEvent =
  | { type: 'SalePosted'; shopId: string; saleId: string; tagIds: string[] }
  | { type: 'SecurityAlert'; shopId: string; confidence: 'HIGH' | 'LOW'; signals: string[] };

export class PluginEventBus {
  private readonly handlers = new Map<string, Array<(event: DomainEvent) => void>>();

  subscribe(eventType: DomainEvent['type'], handler: (event: DomainEvent) => void): void {
    const list = this.handlers.get(eventType) ?? [];
    list.push(handler);
    this.handlers.set(eventType, list);
  }

  publish(event: DomainEvent): void {
    for (const handler of this.handlers.get(event.type) ?? []) {
      handler(event);
    }
  }
}

export interface TheftDetector {
  readonly sourceName: string;
}

export interface SecuritySignal {
  source: 'EasTagDetector' | 'WeightDoorDetector' | 'CameraDoor';
  at: Date;
  hasWeightIncrease?: boolean;
}

export interface SecurityCase {
  id: string;
  shopId: string;
  confidence: 'HIGH' | 'LOW';
  signals: string[];
  createdAt: string;
}

export interface DoorFusionService {
  correlate(shopId: string, signals: SecuritySignal[], hasRecentPostedSale: boolean): SecurityCase | null;
}

export class SecurityFusionService implements DoorFusionService {
  correlate(shopId: string, signals: SecuritySignal[], hasRecentPostedSale: boolean): SecurityCase | null {
    if (signals.length === 0 || hasRecentPostedSale) return null;
    const eas = signals.find((s) => s.source === 'EasTagDetector');
    const weight = signals.find((s) => s.source === 'WeightDoorDetector' && s.hasWeightIncrease !== false);
    if (eas && weight && Math.abs(eas.at.getTime() - weight.at.getTime()) <= 10_000) {
      return {
        id: randomUUID(),
        shopId,
        confidence: 'HIGH',
        signals: [eas.source, weight.source],
        createdAt: new Date().toISOString(),
      };
    }
    return {
      id: randomUUID(),
      shopId,
      confidence: 'LOW',
      signals: signals.map((s) => s.source),
      createdAt: new Date().toISOString(),
    };
  }
}

export class AskedItemListener {
  private readonly optInEnabled: boolean;
  constructor(optInEnabled: boolean) {
    this.optInEnabled = optInEnabled;
  }

  startStream(_chunkMeta: { transcriptHint?: string }): { accepted: true; storedRawAudio: false } {
    if (!this.optInEnabled) {
      throw new Error('FEATURE_DISABLED: Shop audio opt-in is disabled');
    }
    return { accepted: true, storedRawAudio: false };
  }
}

export interface AntiTheftGateAdapter {
  deactivate(tagId: string): void;
}

export interface RfidReaderAdapter {
  readTagIds(): string[];
}

export class EasGateSubscriber implements AntiTheftGateAdapter {
  readonly deactivatedTags: string[] = [];

  attach(bus: PluginEventBus): void {
    bus.subscribe('SalePosted', (evt) => {
      if (evt.type === 'SalePosted') {
        for (const tagId of evt.tagIds) this.deactivate(tagId);
      }
    });
  }

  deactivate(tagId: string): void {
    this.deactivatedTags.push(tagId);
  }
}

export type DeliveryStatus = 'accepted' | 'dispatched' | 'cancelled';

export interface DeliveryRequest {
  id: string;
  shopId: string;
  itemId: string;
  quantity: number;
  status: DeliveryStatus;
}

export class DeliveryService {
  readonly deliveries = new Map<string, DeliveryRequest>();
  readonly reservedByItem = new Map<string, number>();
  private readonly inventory?: InventoryService;

  constructor(inventory?: InventoryService) {
    this.inventory = inventory;
  }

  private resKey(shopId: string, itemId: string): string {
    return `${shopId}:${itemId}`;
  }

  getReserved(itemId: string, shopId = 'shop-bole-01'): number {
    return this.reservedByItem.get(this.resKey(shopId, itemId)) ?? 0;
  }

  accept(itemId: string, quantity: number, shopId = 'shop-bole-01'): DeliveryRequest {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error('INVALID_DELIVERY_QUANTITY');
    }
    const key = this.resKey(shopId, itemId);
    const currentReserved = this.reservedByItem.get(key) ?? 0;
    if (this.inventory) {
      const available = this.inventory.getTotalOnHand(shopId, itemId) - currentReserved;
      if (available < quantity) {
        throw new Error(`INSUFFICIENT_STOCK: Available ${available}, requested ${quantity}`);
      }
    }
    const req: DeliveryRequest = { id: randomUUID(), shopId, itemId, quantity, status: 'accepted' };
    this.deliveries.set(req.id, req);
    this.reservedByItem.set(key, currentReserved + quantity);
    return req;
  }

  dispatch(deliveryId: string, actor = 'delivery-system'): DeliveryRequest {
    const d = this.deliveries.get(deliveryId);
    if (!d || d.status !== 'accepted') throw new Error('INVALID_DELIVERY_STATE');
    if (this.inventory) {
      this.inventory.deductFefo({
        shopId: d.shopId,
        itemId: d.itemId,
        quantity: d.quantity,
        referenceId: `delivery:${d.id}`,
        actor,
      });
    }
    d.status = 'dispatched';
    const key = this.resKey(d.shopId, d.itemId);
    this.reservedByItem.set(key, Math.max(0, (this.reservedByItem.get(key) ?? 0) - d.quantity));
    return d;
  }

  cancel(deliveryId: string): DeliveryRequest {
    const d = this.deliveries.get(deliveryId);
    if (!d || d.status !== 'accepted') throw new Error('INVALID_DELIVERY_STATE');
    d.status = 'cancelled';
    const key = this.resKey(d.shopId, d.itemId);
    this.reservedByItem.set(key, Math.max(0, (this.reservedByItem.get(key) ?? 0) - d.quantity));
    return d;
  }
}

export interface PromoVoucher {
  readonly code: string;
  readonly fixedAmount: Money;
  readonly maxUses: number;
  uses: number;
}

export class PromoVoucherService {
  private readonly vouchers = new Map<string, PromoVoucher>();
  private readonly ledger?: LedgerService;

  constructor(ledger?: LedgerService) {
    this.ledger = ledger;
  }

  issue(code: string, fixedAmount: Money, maxUses = 1): PromoVoucher {
    const v: PromoVoucher = { code, fixedAmount, maxUses, uses: 0 };
    this.vouchers.set(code, v);
    return v;
  }

  redeem(code: string, originalTotal: Money, saleId = code): { discount: Money; discountedTotal: Money } {
    const v = this.vouchers.get(code);
    if (!v) throw new Error('VOUCHER_NOT_FOUND');
    if (v.uses >= v.maxUses) throw new Error('VOUCHER_ALREADY_REDEEMED');
    v.uses += 1;
    const discountSantim = Math.min(originalTotal.santim, v.fixedAmount.santim);
    const discount = Money.fromSantim(discountSantim);
    if (this.ledger && discount.isPositive) {
      this.ledger.postPromoDiscount(saleId, discount);
    }
    return { discount, discountedTotal: originalTotal.subtract(discount) };
  }
}
