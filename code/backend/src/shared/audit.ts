import { randomUUID } from 'node:crypto';

export type UserRole = 'CASHIER' | 'MANAGER' | 'MERCHANT';

export interface ActorContext {
  userId: string;
  role: UserRole;
  deviceId?: string;
}

export interface AuditRecord {
  readonly id: string;
  readonly actor: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly beforeJson: string | null;
  readonly afterJson: string | null;
  readonly deviceId: string | null;
  readonly at: string;
}

export class AuditStore {
  private readonly records: AuditRecord[] = [];

  append(input: Omit<AuditRecord, 'id' | 'at'>): AuditRecord {
    const rec: AuditRecord = Object.freeze({
      id: randomUUID(),
      at: new Date().toISOString(),
      ...input,
    });
    this.records.push(rec);
    return rec;
  }

  list(filter?: { actor?: string; entityType?: string }): readonly AuditRecord[] {
    return this.records.filter((r) => {
      if (filter?.actor && r.actor !== filter.actor) return false;
      if (filter?.entityType && r.entityType !== filter.entityType) return false;
      return true;
    });
  }
}

export interface IdempotentResponse<T = unknown> {
  status: number;
  body: T;
  requestHash: string;
}

export class IdempotencyStore {
  private readonly cache = new Map<string, IdempotentResponse>();

  get<T>(key: string, requestHash: string): IdempotentResponse<T> | undefined {
    const existing = this.cache.get(key);
    if (!existing) return undefined;
    if (existing.requestHash !== requestHash) {
      throw new Error('IDEMPOTENCY_CONFLICT: Key reused with different payload');
    }
    return existing as IdempotentResponse<T>;
  }

  save<T>(key: string, response: IdempotentResponse<T>): void {
    this.cache.set(key, response);
  }
}

export function assertRole(actor: ActorContext, allowed: UserRole[]): void {
  if (!allowed.includes(actor.role)) {
    const err = new Error(`FORBIDDEN: Role ${actor.role} lacks permission`);
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
}
