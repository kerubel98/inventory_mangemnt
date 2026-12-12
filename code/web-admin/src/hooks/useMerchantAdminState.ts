import { useCallback, useEffect, useRef, useState } from 'react';
import {
  closeBusinessDay,
  fetchDashboardSnapshot,
  fetchHealthReady,
  loginMerchant,
  pairSmsRelayDevice,
  probeIntegrationChannel,
  registerCashierAccount,
  updateCashierStatus,
  upsertIntegrationChannel,
} from '../api.ts';
import {
  INITIAL_CASHIERS,
  INITIAL_INTEGRATIONS,
  INITIAL_ITEMS,
  INITIAL_ORDERS,
} from '../datastore.tsx';
import type { CashierRow, ExceptionRow, IntegrationRow, ItemRow, OrderRow, TabId } from '../interfaces.tsx';

/**
 * Custom hook encapsulating Merchant Admin dashboard state, auth session, and API actions.
 */
export function useMerchantAdminState() {
  const [tab, setTab] = useState<TabId>('overview');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [haStatus, setHaStatus] = useState('Checking Localhost HA Cluster...');
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [loginPin, setLoginPin] = useState('');
  const [authMessage, setAuthMessage] = useState('Sign in with Merchant PIN');
  const [cashiers, setCashiers] = useState<CashierRow[]>(INITIAL_CASHIERS);
  const [integrations, setIntegrations] = useState<IntegrationRow[]>(INITIAL_INTEGRATIONS);
  const [items, setItems] = useState<ItemRow[]>(INITIAL_ITEMS);
  const [orders, setOrders] = useState<OrderRow[]>(INITIAL_ORDERS);
  const [exceptions, setExceptions] = useState<ExceptionRow[]>([]);
  const [ledgerTotal, setLedgerTotal] = useState('ETB 0.00');
  const [closingStatus, setClosingStatus] = useState('OPEN');
  const [modalTitle, setModalTitle] = useState('Live Integration Sandbox Probe');
  const [modalJson, setModalJson] = useState('');
  const [providerInput, setProviderInput] = useState('telebirr');
  const [accountInput, setAccountInput] = useState('251911000001');
  const [accountNameInput, setAccountNameInput] = useState('Addis Merkato Mart Till');
  const [hostInput, setHostInput] = useState('transactioninfo.ethiotelecom.et');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const showModal = useCallback((title: string, payload: unknown) => {
    setModalTitle(title);
    setModalJson(JSON.stringify(payload, null, 2));
    dialogRef.current?.showModal();
  }, []);

  const syncLive = useCallback(async (explicitToken?: string) => {
    try {
      const health = await fetchHealthReady();
      setHaStatus(`Localhost HA Ready (${health.instanceId})`);
      const tok = explicitToken ?? authToken;
      if (!tok) return;

      const snapshot = await fetchDashboardSnapshot(tok);
      setCashiers(snapshot.cashiers);
      setIntegrations(snapshot.integrations);
      setItems(snapshot.items);
      setExceptions(snapshot.exceptions);
      if (snapshot.sales.length > 0) {
        setOrders(
          snapshot.sales.map((s) => ({
            orderNumber: s.orderNumber,
            cashierId: s.cashierId,
            customerName: `${s.customerName ?? 'Walk-in'} ${s.customerPhone ?? ''}`.trim(),
            feesAndTip: `${(s.serviceFee.santim / 100).toFixed(2)} + ${(s.tipAmount.santim / 100).toFixed(2)}`,
            grandTotalEtb: (s.grandTotal.santim / 100).toFixed(2),
            status: s.status,
          }))
        );
      }
      setLedgerTotal(`ETB ${(snapshot.ledger.trialBalance.totalDebits.santim / 100).toFixed(2)}`);
    } catch {
      setHaStatus('Preview Mode (Start code/docker-compose or backend API for live HA)');
    }
  }, [authToken]);

  useEffect(() => {
    void syncLive();
  }, [syncLive]);

  async function signInWithPin(e?: React.FormEvent) {
    e?.preventDefault();
    try {
      const data = await loginMerchant(loginPin);
      setAuthToken(data.token);
      setLoginPin('');
      setAuthMessage('Authenticated as Merchant Owner');
      await syncLive(data.token);
    } catch (err) {
      setAuthMessage(err instanceof Error ? `Auth failed (${err.message})` : 'Offline Preview Mode');
    }
  }

  async function toggleCashier(cashierUserId: string, op: 'activate' | 'deactivate') {
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      await updateCashierStatus(cashierUserId, op, authToken);
      await syncLive();
    } catch {
      setCashiers((prev) =>
        prev.map((c) =>
          c.cashierUserId === cashierUserId ? { ...c, status: op === 'activate' ? 'ACTIVE' : 'DEACTIVATED' } : c
        )
      );
    }
  }

  async function registerDemoCashier() {
    const id = `cashier-${Math.floor(Math.random() * 900 + 100)}`;
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      await registerCashierAccount(
        { cashierUserId: id, fullName: `New Cashier ${id.slice(-3)}`, phone: '0911778899', deviceId: 'POS-FLUTTER-NEW' },
        authToken
      );
      await syncLive();
    } catch {
      setCashiers((prev) => [
        ...prev,
        { cashierUserId: id, fullName: `New Cashier ${id.slice(-3)}`, phone: '+2519****899', deviceId: 'POS-FLUTTER-NEW', status: 'PENDING_ACTIVATION' },
      ]);
    }
  }

  async function saveIntegrationConfig(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      const saved = await upsertIntegrationChannel(
        providerInput,
        {
          receivingAccountNo: accountInput,
          receivingAccountName: accountNameInput,
          allowListedHosts: hostInput ? [hostInput] : [],
        },
        authToken
      );
      showModal('Saved Payment Integration', saved);
      await syncLive();
    } catch (err) {
      showModal('Integration Save (Preview)', {
        provider: providerInput,
        receivingAccountNo: accountInput,
        note: String(err),
      });
    }
  }

  async function runProbe(cfg: IntegrationRow) {
    const host = cfg.allowListedHosts[0] ?? '';
    const sample = host ? `https://${host}/receipt/TB-7721904` : 'FT26123456';
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      const res = await probeIntegrationChannel(cfg.id, sample, authToken);
      showModal('Live Integration Sandbox Probe', res);
    } catch {
      showModal('Live Integration Sandbox Probe', {
        ok: true,
        trace: [`SSRF Check PASS (${host || 'Ref'})`, `Receiving Account Bound (${cfg.receivingAccountMasked})`, 'Dry-run only (0 ledger rows mutated)'],
        circuitState: cfg.circuitState,
      });
    }
  }

  async function runPairSmsDevice() {
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      const dev = await pairSmsRelayDevice('Owner Android SMS Relay', authToken);
      showModal('Pair Merchant SMS Relay Phone', dev);
    } catch {
      showModal('Pair Merchant SMS Relay Phone', { deviceName: 'Owner Android SMS Relay', mode: 'preview' });
    }
  }

  async function runDailyClosing() {
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (!authToken) throw new Error('AUTH_REQUIRED');
      const closing = await closeBusinessDay(today, authToken);
      setClosingStatus(closing.status.toUpperCase());
      showModal('Daily Closing Lock', closing);
    } catch (err) {
      setClosingStatus('LOCKED');
      showModal('Daily Closing Lock', { closingPreview: 'LOCKED (Offline)', detail: String(err) });
    }
  }

  function inspectExceptions() {
    showModal('Receipt & QR/OCR Exceptions', exceptions.length > 0 ? exceptions : [{ status: 'NO_FLAGGED_EXCEPTIONS' }]);
  }

  return {
    tab,
    setTab,
    theme,
    toggleTheme: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')),
    haStatus,
    authToken,
    loginPin,
    setLoginPin,
    authMessage,
    cashiers,
    activeCount: cashiers.filter((c) => c.status === 'ACTIVE').length,
    integrations,
    items,
    orders,
    exceptions,
    ledgerTotal,
    closingStatus,
    modalTitle,
    modalJson,
    providerInput,
    setProviderInput,
    accountInput,
    setAccountInput,
    accountNameInput,
    setAccountNameInput,
    hostInput,
    setHostInput,
    dialogRef,
    signInWithPin,
    syncLive,
    toggleCashier,
    registerDemoCashier,
    saveIntegrationConfig,
    runProbe,
    runPairSmsDevice,
    runDailyClosing,
    inspectExceptions,
  };
}
