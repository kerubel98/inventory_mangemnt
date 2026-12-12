export type TabId = 'overview' | 'cashiers' | 'integrations' | 'catalog';

export interface CashierRow {
    cashierUserId: string;
    fullName: string;
    phone: string;
    deviceId: string;
    status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'DEACTIVATED';
}

export interface IntegrationRow {
    id: string;
    provider: string;
    channelType: string;
    receivingAccountMasked: string;
    receivingAccountName: string;
    circuitState: string;
    hasCredentials: boolean;
    allowListedHosts: string[];
}

export interface ItemRow {
    sku: string;
    name: string;
    defaultLocationCode: string | null;
    priceEtb: string;
    qrPayload: string;
}

export interface OrderRow {
    orderNumber: string;
    cashierId: string;
    customerName: string;
    feesAndTip: string;
    grandTotalEtb: string;
    status: string;
}

export interface ExceptionRow {
    saleId: string;
    orderNumber: string;
    transactionRef: string;
    provider: string;
    amountEtb: string;
    status: string;
    reasons: string[];
}