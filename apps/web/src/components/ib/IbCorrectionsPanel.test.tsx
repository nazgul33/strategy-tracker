// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IB_CORRECTIONS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const post = { method: 'POST' as const, url: '/corrections', status: 201, json: { id: 9 } as unknown };
const list = { url: '/corrections', status: 200, json: IB_CORRECTIONS as unknown };

describe('IbCorrectionsPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const rows = () => [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const mount = async () => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => (changed += 1) })),
    );
    await h.flush();
  };

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 9 };
    list.status = 200;
    list.json = IB_CORRECTIONS;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      post,
      {
        url: '/corrections',
        get status() {
          return list.status;
        },
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('words each kind of correction in the server order', () => {
    expect(rows()).toEqual([
      ['2026-12-05', 'Split', '2 for 1', 'SOXL 2 for 1'],
      ['2026-12-04', 'Shares and price fix', '190 shares at $30.43', 'matches the broker'],
      ['2026-12-03', 'Cash adjustment', '-$12.34', 'bank fee'],
      ['2026-12-02', 'Split check', 'No split', '—'],
    ]);
  });

  it('words a reverse split as 1 for 4 and a cash gain with a plus sign', async () => {
    list.json = [
      { ...IB_CORRECTIONS[0]!, id: 8, ratioNum: 1, ratioDen: 4 },
      { ...IB_CORRECTIONS[2]!, id: 7, amountCents: 5_000 },
    ];
    await mount();
    expect(rows().map((r) => r[2])).toEqual(['1 for 4', '+$50.00']);
  });

  it('has no edit or delete controls and says how to fix a wrong correction', () => {
    expect(container.querySelectorAll('tbody button')).toHaveLength(0);
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Cash adjustment', 'Split', 'Fix shares and price']);
    expect(container.textContent).toContain('Corrections cannot be edited or deleted. To fix a wrong one, add another.');
  });

  it('adds a cash adjustment, then reloads the list and reports the change', async () => {
    await h.clickId('ibCorrCash');
    expect(h.value('ibCashDateInput')).toBe('2026-12-09');
    await h.type('ibCashAmountInput', '-12.34');
    const before = gets;
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ kind: 'cash', effectiveOn: '2026-12-09', amountCents: -1234 });
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('opens the split dialog on today with no suggested ratio, and reloads after it', async () => {
    await h.clickId('ibCorrSplit');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Enter split ratio');
    expect(h.value('ibSplitDate')).toBe('2026-12-09');
    expect(h.value('ibSplitNum')).toBe('');
    expect(h.value('ibSplitDen')).toBe('');
    await h.type('ibSplitNum', '1');
    await h.type('ibSplitDen', '4');
    const before = gets;
    await h.submit();
    expect(calls[0]!.body).toEqual({ kind: 'split', effectiveOn: '2026-12-09', ratioNum: 1, ratioDen: 4 });
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('opens the shares-and-price dialog on today, and reloads after it', async () => {
    await h.clickId('ibCorrManual');
    expect(h.value('ibManualDate')).toBe('2026-12-09');
    await h.type('ibManualShares', '190');
    await h.type('ibManualAvg', '30.43');
    const before = gets;
    await h.submit();
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: '2026-12-09', shares: 190, avgPrice: '30.43' });
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('words a server refusal in the dialog and reports no change', async () => {
    post.status = 422;
    post.json = { error: 'ib-cycle-closed' };
    await h.clickId('ibCorrCash');
    await h.type('ibCashAmountInput', '5');
    await h.submit();
    expect(h.errorText()).toBe('This date belongs to a cycle that has already ended, so it cannot be changed.');
    expect(h.dialogOpen()).toBe(true);
    expect(changed).toBe(0);
  });

  it('does not report a change when a dialog is cancelled', async () => {
    await h.clickId('ibCorrSplit');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);
  });

  it('shows an empty note and keeps the buttons', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).toContain('No corrections.');
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelector('[data-testid="ibCorrCash"]')).not.toBeNull();
  });

  it('shows the error with Retry, and the rows come back after a retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    list.status = 200;
    list.json = IB_CORRECTIONS;
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(rows()).toHaveLength(4);
  });
});
