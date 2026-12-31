// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { IB_LOG, ibLog, ibPlan } from '../../testing/ib';
import { IB_CHECK_DIFF, IB_CHECK_SAME, IB_LATER_SPLIT } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbLogEntry } = await import('./IbLogEntry');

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

const check = { url: '/log/21/check', status: 200, json: IB_CHECK_SAME as unknown };

describe('IbLogEntry', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let urls: string[];

  const mount = async (entry = IB_LOG) => {
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbLogEntry, { runId: 5, entry })));
    await h.flush();
  };
  const tableRows = (id: string) => [...elementByTestId(id).querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const text = (id: string) => elementByTestId(id).textContent ?? '';

  beforeEach(async () => {
    check.status = 200;
    check.json = IB_CHECK_SAME;
    urls = [];
    installFetchStub([check]);
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return stub(input, init);
    }) as typeof fetch;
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

  it('shows the logged state in a compact list', () => {
    const state = text('ibLogState');
    for (const part of ['Cycle1', 'ModeFirst half', 'T1.000', 'Star %18%', 'Star price$71.81', 'Average price$60.86', 'Shares8', 'Cash$5,131.20', 'Unit$500.00', 'Reference price$60.00 (pre-market price)', 'Last close$60.00']) {
      expect(state.replace(/\s+/g, '')).toContain(part.replace(/\s+/g, ''));
    }
  });

  it('shows the logged orders, their explanation, the check button of a checkable entry, and no check yet', () => {
    expect(tableRows('ibLogOrders')).toHaveLength(7);
    expect(tableRows('ibLogOrders')[0]).toEqual(['Buy', 'Limit on close (LOC)', '3', '$71.80', 'Main buy', '']);
    expect(container.querySelectorAll('[data-testid="ibExplain"] li')).toHaveLength(12);
    expect(container.querySelector('[data-testid="ibCheckResult"]')).toBeNull();
    expect(urls).toHaveLength(0);
    expect(container.querySelector('[data-testid="ibLogCheck"]')!.textContent).toBe('Check against current books');
    expect(container.querySelector('[data-testid="ibLogNotCheckable"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibLogLaterSplits"]')).toBeNull();
  });

  it('words a day with no orders, and the provisional mark and the warnings of the state', async () => {
    await mount(
      ibLog({
        kind: 'skipped',
        orders: [],
        explain: [],
        state: { ...IB_LOG.state, provisional: true, warnings: ['no-cash'], blocked: 'no-funds' },
      }),
    );
    expect(container.textContent).toContain('No orders were logged for this day.');
    expect(container.textContent).toContain('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent to Telegram by themselves; after that, the orders shown here change and "Resend to Telegram" sends them.');
    expect(container.textContent).toContain('There is not enough cash for one share, so no buy orders are placed today.');
    expect(container.querySelector('[data-testid="ibExplain"]')).toBeNull();
  });

  const ASSUMED = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 4, avgBefore: '1217200', shares: 8, avg: '608600' };
  const lines = (id: string) => [...elementByTestId(id).querySelectorAll('p')].map((p) => p.textContent);

  it('a row computed on an assumed split says so, one line per split, oldest first', async () => {
    const owner = { ...ASSUMED, effectiveOn: '2026-12-03', ratioNum: 1, ratioDen: 4, source: 'owner' as const, sharesBefore: 0, avgBefore: null, shares: 0, avg: null };
    await mount(ibLog({ state: { ...IB_LOG.state, assumedSplits: [ASSUMED, owner] } }));
    expect(lines('ibLogAssumedSplits')).toEqual([
      'A 1-for-4 split on 2026-12-03 was entered by hand. Until you answer, the run assumes it; it holds no shares.',
      'The price provider reports a 2-for-1 split on 2026-12-08. Until you answer, the run assumes it: 8 shares at $60.86, was 4 at $121.72.',
    ]);
  });

  it('a row with no assumed split, or logged before splits were assumed, renders as before', async () => {
    const before = text('ibLogEntry');
    expect(container.querySelector('[data-testid="ibLogAssumedSplits"]')).toBeNull();
    const { assumedSplits: _dropped, ...old } = IB_LOG.state;
    await mount(ibLog({ state: old }));
    expect(container.querySelector('[data-testid="ibLogAssumedSplits"]')).toBeNull();
    expect(text('ibLogEntry')).toBe(before);
  });

  it('the check lists the splits the plan now assumes under its orders', async () => {
    check.json = { ...IB_CHECK_DIFF, now: { ...IB_CHECK_DIFF.now, assumedSplits: [ASSUMED] } };
    await h.clickId('ibLogCheck');
    expect(lines('ibCheckNowAssumedSplits')).toEqual([
      'The price provider reports a 2-for-1 split on 2026-12-08. Until you answer, the run assumes it: 8 shares at $60.86, was 4 at $121.72.',
    ]);
    check.json = IB_CHECK_DIFF;
    await h.clickId('ibLogCheck');
    expect(container.querySelector('[data-testid="ibCheckNowAssumedSplits"]')).toBeNull();
  });

  it('an entry that is not checkable shows the note and no button', async () => {
    await mount(ibLog({ checkable: false }));
    expect(text('ibLogNotCheckable')).toBe('This row belongs to an earlier cycle or a closed run and cannot be re-checked.');
    expect(container.querySelector('[data-testid="ibLogCheck"]')).toBeNull();
    expect(urls).toHaveLength(0);
  });

  it('an entry with a later split shows the remark', async () => {
    await mount(ibLog({ checkable: false, laterSplits: [{ effectiveOn: '2027-03-01', ratioNum: 1, ratioDen: 4 }, IB_LATER_SPLIT] }));
    expect([...elementByTestId('ibLogLaterSplits').querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'The stock split 2-for-1 on 2026-12-05, after this cycle. Prices and share counts here are as they were then.',
      'The stock split 1-for-4 on 2027-03-01, after this cycle. Prices and share counts here are as they were then.',
    ]);
  });

  it('an entry that stopped being checkable after the log was loaded gets the note in place of the button, and no repeated refusal', async () => {
    check.status = 409;
    check.json = { error: 'ib-log-not-checkable' };
    await h.clickId('ibLogCheck');
    expect(text('ibLogNotCheckable')).toBe('This row belongs to an earlier cycle or a closed run and cannot be re-checked.');
    expect(container.querySelector('[data-testid="ibLogCheck"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibCheckResult"]')).toBeNull();
    expect(urls.filter((u) => u.endsWith('/check'))).toHaveLength(1);
  });

  it('another entry put in its place starts fresh: its button, no refusal, no earlier result', async () => {
    check.status = 409;
    check.json = { error: 'ib-log-not-checkable' };
    await h.clickId('ibLogCheck');
    expect(container.querySelector('[data-testid="ibLogCheck"]')).toBeNull();
    await act(async () => root.render(d(IbLogEntry, { runId: 5, entry: ibLog({ id: 22 }) })));
    await h.flush();
    expect(container.querySelector('[data-testid="ibLogCheck"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ibLogNotCheckable"]')).toBeNull();
    check.url = '/log/22/check';
    check.status = 200;
    check.json = IB_CHECK_SAME;
    await h.clickId('ibLogCheck');
    expect(container.querySelector('[data-testid="ibCheckResult"]')).not.toBeNull();
    await act(async () => root.render(d(IbLogEntry, { runId: 5, entry: ibLog({ id: 23 }) })));
    await h.flush();
    expect(container.querySelector('[data-testid="ibCheckResult"]')).toBeNull();
    check.url = '/log/21/check';
  });

  it('says "no difference" when the check finds none', async () => {
    await h.clickId('ibLogCheck');
    expect(urls.at(-1)).toBe('/api/ib/runs/5/log/21/check');
    expect(text('ibCheckResult')).toBe('No difference: the books now give the same plan.');
    expect(container.querySelector('[data-testid="ibCheckFields"]')).toBeNull();
  });

  it('shows the fields that differ, worded and formatted, and the orders now', async () => {
    check.json = IB_CHECK_DIFF;
    await h.clickId('ibLogCheck');
    expect(tableRows('ibCheckFields')).toEqual([
      ['Day', 'First half', 'Second half'],
      ['Normal or reverse mode', 'Normal mode', 'Reverse mode'],
      ['Cash', '$5,131.20', '$5,120.00'],
      ['Star price', '$71.81', '—'],
      ['Reference price', '$60.00', '$61.00'],
    ]);
    expect(container.textContent).not.toContain('No difference');
    expect(tableRows('ibCheckNow')).toEqual([['Buy', 'Limit on close (LOC)', '9', '$71.99', 'Main buy', '']]);
  });

  it('the logged orders show once: in the entry, not again in the comparison', async () => {
    check.json = IB_CHECK_DIFF;
    await h.clickId('ibLogCheck');
    expect(tableRows('ibLogOrders')).toHaveLength(7);
    expect(container.querySelector('[data-testid="ibCheckLogged"]')).toBeNull();
    expect([...container.querySelectorAll('h4')].filter((h4) => h4.textContent === 'Logged orders')).toHaveLength(1);
  });

  it('words a reverse day with the day number of each side', async () => {
    check.json = {
      ...IB_CHECK_DIFF,
      fields: [{ field: 'kind', logged: 'reverse', now: 'reverse' }],
      ordersChanged: false,
      now: ibPlan({ kind: 'reverse', reverseDay: 3 }),
    };
    await mount(ibLog({ state: { ...IB_LOG.state, kind: 'reverse', reverseDay: 2 } }));
    await h.clickId('ibLogCheck');
    expect(tableRows('ibCheckFields')).toEqual([['Day', 'Reverse day 2', 'Reverse day 3']]);
    expect(container.querySelector('[data-testid="ibCheckNow"]')).toBeNull();
  });

  it('shows the field table alone when only the numbers moved, and the orders alone when only the orders changed', async () => {
    check.json = { ...IB_CHECK_DIFF, ordersChanged: false };
    await h.clickId('ibLogCheck');
    expect(container.querySelector('[data-testid="ibCheckFields"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ibCheckNow"]')).toBeNull();
    check.json = { ...IB_CHECK_DIFF, fields: [] };
    await h.clickId('ibLogCheck');
    expect(container.querySelector('[data-testid="ibCheckFields"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibCheckNow"]')).not.toBeNull();
    expect(container.textContent).not.toContain('No difference');
  });

  it('words a failed check and lets it be tried again', async () => {
    check.status = 422;
    check.json = { error: 'ib-too-large' };
    await h.clickId('ibLogCheck');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('This entry is too large for the books. Check the amounts.');
    expect(container.querySelector('[data-testid="ibCheckResult"]')).toBeNull();
    check.status = 200;
    check.json = IB_CHECK_SAME;
    await h.clickId('ibLogCheck');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibCheckResult"]')).not.toBeNull();
  });

  it('an orders slot stands in place of the logged orders, and children come after it', async () => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbLogEntry, { runId: 5, entry: IB_LOG, orders: d('p', { 'data-testid': 'slotOrders' }, 'slot orders') }, d('p', { 'data-testid': 'slotChild' }, 'child'))),
    );
    await h.flush();
    expect(container.querySelector('[data-testid="ibLogOrders"]')).toBeNull();
    expect(container.textContent).not.toContain('Logged orders');
    const orders = elementByTestId('slotOrders');
    const child = elementByTestId('slotChild');
    expect(orders.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-testid="ibExplain"]')).not.toBeNull();
  });

  it('with an orders slot the logged orders are not in the entry, so the comparison shows them', async () => {
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbLogEntry, { runId: 5, entry: IB_LOG, orders: d('p', null, 'slot orders') })));
    await h.flush();
    check.json = IB_CHECK_DIFF;
    await h.clickId('ibLogCheck');
    expect(tableRows('ibCheckLogged')).toHaveLength(7);
    expect(tableRows('ibCheckNow')).toHaveLength(1);
  });

  it('a notice row of the current cycle has no check and no not-checkable note; a sent row keeps its check', async () => {
    for (const kind of ['changed', 'cancelled'] as const) {
      // As the server answers it: not checkable, with no orders.
      await mount(ibLog({ kind, checkable: false, orders: [], explain: [] }));
      expect(container.querySelector('[data-testid="ibLogEntry"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="ibLogCheck"]')).toBeNull();
      expect(container.querySelector('[data-testid="ibLogNotCheckable"]')).toBeNull();
    }
    await mount(ibLog({ kind: 'morning' }));
    expect(container.querySelector('[data-testid="ibLogCheck"]')).not.toBeNull();
  });

  it('a notice row shows no orders at all; a sent row and a skipped row show their logged orders as before', async () => {
    for (const kind of ['changed', 'cancelled'] as const) {
      await mount(ibLog({ kind, checkable: false, orders: [], explain: [] }));
      expect(container.textContent).not.toContain('Logged orders');
      expect(container.textContent).not.toContain('No orders were logged for this day.');
    }
    await mount(ibLog({ kind: 'morning' }));
    expect(container.textContent).toContain('Logged orders');
    expect(container.querySelector('[data-testid="ibLogOrders"]')).not.toBeNull();
    await mount(ibLog({ kind: 'skipped', orders: [] }));
    expect(container.textContent).toContain('Logged orders');
    expect(container.textContent).toContain('No orders were logged for this day.');
  });
});
