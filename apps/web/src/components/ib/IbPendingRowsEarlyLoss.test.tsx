// IbPendingRows: a row Confirm that makes another day's early sale stop counting answers 409 `ib-early-sale-lost`; the early-loss step opens and
// "Save anyway" repeats that very request with `acceptEarlyLoss` (and the cycle-end token when one was accepted before).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { IB_PENDING } from '../../testing/ibPending';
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
const LOST = { error: 'ib-early-sale-lost', dates: ['2026-12-09', '2026-12-10'] };
const SEEN_41 = { seen: { label: 'as-expected', kind: 'main', marked: false } };
const confirm = { method: 'POST' as const, url: '/confirm', status: 409, json: LOST as unknown };

describe('IbPendingRows early loss', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;

  beforeEach(async () => {
    confirm.status = 409;
    confirm.json = LOST;
    changed = 0;
    calls = installFetchStub([confirm, { method: 'POST', url: '/reject', status: 204, json: undefined }, { url: '/pending', json: [...IB_PENDING] }]);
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

  it('a row Confirm answered ib-early-sale-lost shows the step; Save anyway sends acceptEarlyLoss', async () => {
    await h.clickId('ibPendingConfirm-41');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual(SEEN_41);
    expect(text('ibEarlyLoss')).toContain(en('ib.fill.earlyLost', { dates: '2026-12-09, 2026-12-10' }));
    expect(byId('ibPendingError-41')).toBeNull();
    expect(changed).toBe(0);

    confirm.status = 201;
    confirm.json = { fillId: 50, resent: true, delivered: true };
    await h.clickId('ibEarlyLossAccept');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe('/api/ib/runs/5/pending/41/confirm');
    expect(calls[1]!.body).toEqual({ ...SEEN_41, acceptEarlyLoss: true });
    expect(byId('ibEarlyLoss')).toBeNull();
    expect(text('ibPendingResent')).toBe(en('ib.assumed.resultResent'));
    expect(changed).toBe(1);
  });

  it('Cancel at the step sends nothing more, and the next press asks again without the flag', async () => {
    await h.clickId('ibPendingConfirm-41');
    await h.click('Cancel', byId('ibEarlyLoss')!);
    expect(calls).toHaveLength(1);
    expect(byId('ibEarlyLoss')).toBeNull();
    expect(byId('ibPendingError-41')).toBeNull();
    expect(changed).toBe(0);
    await h.clickId('ibPendingConfirm-41');
    expect(calls[1]!.body).toEqual(SEEN_41);
    expect(byId('ibEarlyLoss')).not.toBeNull();
  });

  it('after an accepted cycle end, Save anyway carries both the token and the flag', async () => {
    confirm.json = CYCLE_ENDS_BODY;
    await h.clickId('ibPendingConfirm-41');
    expect(byId('ibCycleEnd')).not.toBeNull();
    confirm.json = LOST;
    await h.click('Accept');
    expect(calls[1]!.body).toEqual({ ...SEEN_41, acceptCycleEnd: CYCLE_ENDS_BODY.token });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(byId('ibEarlyLoss')).not.toBeNull();

    confirm.status = 201;
    confirm.json = { fillId: 50, resent: false, delivered: false };
    await h.clickId('ibEarlyLossAccept');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ ...SEEN_41, acceptCycleEnd: CYCLE_ENDS_BODY.token, acceptEarlyLoss: true });
    expect(byId('ibEarlyLoss')).toBeNull();
    expect(changed).toBe(1);
  });

  it('Save anyway answered by a changed 409 ib-cycle-ends shows the warning with the changed line, and the early-loss step is gone from under it', async () => {
    confirm.json = CYCLE_ENDS_BODY;
    await h.clickId('ibPendingConfirm-41');
    confirm.json = LOST;
    await h.click('Accept');
    expect(byId('ibEarlyLoss')).not.toBeNull();

    confirm.json = { ...CYCLE_ENDS_BODY, token: 'fedcba987654' };
    await h.clickId('ibEarlyLossAccept');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ ...SEEN_41, acceptCycleEnd: CYCLE_ENDS_BODY.token, acceptEarlyLoss: true });
    expect(byId('ibCycleEnd')).not.toBeNull();
    expect(text('ibCycleEndChanged')).toBe(en('ib.cycleEnd.changed'));
    expect(byId('ibEarlyLoss')).toBeNull();
  });
});
