import type { FormEvent } from 'react';
import type { TabId } from '../../interfaces.tsx';
import { withErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { Badge, Button } from '../ui/Primitives.tsx';

const NAV_ITEMS: ReadonlyArray<readonly [TabId, string]> = [
  ['overview', 'Overview & Audit'],
  ['cashiers', 'Cashier Activation'],
  ['integrations', 'Payment Integrations'],
  ['catalog', 'Catalog & Two-Way Ledger'],
];

function AdminSidebarBase({
  activeTab,
  onSelectTab,
}: {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}) {
  return (
    <aside className="sidebar" aria-label="Merchant Navigation">
      <div className="brand">
        EIMPS Ledger
        <small>MERCHANT ADMIN · UTC+3</small>
      </div>
      <nav aria-label="Sections">
        {NAV_ITEMS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="nav-btn"
            aria-selected={activeTab === id}
            onClick={() => onSelectTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div style={{ marginBlockStart: 'auto', fontSize: '0.75rem', opacity: 0.85 }}>
        Store: Addis Merkato Mart<br />
        TIN: 0049182731 · Code: ADDIS01
      </div>
    </aside>
  );
}

function AdminTopbarBase({
  haStatus,
  authToken,
  loginPin,
  onPinChange,
  onSignIn,
  authMessage,
  exceptionCount,
  onInspectExceptions,
  theme,
  onToggleTheme,
  onSyncLive,
  closingStatus,
  onCloseDay,
}: {
  haStatus: string;
  authToken: string | null;
  loginPin: string;
  onPinChange: (pin: string) => void;
  onSignIn: (e?: FormEvent) => void;
  authMessage: string;
  exceptionCount: number;
  onInspectExceptions: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSyncLive: () => void;
  closingStatus: string;
  onCloseDay: () => void;
}) {
  return (
    <header className="topbar">
      <div>
        <strong style={{ fontSize: '1.05rem' }}>EIMPS Merchant Admin</strong>
        <div className="ha-pill">
          <span aria-hidden="true">●</span>
          <span>{haStatus}</span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
        {!authToken ? (
          <form onSubmit={onSignIn} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <input
              type="password"
              value={loginPin}
              onChange={(e) => onPinChange(e.target.value)}
              placeholder="Merchant PIN"
              aria-label="Merchant PIN"
              style={{ padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid var(--border-subtle)', width: '7.5rem' }}
            />
            <Button variant="sky" type="submit">
              Sign In
            </Button>
          </form>
        ) : (
          <Badge tone="mint">{authMessage}</Badge>
        )}
        <Button onClick={onInspectExceptions}>Exceptions ({exceptionCount})</Button>
        <Button onClick={onToggleTheme}>Theme: {theme === 'light' ? 'Light' : 'Dark'}</Button>
        <Button variant="sky" onClick={onSyncLive}>
          Sync Live API
        </Button>
        <Button variant="charcoal" onClick={onCloseDay}>
          Close Day ({closingStatus})
        </Button>
      </div>
    </header>
  );
}

export const AdminSidebar = withErrorBoundary(AdminSidebarBase, 'AdminSidebar');
export const AdminTopbar = withErrorBoundary(AdminTopbarBase, 'AdminTopbar');
