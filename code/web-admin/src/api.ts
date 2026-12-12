import type { CashierRow, ExceptionRow, IntegrationRow, ItemRow } from './interfaces.tsx';

/**
 * Pure HTTP request helper attaching Bearer authentication on protected routes.
 */
export async function apiFetch<T>(path: string, opts: RequestInit = {}, token?: string | null): Promise<T> {
  if (!path.startsWith('/health') && !token) {
    throw new Error('AUTH_REQUIRED');
  }
  const res = await fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export interface ApiSaleRecord {
  orderNumber: string;
  cashierId: string;
  customerName: string | null;
  customerPhone: string | null;
  serviceFee: { santim: number };
  tipAmount: { santim: number };
  grandTotal: { santim: number };
  status: string;
}

export async function loginMerchant(pin: string): Promise<{ token: string }> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: 'merchant-1', role: 'MERCHANT', password: pin, deviceId: 'WEB-ADMIN' }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<{ token: string }>;
}

export function fetchHealthReady(): Promise<{ instanceId: string }> {
  return apiFetch<{ instanceId: string }>('/health/ready');
}

export async function fetchDashboardSnapshot(token: string) {
  const [cashiers, integrations, items, exceptionsRes, sales, ledger] = await Promise.all([
    apiFetch<CashierRow[]>('/api/v1/merchants/m-addis-01/cashiers', {}, token),
    apiFetch<IntegrationRow[]>('/api/v1/shops/shop-bole-01/payment-integrations', {}, token),
    apiFetch<ItemRow[]>('/api/v1/items', {}, token),
    apiFetch<{ exceptions: ExceptionRow[] }>('/api/v1/reports/receipt-exceptions', {}, token),
    apiFetch<ApiSaleRecord[]>('/api/v1/sales', {}, token),
    apiFetch<{ trialBalance: { totalDebits: { santim: number } } }>('/api/v1/ledger/two-way-reconciliation', {}, token),
  ]);
  return { cashiers, integrations, items, exceptions: exceptionsRes.exceptions, sales, ledger };
}

export function updateCashierStatus(cashierUserId: string, op: 'activate' | 'deactivate', token: string) {
  return apiFetch(`/api/v1/merchants/m-addis-01/cashiers/${cashierUserId}/${op}`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Merchant Web Admin decision' }),
  }, token);
}

export function registerCashierAccount(
  payload: { cashierUserId: string; fullName: string; phone: string; deviceId: string },
  token: string
) {
  return apiFetch('/api/v1/cashiers/register', {
    method: 'POST',
    body: JSON.stringify({
      merchantCodeOrId: 'ADDIS01',
      shopId: 'shop-bole-01',
      ...payload,
    }),
  }, token);
}

export function upsertIntegrationChannel(
  provider: string,
  payload: { receivingAccountNo: string; receivingAccountName: string; allowListedHosts: string[] },
  token: string
) {
  return apiFetch(`/api/v1/shops/shop-bole-01/payment-integrations/${provider}`, {
    method: 'PUT',
    body: JSON.stringify({ channelType: 'OFFICIAL_RECEIPT_LOOKUP', ...payload }),
  }, token);
}

export function probeIntegrationChannel(configId: string, sample: string, token: string) {
  return apiFetch(`/api/v1/shops/shop-bole-01/payment-integrations/${configId}/test`, {
    method: 'POST',
    body: JSON.stringify({ sample }),
  }, token);
}

export function pairSmsRelayDevice(deviceName: string, token: string) {
  return apiFetch('/api/v1/shops/shop-bole-01/sms-devices/pair', {
    method: 'POST',
    body: JSON.stringify({ deviceName }),
  }, token);
}

export function closeBusinessDay(businessDate: string, token: string) {
  return apiFetch<{ status: string; businessDate: string }>(`/api/v1/closings/${businessDate}/close`, {
    method: 'POST',
    body: JSON.stringify({ shopId: 'shop-bole-01', actualMobileMoneyEtb: 0 }),
  }, token);
}
