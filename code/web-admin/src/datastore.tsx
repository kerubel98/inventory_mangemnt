import type { CashierRow, IntegrationRow, ItemRow, OrderRow, TabId } from './interfaces.tsx';

export const INITIAL_CASHIERS: CashierRow[] = [
    { cashierUserId: 'cashier-selam', fullName: 'Selamawit Tadesse', phone: '+2519****344', deviceId: 'POS-ANDROID-01', status: 'ACTIVE' },
    { cashierUserId: 'cashier-dawit', fullName: 'Dawit Kebede', phone: '+2519****455', deviceId: 'POS-ANDROID-02', status: 'PENDING_ACTIVATION' },
];

export const INITIAL_INTEGRATIONS: IntegrationRow[] = [
    { id: 'cfg-1', provider: 'telebirr', channelType: 'OFFICIAL_RECEIPT_LOOKUP', receivingAccountMasked: '2519****0001', receivingAccountName: 'Addis Merkato Mart Till', circuitState: 'CLOSED', hasCredentials: true, allowListedHosts: ['transactioninfo.ethiotelecom.et'] },
    { id: 'cfg-2', provider: 'cbe', channelType: 'SMS_CONFIRMATION_RELAY', receivingAccountMasked: '1000****6789', receivingAccountName: 'Addis Merkato Mart CBE', circuitState: 'CLOSED', hasCredentials: false, allowListedHosts: ['apps.cbe.com.et'] },
];

export const INITIAL_ITEMS: ItemRow[] = [
    { sku: 'COF-YIRG-500', name: 'Yirgacheffe Coffee 500g', defaultLocationCode: 'B-02-1', priceEtb: '480.00', qrPayload: 'INV1|m-addis-01|item-coffee-500|demo' },
    { sku: 'TEF-MAG-5KG', name: 'Magna Teff Flour 5kg', defaultLocationCode: 'A-01-3', priceEtb: '770.00', qrPayload: 'INV1|m-addis-01|item-teff-5kg|demo' },
];

export const INITIAL_ORDERS: OrderRow[] = [
    { orderNumber: 'ORD-1001', cashierId: 'cashier-selam', customerName: 'Dawit Hailu (+2519****677)', feesAndTip: '22.08 + 168.32', grandTotalEtb: '1,294.40', status: 'posted · SMS Voucher Verified' },
];