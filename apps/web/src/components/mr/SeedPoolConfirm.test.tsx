// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute } from '../../testing/brokerAccounts';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { alertText } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrCreateRunForm } = await import('./CreateRunForm');
const { resetDefaultCostMemo } = await import('../../defaultcost');
const { seededPoolCents } = await import('@st/core');
const { centsUsd } = await import('../../format');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let stub: FetchCalls;

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function inputByLabel(label: string): HTMLInputElement {
  const labelEl = Array.from(document.querySelectorAll('label')).find(
    (l) => (l.querySelector('span')?.textContent ?? '').includes(label),
  );
  if (!labelEl) throw new Error(`label containing [${label}] not found`);
  return labelEl.querySelector('input') as HTMLInputElement;
}

const byAria = (label: string) => document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
const confirmDialog = () => document.querySelector('[role="dialog"]');
const buttonIn = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;

async function click(btn: HTMLButtonElement) {
  await act(async () => {
    btn.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe('MrCreateRunForm: the seeded pool confirm', () => {
  let createRoute: { method: 'POST'; url: string; status: number; json: unknown };
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    resetDefaultCostMemo();
    createRoute = { method: 'POST', url: '/api/mr/runs', status: 201, json: { id: 7, poolCents: 55000 } };
    stub = installFetchStub([
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 } },
      accountsRoute([]),
      createRoute,
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  const fill = async (opts: { pool: string; cash: string; rows: { shares: string; price: string }[] }) => {
    await act(async () => {
      root.render(d(MrCreateRunForm, { onCreated: () => {}, onCancel: () => {} }));
    });
    for (let i = 0; i < opts.rows.length; i++) await click(buttonIn(document, '+ Add position'));
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), opts.pool);
      setInputValue(inputByLabel('Cash'), opts.cash);
      opts.rows.forEach((r, i) => {
        setInputValue(document.querySelectorAll<HTMLInputElement>('input[aria-label="Shares"]')[i]!, r.shares);
        setInputValue(document.querySelectorAll<HTMLInputElement>('input[aria-label="Buy price (USD)"]')[i]!, r.price);
        setInputValue(document.querySelectorAll<HTMLInputElement>('input[aria-label="Filled on"]')[i]!, '2026-11-02');
      });
    });
  };

  const rows = [{ shares: '5', price: '10.00' }];

  it('shows the pool, cash, cost and entered figures, and Create posts once', async () => {
    await fill({ pool: '10000', cash: '500', rows });
    await click(buttonIn(document, 'Create'));
    expect(stub.length).toBe(0);
    const dlg = confirmDialog()!;
    expect(dlg.textContent).toContain(
      'Pool will be set to $550.00 = cash $500.00 + holdings at cost $50.00 (you entered $10,000.00). Create the run?',
    );
    await click(buttonIn(dlg, 'Create'));
    expect(stub.length).toBe(1);
    expect(stub[0]!.url).toBe('/api/mr/runs');
    expect((stub[0]!.body as Record<string, unknown>).poolCents).toBe(1_000_000);
    expect(confirmDialog()).toBeNull();
    expect(document.body.textContent).toContain('Run #7 started');
  });

  it('Cancel posts nothing and keeps every field', async () => {
    await fill({ pool: '10000', cash: '500', rows });
    await click(buttonIn(document, 'Create'));
    await click(buttonIn(confirmDialog()!, 'Cancel'));
    expect(stub.length).toBe(0);
    expect(confirmDialog()).toBeNull();
    expect(inputByLabel('Ticker').value).toBe('QQQ');
    expect(inputByLabel('Pool').value).toBe('10000');
    expect(inputByLabel('Cash').value).toBe('500');
    expect(byAria('Shares').value).toBe('5');
    expect(byAria('Buy price (USD)').value).toBe('10.00');
    expect(byAria('Filled on').value).toBe('2026-11-02');
  });

  it('an entered pool equal to the seeded pool posts at once, with no confirm', async () => {
    await fill({ pool: '550', cash: '500', rows });
    await click(buttonIn(document, 'Create'));
    expect(confirmDialog()).toBeNull();
    expect(stub.length).toBe(1);
    expect((stub[0]!.body as Record<string, unknown>).poolCents).toBe(55_000);
  });

  it('a price in cents (four decimals can no longer be typed): the confirm shows the figure of seededPoolCents', async () => {
    await fill({ pool: '10000', cash: '1000', rows: [{ shares: '7', price: '12.35' }] });
    await click(buttonIn(document, 'Create'));
    const want = seededPoolCents({ cashCents: 100_000, buckets: [{ shares: 7, buyPrice: '12.35' }] });
    expect(confirmDialog()!.textContent).toContain(
      `Pool will be set to ${centsUsd(want.poolCents)} = cash $1,000.00 + holdings at cost ${centsUsd(want.costCents)} (you entered $10,000.00).`,
    );
  });

  it('cash only: the holdings at cost are $0.00', async () => {
    await fill({ pool: '10000', cash: '700', rows: [] });
    await click(buttonIn(document, 'Create'));
    expect(confirmDialog()!.textContent).toContain('Pool will be set to $700.00 = cash $700.00 + holdings at cost $0.00');
  });

  it('a seed with no holdings and $0 cash shows the worded seed error: no confirm, no post', async () => {
    await fill({ pool: '10000', cash: '0', rows: [] });
    await click(buttonIn(document, 'Create'));
    expect(alertText()).toBe('The seeded pool (cash plus holdings at cost) must be more than $0.00.');
    expect(confirmDialog()).toBeNull();
    expect(document.body.textContent).not.toContain('Pool will be set to');
    expect(stub.length).toBe(0);
  });

  it('a double submit posts once: the second call while one runs returns at once', async () => {
    await fill({ pool: '10000', cash: '500', rows });
    await click(buttonIn(document, 'Create'));
    const create = buttonIn(confirmDialog()!, 'Create');
    await act(async () => {
      create.click();
      create.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(stub.length).toBe(1);
  });

  it('a failed create frees the guard: the next press posts again', async () => {
    createRoute.status = 500;
    createRoute.json = { error: 'boom' };
    await fill({ pool: '10000', cash: '', rows: [] });
    await click(buttonIn(document, 'Create'));
    expect(stub.length).toBe(1);
    expect(document.body.textContent).not.toContain('Run #7 started');
    createRoute.status = 201;
    createRoute.json = { id: 7, poolCents: 1_000_000 };
    await click(buttonIn(document, 'Create'));
    expect(stub.length).toBe(2);
    expect(document.body.textContent).toContain('Run #7 started');
  });

  it('a create without a seed posts at once with no confirm', async () => {
    await fill({ pool: '10000', cash: '', rows: [] });
    await click(buttonIn(document, 'Create'));
    expect(confirmDialog()).toBeNull();
    expect(stub.length).toBe(1);
    expect((stub[0]!.body as Record<string, unknown>).seed).toBeUndefined();
  });
});
