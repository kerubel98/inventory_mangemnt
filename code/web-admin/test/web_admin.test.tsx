import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { apiFetch } from '../src/api.ts';
import { ComponentErrorBoundary, DataTable, KpiCard, withErrorBoundary } from '../src/components/index.ts';

describe('EIMPS Web Admin ErrorBoundary & API Auth Guard Tests', () => {
  it('AUD-CODE-011: apiFetch rejects unauthenticated calls on protected endpoints and allows /health probes', async () => {
    await assert.rejects(() => apiFetch('/api/v1/sales'), /AUTH_REQUIRED/);

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: 'ready', instanceId: 'api-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    try {
      const health = await apiFetch<{ instanceId: string }>('/health/ready');
      assert.equal(health.instanceId, 'api-1');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('AUD-CODE-011: ComponentErrorBoundary isolates render faults, renders Retry Render, and recovers cleanly', () => {
    const derived = ComponentErrorBoundary.getDerivedStateFromError(new Error('Corrupt chart value'));
    assert.equal(derived.hasError, true);
    assert.equal(derived.message, 'Corrupt chart value');

    const boundary = new ComponentErrorBoundary({
      componentName: 'RevenuePanel',
      children: <span>Healthy Content</span>,
    });
    assert.match(renderToStaticMarkup(<>{boundary.render()}</>), /Healthy Content/);

    boundary.state = derived;
    const fallbackHtml = renderToStaticMarkup(<>{boundary.render()}</>);
    assert.match(fallbackHtml, /Component Fault Isolated/);
    assert.match(fallbackHtml, /RevenuePanel/);
    assert.match(fallbackHtml, /Corrupt chart value/);
    assert.match(fallbackHtml, /Retry Render/);
  });

  it('AUD-CODE-011: withErrorBoundary wraps KpiCard & DataTable cleanly inside design system markup', () => {
    assert.equal(KpiCard.displayName, 'WithErrorBoundary(KpiCard)');

    function SamplePanel() {
      return <div>OK</div>;
    }
    const Bounded = withErrorBoundary(SamplePanel, 'SamplePanel');
    assert.equal(Bounded.displayName, 'WithErrorBoundary(SamplePanel)');

    const kpiHtml = renderToStaticMarkup(
      <KpiCard label="Two-Way Ledger" value="ETB 552.00" badgeText="Debits == Credits" badgeTone="mint" cardTone="warm" />
    );
    assert.match(kpiHtml, /Two-Way Ledger/);
    assert.match(kpiHtml, /ETB 552\.00/);

    const tableHtml = renderToStaticMarkup(
      <DataTable
        ariaLabel="Sample table"
        columns={[{ key: 'sku', header: 'SKU', isRowHeader: true, isMoney: true, render: (r: { sku: string }) => r.sku }]}
        rows={[{ sku: 'COF-YIRG-500' }]}
        rowKey={(r) => r.sku}
      />
    );
    assert.match(tableHtml, /COF-YIRG-500/);
  });
});
