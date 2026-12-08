// "Confirm all" and the end token: the accepted press carries the stop's token and day, a stop of the same cycle (the same seq, whatever its
// day) asks again (headed by the changed line), a stop of a higher seq is the next cycle's end, and an accepted press that fails keeps the first press's booked count in the summary beside the error.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbConfirmAllResult } from '../../api.ib.pending.types';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { CONFIRM_ALL_QUIET, IB_PENDING, IB_PENDING_CLOSED, IB_PENDING_EDITED } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');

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

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ENDS = { date: '2026-12-10', endsOn: '2026-12-10', seq: 2, book: CYCLE_ENDS_BODY.book, token: CYCLE_ENDS_BODY.token, leaves: [] };
const NEW_TOKEN = 'fedcba987654';
const STOPPED: IbConfirmAllResult = {
  confirmed: 1,
  refused: [],
  skippedDuplicates: 0,
  skippedUndated: 0,
  skippedLabel: 0,
  ...CONFIRM_ALL_QUIET,
  cycleEnds: ENDS as IbConfirmAllResult['cycleEnds'],
  resent: false,
  delivered: false,
};
const DONE: IbConfirmAllResult = { ...STOPPED, confirmed: 2, cycleEnds: null, resent: true, delivered: true };
const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: STOPPED as unknown };

describe('IbPendingRows Confirm all token', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const lines = () => [...byId('ibConfirmAllSummary')!.querySelectorAll('p, li')].map((e) => e.textContent);

  beforeEach(async () => {
    confirmAll.status = 200;
    confirmAll.json = STOPPED;
    calls = installFetchStub([confirmAll, { url: '/pending', json: [...IB_PENDING, IB_PENDING_CLOSED, IB_PENDING_EDITED] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days: [IB_DAY_FILLED], onChanged: () => {}, refreshKey: 0, renderDay })),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it("the accepted Confirm all sends the stop's token and date", async () => {
    await h.clickId('ibPendingConfirmAll');
    expect(calls[0]!.body).toEqual({});
    expect(byId('ibCycleEndChanged')).toBeNull();
    confirmAll.json = DONE;
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual({ acceptCycleEnd: CYCLE_ENDS_BODY.token, acceptCycleEndOn: '2026-12-10' });
  });

  it('a stop on the same date after the accepted press re-asks with the changed line; Accept sends the new token and the summary adds the presses', async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...STOPPED, cycleEnds: { ...ENDS, token: NEW_TOKEN, book: [] } };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(byId('ibCycleEnd')).not.toBeNull();
    expect(text('ibCycleEndChanged')).toBe(en('ib.cycleEnd.changed'));
    expect(byId('ibConfirmAllSummary')).toBeNull();

    confirmAll.json = DONE;
    await h.click('Accept');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ acceptCycleEnd: NEW_TOKEN, acceptCycleEndOn: '2026-12-10' });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 4 }), en('ib.assumed.resultResent')]);
  });

  it('a stop of the same cycle (the same seq) on a later date re-asks with the changed line: the end moved, it is not the next cycle', async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...STOPPED, cycleEnds: { ...ENDS, date: '2026-12-11', endsOn: '2026-12-11', token: NEW_TOKEN } };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(text('ibCycleEndChanged')).toBe(en('ib.cycleEnd.changed'));
    expect(byId('ibConfirmAllSummary')).toBeNull();
    confirmAll.json = DONE;
    await h.click('Accept');
    expect(calls[2]!.body).toEqual({ acceptCycleEnd: NEW_TOKEN, acceptCycleEndOn: '2026-12-11' });
  });

  it('a stop of a higher seq, even on the same date, is the next cycle\'s end: its stop line, no dialog', async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...STOPPED, cycleEnds: { ...ENDS, seq: 3, token: NEW_TOKEN } };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 2 }), 'Stopped at 2026-12-10: booking it ends cycle 3.']);
  });

  it('a stop on an earlier date after the accepted press re-asks too', async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...STOPPED, cycleEnds: { ...ENDS, date: '2026-12-09', endsOn: '2026-12-09', token: NEW_TOKEN } };
    await h.click('Accept');
    expect(text('ibCycleEndChanged')).toBe(en('ib.cycleEnd.changed'));
    confirmAll.json = DONE;
    await h.click('Accept');
    expect(calls[2]!.body).toEqual({ acceptCycleEnd: NEW_TOKEN, acceptCycleEndOn: '2026-12-09' });
  });

  it("m5: an accepted press that fails keeps the first press's booked count in the summary beside the error", async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()[0]).toBe(en('ib.confirmAll.booked', { n: 1 }));
    expect(text('ibPendingPanelError')).toContain(en('ib.confirmAll.maybeBooked'));
  });
});
