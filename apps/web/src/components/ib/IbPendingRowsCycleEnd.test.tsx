// IbPendingRows under the cycle lock and the cycle end: a row dated in an ended cycle has no Confirm, a confirm that would end the cycle asks
// first (409 `ib-cycle-ends`) and Accept repeats that very request with the flag, and Confirm all does the same when its answer says it stopped.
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
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { CONFIRM_ALL_QUIET, IB_PENDING, IB_PENDING_CLOSED, IB_PENDING_EDITED } from '../../testing/ibPending';
import { KEEP } from '../../testing/keepPrompt';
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
const confirm = { method: 'POST' as const, url: '/confirm', status: 409, json: CYCLE_ENDS_BODY as unknown };
const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: STOPPED as unknown };
const SEEN_41 = { seen: { label: 'as-expected', kind: 'main', marked: false } };

describe('IbPendingRows cycle end', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let list: { json: unknown };
  let changed = 0;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const lines = () => [...byId('ibConfirmAllSummary')!.querySelectorAll('p, li')].map((e) => e.textContent);

  beforeEach(async () => {
    confirm.status = 409;
    confirm.json = CYCLE_ENDS_BODY;
    confirmAll.status = 200;
    confirmAll.json = STOPPED;
    list = { json: [...IB_PENDING, IB_PENDING_CLOSED, IB_PENDING_EDITED] };
    changed = 0;
    calls = installFetchStub([
      confirmAll,
      confirm,
      { method: 'POST', url: '/reject', status: 204, json: undefined },
      {
        url: '/pending',
        get json() {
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

  it('a cycleClosed row has Edit and Reject, no Confirm, and the closed-cycle line instead of the Confirm all line', () => {
    expect(byId('ibPendingEdit-51')).not.toBeNull();
    expect(byId('ibPendingReject-51')).not.toBeNull();
    expect(byId('ibPendingConfirm-51')).toBeNull();
    expect(text('ibPendingCycleClosed-51')).toBe(en('ib.pendingRows.cycleClosed'));
    expect(byId('ibPendingNotInConfirmAll-51')).toBeNull();
    expect(byId('ibPendingConfirm-41')).not.toBeNull();
    expect(byId('ibPendingCycleClosed-41')).toBeNull();
  });

  it('a confirm that answers 409 ib-cycle-ends opens the dialog; Accept confirms again with acceptCycleEnd and the same seen', async () => {
    await h.clickId('ibPendingConfirm-41');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual(SEEN_41);
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(changed).toBe(0);

    confirm.status = 201;
    confirm.json = { fillId: 50, resent: true, delivered: true };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe('/api/ib/runs/5/pending/41/confirm');
    expect(calls[1]!.body).toEqual({ ...SEEN_41, acceptCycleEnd: CYCLE_ENDS_BODY.token });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(text('ibPendingResent')).toBe(en('ib.assumed.resultResent'));
    expect(changed).toBe(1);
  });

  it('Cancel at the warning books nothing, reads nothing again, and the next press asks again without the flag', async () => {
    await h.clickId('ibPendingConfirm-41');
    await h.click('Cancel', byId('ibCycleEnd')!);
    expect(calls).toHaveLength(1);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(changed).toBe(0);
    expect(byId('ibPendingError-41')).toBeNull();
    expect(byId('ibPendingPanelError')).toBeNull();

    await h.clickId('ibPendingConfirm-41');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual(SEEN_41);
    expect(byId('ibCycleEnd')).not.toBeNull();
  });

  it('the warning comes after the keep question, and Accept repeats the request with the choice made and the flag', async () => {
    await h.clickId('ibPendingConfirm-50');
    expect(calls).toHaveLength(0);
    await h.click(KEEP);
    expect(calls).toHaveLength(1);
    expect(byId('ibCycleEnd')).not.toBeNull();
    await h.click('Accept');
    const seen = { seen: { label: 'as-expected', kind: 'main', marked: false } };
    expect(calls[0]!.body).toEqual({ ...seen, keepImage: true });
    expect(calls[1]!.body).toEqual({ ...seen, keepImage: true, acceptCycleEnd: CYCLE_ENDS_BODY.token });
  });

  it('a 422 ib-cycle-end-blocked is worded with its days under the row', async () => {
    confirm.status = 422;
    confirm.json = CYCLE_END_BLOCKED_BODY;
    await h.clickId('ibPendingConfirm-41');
    expect(byId('ibCycleEnd')).toBeNull();
    expect(text('ibPendingError-41')).toBe(CYCLE_END_BLOCKED_TEXT);
    expect(calls).toHaveLength(1);
  });

  it('a 422 ib-cycle-closed on a confirm is worded under the row', async () => {
    confirm.status = 422;
    confirm.json = { error: 'ib-cycle-closed' };
    await h.clickId('ibPendingConfirm-41');
    expect(text('ibPendingError-41')).toBe(en('ibErr.ib-cycle-closed'));
  });

  it('Confirm all answering cycleEnds opens the dialog; Accept presses again with acceptCycleEnd and the summary adds the two presses', async () => {
    await h.clickId('ibPendingConfirmAll');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({});
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(byId('ibConfirmAllSummary')).toBeNull();
    expect(changed).toBe(0);

    confirmAll.json = DONE;
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual({ acceptCycleEnd: ENDS.token, acceptCycleEndOn: ENDS.date });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 3 }), en('ib.assumed.resultResent')]);
    expect(changed).toBe(1);
  });

  it.each([
    ['the stopped press failed and the accepted one was delivered', false, true, 'ib.assumed.resultResent'],
    ['the stopped press was delivered and the accepted one failed', true, false, 'ib.assumed.resultLogged'],
  ] as const)('Confirm all: %s, so the newest press that resent decides what the summary says', async (_name, firstDelivered, lastDelivered, key) => {
    confirmAll.json = { ...STOPPED, resent: true, delivered: firstDelivered };
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...DONE, resent: true, delivered: lastDelivered };
    await h.click('Accept');
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 3 }), en(key)]);
  });

  it('Confirm all: an accepted press that resent nothing leaves the stopped press\'s word', async () => {
    confirmAll.json = { ...STOPPED, resent: true, delivered: false };
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = { ...DONE, resent: false, delivered: false };
    await h.click('Accept');
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 3 }), en('ib.assumed.resultLogged')]);
  });

  it('Cancel at Confirm all leaves the summary of the press that stopped, with its stop line, and sends nothing more', async () => {
    await h.clickId('ibPendingConfirmAll');
    await h.click('Cancel', byId('ibCycleEnd')!);
    expect(calls).toHaveLength(1);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 1 }), 'Stopped at 2026-12-10: booking it ends cycle 2.']);
    expect(changed).toBe(1);
  });

  it('an accepted Confirm all that stops at a second cycle end shows the stop line of the second day and opens no dialog of its own', async () => {
    await h.clickId('ibPendingConfirmAll');
    expect(byId('ibCycleEnd')).not.toBeNull();
    confirmAll.json = { ...STOPPED, cycleEnds: { ...ENDS, date: '2026-12-11', endsOn: '2026-12-11', seq: 3 } };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual({ acceptCycleEnd: ENDS.token, acceptCycleEndOn: ENDS.date });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(lines()).toEqual([en('ib.confirmAll.booked', { n: 2 }), 'Stopped at 2026-12-11: booking it ends cycle 3.']);
    expect(changed).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it('Confirm all never carries the flag on a press of its own, after a stop that was accepted', async () => {
    await h.clickId('ibPendingConfirmAll');
    confirmAll.json = DONE;
    await h.click('Accept');
    confirmAll.json = STOPPED;
    await h.clickId('ibPendingConfirmAll');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({});
  });

  it('the summary words cycleEndBlocked and skippedClosedCycle', async () => {
    confirmAll.json = {
      ...DONE,
      cycleEnds: null,
      resent: false,
      confirmed: 0,
      skippedClosedCycle: 2,
      cycleEndBlocked: { date: '2026-12-09', days: [{ date: '2026-12-08', why: 'wait-close' }] },
    };
    await h.clickId('ibPendingConfirmAll');
    expect(lines()).toEqual([
      en('ib.confirmAll.booked', { n: 0 }),
      'Left because they are dated in a cycle that has ended: 2.',
      '2026-12-09 was not booked: it would end the cycle, but earlier days must be settled first.',
    ]);
  });
});
