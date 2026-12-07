// IbPendingRows: Confirm all as expected and its summary (booked, refused with reasons, three kinds of row left, the resend).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbAssumedDayDto } from '../../api.ib.types';
import type { IbConfirmAllResult } from '../../api.ib.pending.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { CONFIRM_ALL_QUIET, IB_PENDING, IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');
const { IbConfirmAllSummary } = await import('./IbConfirmAllSummary');
const { LangProvider } = await import('../../i18n');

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

const SETTLE_FIRST = lookup('en', 'ibErr.ib-settle-first');
const RESULT: IbConfirmAllResult = {
  confirmed: 2,
  refused: [{ id: 41, error: 'ib-settle-first' }],
  skippedDuplicates: 1,
  skippedUndated: 1,
  skippedLabel: 4,
  ...CONFIRM_ALL_QUIET,
  resent: true,
  delivered: true,
};
const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: RESULT as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, resent: false } as unknown };

describe('IbPendingRows confirm all', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let list: { json: unknown };
  let changed = 0;
  let gets = 0;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const lines = () => [...byId('ibConfirmAllSummary')!.querySelectorAll('p, li')].map((e) => e.textContent);

  beforeEach(async () => {
    confirmAll.status = 200;
    confirmAll.json = RESULT;
    list = { json: IB_PENDING };
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      confirmAll,
      confirm,
      {
        url: '/pending',
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days: [IB_DAY_FILLED], onChanged: () => (changed += 1), refreshKey: 0, renderDay })),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('has one button above the first group, worded "Confirm all as expected"', () => {
    const button = byId('ibPendingConfirmAll')!;
    expect(button.textContent).toBe('Confirm all as expected');
    expect(button.compareDocumentPosition(byId('day-2026-12-07')!) & 4).toBe(4);
    expect(document.querySelectorAll('[data-testid="ibPendingConfirmAll"]')).toHaveLength(1);
  });

  it('posts confirm-all and shows the five parts, the refused row worded from the list as it was, then reads again', async () => {
    list.json = IB_PENDING.filter((r) => r.id !== 42);
    const before = gets;
    await h.clickId('ibPendingConfirmAll');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/confirm-all', body: {} }]);
    expect(lines()).toEqual([
      'Booked: 2.',
      'Not booked:',
      `Buy 3 @ $60.00 on 2026-12-07: ${SETTLE_FIRST}`,
      'Left as possible duplicates: 1.',
      'Left without a date read from the screenshot: 1.',
      'Left because they are not "as expected": 4.',
      'The orders changed and were sent to Telegram.',
    ]);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(byId('ibPendingRow-42')).toBeNull();
  });

  it('shows the booked count even when it is zero, and a count of left rows only when it is above zero', async () => {
    confirmAll.json = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 2, skippedLabel: 0, ...CONFIRM_ALL_QUIET, resent: false };
    await h.clickId('ibPendingConfirmAll');
    expect(lines()).toEqual(['Booked: 0.', 'Left without a date read from the screenshot: 2.']);
    expect(byId('ibConfirmAllRefused')).toBeNull();
  });

  it('shows nothing but the booked count when nothing was left', async () => {
    confirmAll.json = { confirmed: 4, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, ...CONFIRM_ALL_QUIET, resent: false };
    await h.clickId('ibPendingConfirmAll');
    expect(lines()).toEqual(['Booked: 4.']);
  });

  it('describes a refused id that is not in the list as #id, and words an unknown code or a row that is no longer waiting', async () => {
    confirmAll.json = {
      confirmed: 0,
      refused: [
        { id: 99, error: 'fill-date-in-future' },
        { id: 42, error: 'weird-code' },
        { id: 44, error: 'ib-not-pending' },
      ],
      skippedDuplicates: 0,
      skippedUndated: 0,
      skippedLabel: 0,
      ...CONFIRM_ALL_QUIET,
      resent: false,
    };
    await h.clickId('ibPendingConfirmAll');
    expect([...byId('ibConfirmAllRefused')!.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      `#99: ${lookup('en', 'ibErr.fill-date-in-future')}`,
      'Buy 4 @ $60.00 on 2026-12-07: The request failed (weird-code).',
      `Sell 2 @ $64.00 on 2026-12-07: ${lookup('en', 'ibErr.ib-not-pending')}`,
    ]);
  });

  it('a not-expected row is still listed after confirm all, as it is not booked by it', async () => {
    confirmAll.json = { confirmed: 1, refused: [], skippedDuplicates: 1, skippedUndated: 1, skippedLabel: 3, ...CONFIRM_ALL_QUIET, resent: false };
    list.json = IB_PENDING.filter((r) => r.id !== 41);
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibPendingRow-41')).toBeNull();
    expect(byId('ibPendingRow-44')).not.toBeNull();
    expect(text('ibPendingLabel-44')).toBe('not expected');
    expect(byId('ibPendingRow-47')).not.toBeNull();
    expect(byId('ibPendingRow-48')).not.toBeNull();
  });

  it('on a failure in doubt it says some may have been booked, reads again and tells the page', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    const before = gets;
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibConfirmAllSummary')).toBeNull();
    expect(text('ibPendingPanelError')).toBe(
      'The server had a problem (boom). Try again; if it keeps failing, check the server log. Some of them may have been booked.',
    );
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(IB_PENDING.length);
  });

  it('a row action after the summary clears it, and a new Confirm all replaces the failure note of the last one', async () => {
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibConfirmAllSummary')).not.toBeNull();
    await h.clickId('ibPendingConfirm-44');
    expect(byId('ibConfirmAllSummary')).toBeNull();

    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibPendingPanelError')).not.toBeNull();
    confirmAll.status = 200;
    confirmAll.json = RESULT;
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibPendingPanelError')).toBeNull();
    expect(byId('ibConfirmAllSummary')).not.toBeNull();
  });
});

describe('IbConfirmAllSummary in two languages', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (lang: 'en' | 'ko') => {
    localStorage.setItem('st-lang', lang);
    await act(async () =>
      root.render(
        d(LangProvider, null, d(IbConfirmAllSummary, { result: RESULT, rows: [IB_PENDING_BY_LABEL['as-expected']] })),
      ),
    );
  };
  const lines = () => [...container.querySelectorAll('p, li')].map((e) => e.textContent);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('words the five parts from the catalogs of each language', async () => {
    for (const lang of ['en', 'ko'] as const) {
      await act(async () => root.render(null));
      await render(lang);
      const reason = lookup(lang, 'ibErr.ib-settle-first');
      const side = lookup(lang, 'orderSideBuy');
      const fill = lookup(lang, 'ib.pendingRows.fillLine', { side, shares: 3, price: '$60.00', date: '2026-12-07' });
      expect(lines()).toEqual([
        lookup(lang, 'ib.confirmAll.booked', { n: 2 }),
        lookup(lang, 'ib.confirmAll.refusedHead'),
        lookup(lang, 'ib.confirmAll.refusedRow', { fill, reason }),
        lookup(lang, 'ib.confirmAll.leftDuplicates', { n: 1 }),
        lookup(lang, 'ib.confirmAll.leftUndated', { n: 1 }),
        lookup(lang, 'ib.confirmAll.leftLabel', { n: 4 }),
        lookup(lang, 'ib.assumed.resultResent'),
      ]);
    }
    expect(lines()[0]).toBe(lookup('ko', 'ib.confirmAll.booked', { n: 2 }));
    expect(lines()[0]).not.toBe(lookup('en', 'ib.confirmAll.booked', { n: 2 }));
  });
});
