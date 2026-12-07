// IbPendingRows: Edit, Confirm and Reject on one row, and what the page is told afterwards.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { IB_PENDING } from '../../testing/ibPending';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { DONT_KEEP } from '../../testing/keepPrompt';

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

const SETTLE_FIRST =
  'An earlier day is still running on assumed fills, and this change depends on it or does not fit it. Settle the assumed days on the Pending tab first, oldest first.';
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, resent: false } as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };

describe('IbPendingRows actions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let list: { json: unknown };
  let changed = 0;
  let gets = 0;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const rowCount = () => container.querySelectorAll('tbody tr').length;
  const without = (id: number) => IB_PENDING.filter((r) => r.id !== id);

  beforeEach(async () => {
    confirm.status = 201;
    confirm.json = { fillId: 50, resent: false };
    reject.status = 204;
    reject.json = undefined;
    put.status = 204;
    list = { json: IB_PENDING };
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      confirm,
      reject,
      put,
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

  it('Confirm posts to the row\'s route, re-reads the list and the page, and the row is gone', async () => {
    list.json = without(41);
    const before = gets;
    await h.clickId('ibPendingConfirm-41');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/41/confirm', body: { seen: { label: 'as-expected', kind: 'main', marked: false } } }]);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(byId('ibPendingRow-41')).toBeNull();
    expect(byId('ibPendingResent')).toBeNull();
  });

  it('Confirm sends what the page shows of the row: its label, the kind of its order, and whether it is marked', async () => {
    for (const id of [42, 44, 47]) await h.clickId(`ibPendingConfirm-${id}`);
    expect(calls.map((c) => [c.url.split('/').at(-2), c.body])).toEqual([
      ['42', { seen: { label: 'differs', kind: 'average', marked: false } }],
      ['44', { seen: { label: 'not-expected', kind: null, marked: false } }],
      ['47', { seen: { label: 'as-expected', kind: 'main', marked: true } }],
    ]);
  });

  it('says when the orders were sent again, and forgets it at the next action', async () => {
    confirm.json = { fillId: 50, resent: true, delivered: true };
    await h.clickId('ibPendingConfirm-41');
    expect(text('ibPendingResent')).toBe('The orders changed and were sent to Telegram.');
    confirm.json = { fillId: 51, resent: false };
    await h.clickId('ibPendingConfirm-42');
    expect(byId('ibPendingResent')).toBeNull();
    confirm.json = { fillId: 52, resent: true, delivered: true };
    await h.clickId('ibPendingConfirm-44');
    await h.clickId('ibPendingReject-45');
    await h.click(DONT_KEEP);
    expect(byId('ibPendingResent')).toBeNull();
  });

  it('words a refusal under the row, keeps the row, tells nobody and reads nothing again', async () => {
    confirm.status = 422;
    confirm.json = { error: 'ib-settle-first' };
    const before = gets;
    await h.clickId('ibPendingConfirm-44');
    expect(text('ibPendingError-44')).toBe(SETTLE_FIRST);
    expect(byId('ibPendingError-41')).toBeNull();
    expect(rowCount()).toBe(IB_PENDING.length);
    expect(gets).toBe(before);
    expect(changed).toBe(0);
    expect(btn('ibPendingConfirm-44').disabled).toBe(false);
    expect(byId('ibPendingPanelError')).toBeNull();
  });

  it('a later successful action clears the earlier row error', async () => {
    confirm.status = 422;
    confirm.json = { error: 'ib-settle-first' };
    await h.clickId('ibPendingConfirm-44');
    expect(byId('ibPendingError-44')).not.toBeNull();
    confirm.status = 201;
    confirm.json = { fillId: 50, resent: false };
    await h.clickId('ibPendingConfirm-44');
    expect(byId('ibPendingError-44')).toBeNull();
    expect(changed).toBe(1);
  });

  it('on a 409 the row is gone: the list is read again, the page too, and the panel says why', async () => {
    confirm.status = 409;
    confirm.json = { error: 'ib-not-pending' };
    list.json = without(41);
    const before = gets;
    await h.clickId('ibPendingConfirm-41');
    expect(gets).toBe(before + 1);
    expect(byId('ibPendingRow-41')).toBeNull();
    expect(text('ibPendingPanelError')).toBe('That screenshot fill was already confirmed or rejected.');
    expect(byId('ibPendingError-41')).toBeNull();
    expect(changed).toBe(1);
  });

  it('on a 409 ib-pending-changed the list and the page are read again and the panel says the row reads otherwise now', async () => {
    confirm.status = 409;
    confirm.json = { error: 'ib-pending-changed' };
    const before = gets;
    await h.clickId('ibPendingConfirm-41');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(text('ibPendingPanelError')).toBe('This fill no longer reads as the page showed it. The list was read again: look at it before you confirm.');
    expect(byId('ibPendingError-41')).toBeNull();
    expect(btn('ibPendingConfirm-41').disabled).toBe(false);
  });

  it('on any other failure it says so and reads the list and the page again, as the server may have booked', async () => {
    confirm.status = 500;
    confirm.json = { error: 'boom' };
    const before = gets;
    await h.clickId('ibPendingConfirm-41');
    expect(text('ibPendingPanelError')).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log.');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(rowCount()).toBe(IB_PENDING.length);

    goOffline('POST', '/confirm');
    await h.clickId('ibPendingConfirm-41');
    expect(text('ibPendingPanelError')).toBe('Could not reach the server. Check the connection and try again.');
    expect(changed).toBe(2);
  });

  it('Reject posts to the row\'s route, re-reads the list and tells the page', async () => {
    list.json = without(44);
    const before = gets;
    await h.clickId('ibPendingReject-44');
    await h.click(DONT_KEEP);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/44/reject', body: {} }]);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(byId('ibPendingRow-44')).toBeNull();
    expect(byId('ibPendingResent')).toBeNull();
  });

  it('a failed Reject is worded in the same way as a failed Confirm', async () => {
    reject.status = 422;
    reject.json = { error: 'ib-settle-first' };
    await h.clickId('ibPendingReject-44');
    await h.click(DONT_KEEP);
    expect(text('ibPendingError-44')).toBe(SETTLE_FIRST);
    expect(changed).toBe(0);
  });

  it('two clicks before the page has drawn the first send one request', async () => {
    const hold = holdNext('POST', '/confirm');
    const button = btn('ibPendingConfirm-41');
    await act(async () => {
      button.click();
      button.click();
    });
    hold.release();
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(changed).toBe(1);
  });

  it('while an action runs every other button and Confirm all are disabled', async () => {
    const hold = holdNext('POST', '/confirm');
    await act(async () => btn('ibPendingConfirm-41').click());
    await h.flush();
    for (const row of IB_PENDING) {
      for (const kind of ['Confirm', 'Reject', 'Edit']) expect(btn(`ibPending${kind}-${row.id}`).disabled).toBe(true);
    }
    expect(btn('ibPendingConfirmAll').disabled).toBe(true);
    await act(async () => hold.release());
    await h.flush();
    expect(btn('ibPendingConfirm-42').disabled).toBe(false);
    expect(btn('ibPendingConfirmAll').disabled).toBe(false);
    expect(btn('ibPendingConfirm-49').disabled).toBe(true);
  });

  it('Edit opens the dialog on the row, and a save re-reads the list and tells the page', async () => {
    await h.clickId('ibPendingEdit-42');
    expect(h.dialogOpen()).toBe(true);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Screenshot fill');
    expect(h.value('ibPendingSharesInput')).toBe('4');
    const before = gets;
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/pending/42');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('cancelling the edit changes nothing, and a saved edit clears that row\'s earlier error', async () => {
    await h.clickId('ibPendingEdit-42');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(calls).toHaveLength(0);
    expect(changed).toBe(0);

    confirm.status = 422;
    confirm.json = { error: 'ib-settle-first' };
    await h.clickId('ibPendingConfirm-42');
    expect(byId('ibPendingError-42')).not.toBeNull();
    await h.clickId('ibPendingEdit-42');
    await h.submit();
    expect(byId('ibPendingError-42')).toBeNull();
  });
});
