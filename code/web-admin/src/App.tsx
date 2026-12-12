import {
  AdminSidebar,
  AdminTopbar,
  CashiersSection,
  CatalogSection,
  IntegrationsSection,
  JsonModal,
  OverviewSection,
} from './components/index.ts';
import { useMerchantAdminState } from './hooks/useMerchantAdminState.ts';

export function App() {
  const admin = useMerchantAdminState();

  return (
    <div className="shell">
      <AdminSidebar activeTab={admin.tab} onSelectTab={admin.setTab} />

      <AdminTopbar
        haStatus={admin.haStatus}
        authToken={admin.authToken}
        loginPin={admin.loginPin}
        onPinChange={admin.setLoginPin}
        onSignIn={(e) => void admin.signInWithPin(e)}
        authMessage={admin.authMessage}
        exceptionCount={admin.exceptions.length}
        onInspectExceptions={admin.inspectExceptions}
        theme={admin.theme}
        onToggleTheme={admin.toggleTheme}
        onSyncLive={() => void admin.syncLive()}
        closingStatus={admin.closingStatus}
        onCloseDay={() => void admin.runDailyClosing()}
      />

      <main className="main">
        {admin.tab === 'overview' && (
          <OverviewSection
            activeCount={admin.activeCount}
            totalCashiers={admin.cashiers.length}
            ledgerTotal={admin.ledgerTotal}
            orders={admin.orders}
          />
        )}

        {admin.tab === 'cashiers' && (
          <CashiersSection
            cashiers={admin.cashiers}
            onRegisterDemo={() => void admin.registerDemoCashier()}
            onToggleCashier={(id, op) => void admin.toggleCashier(id, op)}
          />
        )}

        {admin.tab === 'integrations' && (
          <IntegrationsSection
            integrations={admin.integrations}
            providerInput={admin.providerInput}
            onProviderChange={admin.setProviderInput}
            accountInput={admin.accountInput}
            onAccountChange={admin.setAccountInput}
            accountNameInput={admin.accountNameInput}
            onAccountNameChange={admin.setAccountNameInput}
            hostInput={admin.hostInput}
            onHostChange={admin.setHostInput}
            onSaveConfig={(e) => void admin.saveIntegrationConfig(e)}
            onPairSmsDevice={() => void admin.runPairSmsDevice()}
            onProbe={(cfg) => void admin.runProbe(cfg)}
          />
        )}

        {admin.tab === 'catalog' && <CatalogSection items={admin.items} />}
      </main>

      <JsonModal
        dialogRef={admin.dialogRef}
        title={admin.modalTitle}
        json={admin.modalJson}
        onClose={() => admin.dialogRef.current?.close()}
      />
    </div>
  );
}
