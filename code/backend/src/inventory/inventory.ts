import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { assertRole, AuditStore, type ActorContext } from '../shared/audit.ts';

export interface StockLevel {
  shopId: string;
  itemId: string;
  locationId: string;
  quantity: number;
  reorderLevel: number;
}

export interface StockBatch {
  id: string;
  shopId: string;
  itemId: string;
  locationId: string;
  batchNo: string;
  expiryDate: string | null; // YYYY-MM-DD
  receivedAt: string;
  quantityOnHand: number;
  unitCost: Money;
}

export interface StockMovement {
  readonly id: string;
  readonly shopId: string;
  readonly itemId: string;
  readonly locationId: string;
  readonly batchId: string | null;
  readonly quantityDelta: number;
  readonly type: 'sale' | 'purchase' | 'adjustment' | 'transfer' | 'writeOff';
  readonly referenceId: string;
  readonly actor: string;
  readonly at: string;
}

export class InventoryService {
  readonly levels = new Map<string, StockLevel>();
  readonly batches: StockBatch[] = [];
  readonly movements: StockMovement[] = [];
  private readonly audit: AuditStore;

  constructor(audit: AuditStore) {
    this.audit = audit;
  }

  private levelKey(shopId: string, itemId: string, locationId: string): string {
    return `${shopId}:${itemId}:${locationId}`;
  }

  receiveBatch(input: {
    id?: string;
    shopId: string;
    itemId: string;
    locationId: string;
    batchNo: string;
    expiryDate: string | null;
    quantity: number;
    unitCost: Money;
    actor: ActorContext;
  }): StockBatch {
    if (input.quantity <= 0) throw new Error('INVALID_QUANTITY');
    const batch: StockBatch = {
      id: input.id ?? randomUUID(),
      shopId: input.shopId,
      itemId: input.itemId,
      locationId: input.locationId,
      batchNo: input.batchNo,
      expiryDate: input.expiryDate,
      receivedAt: new Date().toISOString(),
      quantityOnHand: input.quantity,
      unitCost: input.unitCost,
    };
    this.batches.push(batch);
    this.bumpLevel(input.shopId, input.itemId, input.locationId, input.quantity);
    this.movements.push(
      Object.freeze({
        id: randomUUID(),
        shopId: input.shopId,
        itemId: input.itemId,
        locationId: input.locationId,
        batchId: batch.id,
        quantityDelta: input.quantity,
        type: 'purchase',
        referenceId: batch.batchNo,
        actor: input.actor.userId,
        at: new Date().toISOString(),
      })
    );
    return batch;
  }

  private bumpLevel(shopId: string, itemId: string, locationId: string, delta: number): StockLevel {
    const key = this.levelKey(shopId, itemId, locationId);
    const existing = this.levels.get(key) ?? {
      shopId,
      itemId,
      locationId,
      quantity: 0,
      reorderLevel: 5,
    };
    const nextQty = existing.quantity + delta;
    if (nextQty < 0) {
      throw new Error(`INSUFFICIENT_STOCK: Item ${itemId} would drop below zero`);
    }
    existing.quantity = nextQty;
    this.levels.set(key, existing);
    return existing;
  }

  getTotalOnHand(shopId: string, itemId: string): number {
    let sum = 0;
    for (const lvl of this.levels.values()) {
      if (lvl.shopId === shopId && lvl.itemId === itemId) sum += lvl.quantity;
    }
    return sum;
  }

  /**
   * FEFO deduction: earliest expiryDate first, nulls last. Returns total COGS in santim.
   */
  deductFefo(params: {
    shopId: string;
    itemId: string;
    quantity: number;
    referenceId: string;
    actor: string;
  }): { totalCogs: Money; deductions: Array<{ batchId: string; qty: number }> } {
    if (params.quantity <= 0) throw new Error('INVALID_QUANTITY');

    const candidates = this.batches
      .filter((b) => b.shopId === params.shopId && b.itemId === params.itemId && b.quantityOnHand > 0)
      .sort((a, b) => {
        if (a.expiryDate && b.expiryDate) return a.expiryDate.localeCompare(b.expiryDate);
        if (a.expiryDate && !b.expiryDate) return -1;
        if (!a.expiryDate && b.expiryDate) return 1;
        return a.receivedAt.localeCompare(b.receivedAt);
      });

    const totalAvail = candidates.reduce((acc, b) => acc + b.quantityOnHand, 0);
    if (totalAvail < params.quantity) {
      throw new Error(`INSUFFICIENT_STOCK: Requested ${params.quantity}, available ${totalAvail}`);
    }

    let remaining = params.quantity;
    let cogs = Money.zero();
    const deductions: Array<{ batchId: string; qty: number }> = [];

    for (const batch of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(batch.quantityOnHand, remaining);
      batch.quantityOnHand -= take;
      this.bumpLevel(params.shopId, params.itemId, batch.locationId, -take);
      cogs = cogs.add(batch.unitCost.multiplyQty(take));
      deductions.push({ batchId: batch.id, qty: take });

      this.movements.push(
        Object.freeze({
          id: randomUUID(),
          shopId: params.shopId,
          itemId: params.itemId,
          locationId: batch.locationId,
          batchId: batch.id,
          quantityDelta: -take,
          type: 'sale',
          referenceId: params.referenceId,
          actor: params.actor,
          at: new Date().toISOString(),
        })
      );
      remaining -= take;
    }

    return { totalCogs: cogs, deductions };
  }

  transfer(params: {
    shopId: string;
    itemId: string;
    fromLocationId: string;
    toLocationId: string;
    quantity: number;
    actor: ActorContext;
  }): void {
    assertRole(params.actor, ['MERCHANT', 'MANAGER']);
    if (params.quantity <= 0) throw new Error('INVALID_QUANTITY');
    const ref = randomUUID();
    this.bumpLevel(params.shopId, params.itemId, params.fromLocationId, -params.quantity);
    this.bumpLevel(params.shopId, params.itemId, params.toLocationId, params.quantity);
    const now = new Date().toISOString();
    this.movements.push(
      Object.freeze({
        id: randomUUID(),
        shopId: params.shopId,
        itemId: params.itemId,
        locationId: params.fromLocationId,
        batchId: null,
        quantityDelta: -params.quantity,
        type: 'transfer',
        referenceId: ref,
        actor: params.actor.userId,
        at: now,
      }),
      Object.freeze({
        id: randomUUID(),
        shopId: params.shopId,
        itemId: params.itemId,
        locationId: params.toLocationId,
        batchId: null,
        quantityDelta: params.quantity,
        type: 'transfer',
        referenceId: ref,
        actor: params.actor.userId,
        at: now,
      })
    );
    this.audit.append({
      actor: params.actor.userId,
      action: 'STOCK_TRANSFER',
      entityType: 'StockMovement',
      entityId: ref,
      beforeJson: null,
      afterJson: JSON.stringify(params),
      deviceId: params.actor.deviceId ?? null,
    });
  }
}
