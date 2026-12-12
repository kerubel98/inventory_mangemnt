import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { normalizeEthiopianPhone } from '../shared/ethiopian.ts';
import { signHmacHex, verifyHmacHex } from '../shared/crypto.ts';
import { assertRole, AuditStore, type ActorContext } from '../shared/audit.ts';

export type CashierStatus = 'PENDING_ACTIVATION' | 'ACTIVE' | 'DEACTIVATED';

export interface Merchant {
  id: string;
  name: string;
  tin: string;
  merchantCode: string;
  serviceFeeBps: number;
}

export interface Shop {
  id: string;
  merchantId: string;
  name: string;
}

export interface CashierMembership {
  id: string;
  merchantId: string;
  shopId: string | null;
  cashierUserId: string;
  fullName: string;
  phone: string;
  deviceId: string;
  status: CashierStatus;
  requestedAt: string;
  activatedBy: string | null;
  activatedAt: string | null;
  deactivatedBy: string | null;
  deactivatedAt: string | null;
  reason?: string;
}

export class Category {
  readonly id: string;
  readonly merchantId: string;
  readonly name: string;
  parent: Category | null = null;
  readonly children: Category[] = [];
  private readonly ownVatRate: number | null;

  constructor(params: { id?: string; merchantId: string; name: string; defaultVatRate?: number | null }) {
    this.id = params.id ?? randomUUID();
    this.merchantId = params.merchantId;
    this.name = params.name;
    this.ownVatRate = params.defaultVatRate ?? null;
  }

  setParent(parent: Category): void {
    let cursor: Category | null = parent;
    while (cursor) {
      if (cursor.id === this.id) {
        throw new Error('CYCLIC_CATEGORY: Parent relationship creates a cycle');
      }
      cursor = cursor.parent;
    }
    this.parent = parent;
    if (!parent.children.some((c) => c.id === this.id)) {
      parent.children.push(this);
    }
  }

  path(): Category[] {
    const chain: Category[] = [];
    let cursor: Category | null = this;
    while (cursor) {
      chain.unshift(cursor);
      cursor = cursor.parent;
    }
    return chain;
  }

  effectiveVatRate(): number {
    if (this.ownVatRate !== null) return this.ownVatRate;
    if (this.parent) return this.parent.effectiveVatRate();
    return 0.15;
  }
}

export class StorageLocation {
  readonly id: string;
  readonly shopId: string;
  readonly code: string;
  readonly type: 'Warehouse' | 'Zone' | 'Shelf' | 'Bin';
  parent: StorageLocation | null;
  readonly children: StorageLocation[] = [];

  constructor(params: {
    id?: string;
    shopId: string;
    code: string;
    type: 'Warehouse' | 'Zone' | 'Shelf' | 'Bin';
    parent?: StorageLocation | null;
  }) {
    this.id = params.id ?? randomUUID();
    this.shopId = params.shopId;
    this.code = params.code;
    this.type = params.type;
    this.parent = params.parent ?? null;
    if (this.parent) {
      this.parent.children.push(this);
    }
  }
}

export class ItemQrCode {
  readonly itemId: string;
  readonly payload: string;
  readonly signature: string;
  readonly version = 1;

  private constructor(itemId: string, payload: string, signature: string) {
    this.itemId = itemId;
    this.payload = payload;
    this.signature = signature;
  }

  static generate(merchantId: string, itemId: string): ItemQrCode {
    const body = `INV1|${merchantId}|${itemId}`;
    const sig = signHmacHex(body);
    return new ItemQrCode(itemId, `${body}|${sig}`, sig);
  }

  static verify(payload: string): { valid: boolean; merchantId?: string; itemId?: string } {
    const parts = payload.split('|');
    if (parts.length !== 4 || parts[0] !== 'INV1') return { valid: false };
    const [, merchantId, itemId, sig] = parts;
    const valid = verifyHmacHex(`INV1|${merchantId}|${itemId}`, sig);
    return valid ? { valid: true, merchantId, itemId } : { valid: false };
  }
}

export interface Item {
  id: string;
  merchantId: string;
  sku: string;
  name: string;
  price: Money;
  cost: Money;
  vatRate: number;
  categoryId: string;
  defaultLocationCode: string | null;
  qrCode: ItemQrCode;
  isActive: boolean;
}

export class LabelSheet {
  readonly items: Item[];

  constructor(items: Item[]) {
    this.items = items;
  }

  toPdf(): Buffer {
    const lines = this.items
      .map((it) => `${it.sku} | ${it.name} | ETB ${it.price.toEtbString()} | ${it.defaultLocationCode ?? 'UNASSIGNED'} | ${it.qrCode.payload}`)
      .join('\n');
    const pdfContent = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n% EIMPS Label Sheet\n${lines}\n%%EOF\n`;
    return Buffer.from(pdfContent, 'utf8');
  }
}

export class CatalogService {
  readonly merchants = new Map<string, Merchant>();
  readonly shops = new Map<string, Shop>();
  readonly memberships = new Map<string, CashierMembership>();
  readonly categories = new Map<string, Category>();
  readonly locations = new Map<string, StorageLocation>();
  readonly items = new Map<string, Item>();
  private readonly audit: AuditStore;

  constructor(audit: AuditStore) {
    this.audit = audit;
  }

  createMerchant(input: { id?: string; name: string; tin: string; merchantCode: string; serviceFeeBps?: number }): Merchant {
    const merchant: Merchant = {
      id: input.id ?? randomUUID(),
      name: input.name,
      tin: input.tin,
      merchantCode: input.merchantCode,
      serviceFeeBps: input.serviceFeeBps ?? 0,
    };
    this.merchants.set(merchant.id, merchant);
    return merchant;
  }

  createShop(input: { id?: string; merchantId: string; name: string }): Shop {
    if (!this.merchants.has(input.merchantId)) throw new Error('MERCHANT_NOT_FOUND');
    const shop: Shop = { id: input.id ?? randomUUID(), merchantId: input.merchantId, name: input.name };
    this.shops.set(shop.id, shop);
    return shop;
  }

  /**
   * Newly installed Cashier app registers to a specific Merchant in PENDING_ACTIVATION state.
   */
  registerCashier(input: {
    merchantCodeOrId: string;
    shopId?: string;
    cashierUserId: string;
    fullName: string;
    phone: string;
    deviceId: string;
  }): CashierMembership {
    const merchant = Array.from(this.merchants.values()).find(
      (m) => m.id === input.merchantCodeOrId || m.merchantCode === input.merchantCodeOrId
    );
    if (!merchant) throw new Error('MERCHANT_NOT_FOUND');

    const key = `${merchant.id}:${input.cashierUserId}`;
    const existing = this.memberships.get(key);
    if (existing) return existing;

    const membership: CashierMembership = {
      id: randomUUID(),
      merchantId: merchant.id,
      shopId: input.shopId ?? null,
      cashierUserId: input.cashierUserId,
      fullName: input.fullName,
      phone: normalizeEthiopianPhone(input.phone),
      deviceId: input.deviceId,
      status: 'PENDING_ACTIVATION',
      requestedAt: new Date().toISOString(),
      activatedBy: null,
      activatedAt: null,
      deactivatedBy: null,
      deactivatedAt: null,
    };
    this.memberships.set(key, membership);
    this.audit.append({
      actor: input.cashierUserId,
      action: 'CASHIER_REGISTERED',
      entityType: 'CashierMembership',
      entityId: membership.id,
      beforeJson: null,
      afterJson: JSON.stringify({ merchantId: merchant.id, status: membership.status }),
      deviceId: input.deviceId,
    });
    return membership;
  }

  activateCashier(merchantId: string, cashierUserId: string, actor: ActorContext): CashierMembership {
    assertRole(actor, ['MERCHANT']);
    const m = this.memberships.get(`${merchantId}:${cashierUserId}`);
    if (!m) throw new Error('CASHIER_MEMBERSHIP_NOT_FOUND');
    const before = { status: m.status };
    m.status = 'ACTIVE';
    m.activatedBy = actor.userId;
    m.activatedAt = new Date().toISOString();
    this.audit.append({
      actor: actor.userId,
      action: 'CASHIER_ACTIVATED',
      entityType: 'CashierMembership',
      entityId: m.id,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify({ status: m.status }),
      deviceId: actor.deviceId ?? null,
    });
    return m;
  }

  deactivateCashier(merchantId: string, cashierUserId: string, reason: string, actor: ActorContext): CashierMembership {
    assertRole(actor, ['MERCHANT']);
    const m = this.memberships.get(`${merchantId}:${cashierUserId}`);
    if (!m) throw new Error('CASHIER_MEMBERSHIP_NOT_FOUND');
    const before = { status: m.status };
    m.status = 'DEACTIVATED';
    m.deactivatedBy = actor.userId;
    m.deactivatedAt = new Date().toISOString();
    m.reason = reason;
    this.audit.append({
      actor: actor.userId,
      action: 'CASHIER_DEACTIVATED',
      entityType: 'CashierMembership',
      entityId: m.id,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify({ status: m.status, reason }),
      deviceId: actor.deviceId ?? null,
    });
    return m;
  }

  assertCashierActive(shopId: string, cashierUserId: string): CashierMembership {
    const shop = this.shops.get(shopId);
    if (!shop) throw new Error('SHOP_NOT_FOUND');
    const membership = this.memberships.get(`${shop.merchantId}:${cashierUserId}`);
    if (!membership || membership.status !== 'ACTIVE') {
      const err = new Error(`FORBIDDEN_CASHIER_INACTIVE: Status=${membership?.status ?? 'UNREGISTERED'}`);
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    return membership;
  }

  listCashiersByMerchant(merchantId: string): CashierMembership[] {
    return Array.from(this.memberships.values()).filter((m) => m.merchantId === merchantId);
  }

  createItem(input: {
    id?: string;
    merchantId: string;
    sku: string;
    name: string;
    price: Money;
    cost: Money;
    categoryId: string;
    defaultLocationCode?: string | null;
    actor: ActorContext;
  }): Item {
    assertRole(input.actor, ['MERCHANT', 'MANAGER']);
    const duplicate = Array.from(this.items.values()).some(
      (it) => it.merchantId === input.merchantId && it.sku === input.sku
    );
    if (duplicate) {
      throw new Error(`DUPLICATE_SKU: ${input.sku}`);
    }
    const category = this.categories.get(input.categoryId);
    const vatRate = category ? category.effectiveVatRate() : 0.15;
    const id = input.id ?? randomUUID();
    const item: Item = {
      id,
      merchantId: input.merchantId,
      sku: input.sku,
      name: input.name,
      price: input.price,
      cost: input.cost,
      vatRate,
      categoryId: input.categoryId,
      defaultLocationCode: input.defaultLocationCode ?? null,
      qrCode: ItemQrCode.generate(input.merchantId, id),
      isActive: true,
    };
    this.items.set(item.id, item);
    return item;
  }

  updateItemPrice(itemId: string, newPrice: Money, actor: ActorContext): Item {
    assertRole(actor, ['MERCHANT']);
    const item = this.items.get(itemId);
    if (!item) throw new Error('ITEM_NOT_FOUND');
    const before = item.price.santim;
    item.price = newPrice;
    this.audit.append({
      actor: actor.userId,
      action: 'ITEM_PRICE_UPDATED',
      entityType: 'Item',
      entityId: item.id,
      beforeJson: JSON.stringify({ priceSantim: before }),
      afterJson: JSON.stringify({ priceSantim: newPrice.santim }),
      deviceId: actor.deviceId ?? null,
    });
    return item;
  }

  getItemByQr(qrPayload: string): Item {
    const check = ItemQrCode.verify(qrPayload);
    if (!check.valid || !check.itemId) {
      throw new Error('INVALID_QR_SIGNATURE');
    }
    const item = this.items.get(check.itemId);
    if (!item || item.merchantId !== check.merchantId) {
      throw new Error('ITEM_NOT_FOUND');
    }
    return item;
  }
}
