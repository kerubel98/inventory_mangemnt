import type { FormEvent } from 'react';
import type { CashierRow, IntegrationRow, ItemRow, OrderRow } from '../../interfaces.tsx';
import { withErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { Badge, Button, Card, DataTable, KpiCard, type TableColumn } from '../ui/Primitives.tsx';

const ORDER_COLUMNS: TableColumn<OrderRow>[] = [
  { key: 'orderNumber', header: 'Order', isRowHeader: true, isMoney: true, render: (o) => o.orderNumber },
  { key: 'cashierId', header: 'Cashier', render: (o) => o.cashierId },
  { key: 'customerName', header: 'Customer', render: (o) => o.customerName },
  { key: 'feesAndTip', header: 'Fees + Tip (ETB)', isMoney: true, render: (o) => o.feesAndTip },
  { key: 'grandTotalEtb', header: 'Grand Total (ETB)', isMoney: true, render: (o) => o.grandTotalEtb },
  { key: 'status', header: 'Payment / Voucher', render: (o) => <Badge tone="sky">✓ {o.status}</Badge> },
];

function OverviewSectionBase({
  activeCount,
  totalCashiers,
  ledgerTotal,
  orders,
}: {
  activeCount: number;
  totalCashiers: number;
  ledgerTotal: string;
  orders: OrderRow[];
}) {
  return (
    <section className="tab-panel">
      <div className="kpi-grid">
        <KpiCard
          label="Active Cashiers"
          value={`${activeCount} / ${totalCashiers}`}
          badgeText="✓ Merchant Controlled"
          badgeTone="sky"
          cardTone="mint"
        />
        <KpiCard
          label="Two-Way Ledger Balance"
          value={ledgerTotal}
          badgeText="✓ Debits == Credits"
          badgeTone="mint"
          cardTone="warm"
        />
        <KpiCard
          label="Near-Expiry FEFO Stock (≤7d)"
          value="1 Batch"
          badgeText="▲ Batch YG-12"
          badgeTone="coral"
        />
      </div>

      <Card style={{ marginBlockStart: '1rem' }}>
        <h2 style={{ marginBlock: '0 0.75rem', fontSize: '1rem' }}>Recent Orders, Fees, Tips &amp; Verification</h2>
        <DataTable ariaLabel="Orders table" columns={ORDER_COLUMNS} rows={orders} rowKey={(o) => o.orderNumber} />
      </Card>
    </section>
  );
}

function CashiersSectionBase({
  cashiers,
  onRegisterDemo,
  onToggleCashier,
}: {
  cashiers: CashierRow[];
  onRegisterDemo: () => void;
  onToggleCashier: (cashierUserId: string, op: 'activate' | 'deactivate') => void;
}) {
  const columns: TableColumn<CashierRow>[] = [
    { key: 'fullName', header: 'Name', isRowHeader: true, render: (c) => c.fullName },
    { key: 'phone', header: 'Phone (Masked)', isMoney: true, render: (c) => c.phone },
    { key: 'deviceId', header: 'Device', isMoney: true, render: (c) => c.deviceId },
    {
      key: 'status',
      header: 'Status',
      render: (c) => (
        <>
          {c.status === 'ACTIVE' && <Badge tone="mint">✓ ACTIVE</Badge>}
          {c.status === 'PENDING_ACTIVATION' && <Badge tone="peach">⏳ PENDING</Badge>}
          {c.status === 'DEACTIVATED' && <Badge tone="coral">✖ DEACTIVATED</Badge>}
        </>
      ),
    },
    {
      key: 'action',
      header: 'Merchant Action',
      render: (c) =>
        c.status === 'ACTIVE' ? (
          <Button variant="coral" onClick={() => onToggleCashier(c.cashierUserId, 'deactivate')}>
            Deactivate
          </Button>
        ) : (
          <Button variant="sky" onClick={() => onToggleCashier(c.cashierUserId, 'activate')}>
            Activate
          </Button>
        ),
    },
  ];

  return (
    <section className="tab-panel">
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBlockEnd: '0.85rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1rem' }}>Registered Cashiers (Multi-Cashier Governance)</h2>
            <small style={{ color: 'var(--text-secondary)' }}>New Flutter installs start in PENDING_ACTIVATION until activated by Merchant.</small>
          </div>
          <Button variant="sky" onClick={onRegisterDemo}>
            + Register Demo Cashier
          </Button>
        </div>
        <DataTable ariaLabel="Cashiers table" columns={columns} rows={cashiers} rowKey={(c) => c.cashierUserId} />
      </Card>
    </section>
  );
}

function IntegrationsSectionBase({
  integrations,
  providerInput,
  onProviderChange,
  accountInput,
  onAccountChange,
  accountNameInput,
  onAccountNameChange,
  hostInput,
  onHostChange,
  onSaveConfig,
  onPairSmsDevice,
  onProbe,
}: {
  integrations: IntegrationRow[];
  providerInput: string;
  onProviderChange: (val: string) => void;
  accountInput: string;
  onAccountChange: (val: string) => void;
  accountNameInput: string;
  onAccountNameChange: (val: string) => void;
  hostInput: string;
  onHostChange: (val: string) => void;
  onSaveConfig: (e: FormEvent) => void;
  onPairSmsDevice: () => void;
  onProbe: (cfg: IntegrationRow) => void;
}) {
  return (
    <section className="tab-panel">
      <Card tone="warm" style={{ marginBlockEnd: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ margin: '0 0 0.35rem', fontSize: '1rem' }}>Payment Verification Service Integration Console</h2>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Verifies payments by <strong>(Receiving Account, Payment Timestamp, Amount)</strong> + transaction reference. Secrets are AES-256-GCM encrypted and masked.
          </p>
        </div>
        <Button variant="charcoal" onClick={onPairSmsDevice}>
          + Pair SMS Relay Phone
        </Button>
      </Card>

      <form className="card" onSubmit={onSaveConfig} style={{ marginBlockEnd: '1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
        <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
          Provider
          <select value={providerInput} onChange={(e) => onProviderChange(e.target.value)} style={{ inlineSize: '100%', padding: '0.45rem', marginBlockStart: '0.25rem' }}>
            <option value="telebirr">Telebirr</option>
            <option value="cbe">CBE</option>
            <option value="cbebirr">CBE Birr</option>
          </select>
        </label>
        <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
          Receiving Account
          <input value={accountInput} onChange={(e) => onAccountChange(e.target.value)} style={{ inlineSize: '100%', padding: '0.45rem', marginBlockStart: '0.25rem' }} />
        </label>
        <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
          Account Name
          <input value={accountNameInput} onChange={(e) => onAccountNameChange(e.target.value)} style={{ inlineSize: '100%', padding: '0.45rem', marginBlockStart: '0.25rem' }} />
        </label>
        <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
          Allow-Listed Host
          <input value={hostInput} onChange={(e) => onHostChange(e.target.value)} style={{ inlineSize: '100%', padding: '0.45rem', marginBlockStart: '0.25rem' }} />
        </label>
        <Button variant="sky" type="submit">
          Save Channel
        </Button>
      </form>

      <div className="kpi-grid">
        {integrations.map((cfg) => (
          <Card key={cfg.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ textTransform: 'uppercase' }}>{cfg.provider}</strong>
              <Badge tone="mint">Circuit: {cfg.circuitState}</Badge>
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBlock: '0.4rem' }}>
              Channel: <strong>{cfg.channelType}</strong><br />
              Account: <span className="tabular-money">{cfg.receivingAccountMasked}</span> ({cfg.receivingAccountName})<br />
              Secrets: {cfg.hasCredentials ? 'AES-256-GCM Encrypted ✓' : 'N/A (SMS Relay)'}
            </div>
            <Button variant="sky" onClick={() => onProbe(cfg)}>
              Run Dry-Run Probe
            </Button>
          </Card>
        ))}
      </div>
    </section>
  );
}

const CATALOG_COLUMNS: TableColumn<ItemRow>[] = [
  { key: 'sku', header: 'SKU', isRowHeader: true, isMoney: true, render: (it) => it.sku },
  { key: 'name', header: 'Name', render: (it) => it.name },
  { key: 'shelf', header: 'Shelf', isMoney: true, render: (it) => it.defaultLocationCode ?? '-' },
  { key: 'priceEtb', header: 'Price (ETB)', isMoney: true, render: (it) => it.priceEtb },
  { key: 'qrPayload', header: 'Signed QR Payload', render: (it) => <code className="tabular-money">{it.qrPayload}</code> },
];

function CatalogSectionBase({ items }: { items: ItemRow[] }) {
  return (
    <section className="tab-panel">
      <Card>
        <h2 style={{ margin: '0 0 0.75rem', fontSize: '1rem' }}>Catalog Items &amp; Signed QR Payloads</h2>
        <DataTable ariaLabel="Catalog table" columns={CATALOG_COLUMNS} rows={items} rowKey={(it) => it.sku} />
      </Card>
    </section>
  );
}

export const OverviewSection = withErrorBoundary(OverviewSectionBase, 'OverviewSection');
export const CashiersSection = withErrorBoundary(CashiersSectionBase, 'CashiersSection');
export const IntegrationsSection = withErrorBoundary(IntegrationsSectionBase, 'IntegrationsSection');
export const CatalogSection = withErrorBoundary(CatalogSectionBase, 'CatalogSection');
