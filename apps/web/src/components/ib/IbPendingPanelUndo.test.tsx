// IbPendingPanel and the Undo of the newest settle: where it shows, what the page says after it, and the busy guard both ways.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { installFetchStub, restoreFetch, type FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { CONFIRM_ALL_QUIET, IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');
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

const LAST: IbLastSettleDto = { id: 12, how: 'manual', days: ['2026-12-06'], fills: 1, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/settles/12', status: 200, json: { days: ['2026-12-06'], fills: 1, resent: false } as unknown };
const del13 = { method: 'DELETE' as const, url: '/api/ib/runs/5/settles/13', status: 200, json: { days: ['2026-12-09'], fills: 2, resent: false } as unknown };
const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, ...CONFIRM_ALL_QUIET, resent: false } as unknown };
const settle = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, resent: false } as unknown };

describe('IbPendingPanel Undo', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;
  let calls: FetchCalls;

  // What the run reads as after the page reads it again (set by a test; a run read again keeps the same settle by default).
  let afterRead: IbLastSettleDto | null | undefined;
  const view = (last: IbLastSettleDto | null) =>
    d(
      LangProvider,
      null,
      d(IbPendingPanel, {
        runId: 5,
        detail: ibAssumedDetail([IB_DAY_FILLED], { lastSettle: last }),
        onChanged: () => {
          changed += 1;
          if (afterRead !== undefined) root.render(view(afterRead));
        },
      }),
    );
  const mount = async (last: IbLastSettleDto | null) => {
    await act(async () => root.render(view(last)));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const button = (id: string) => byId(id) as HTMLButtonElement;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    del.status = 200;
    del.json = { days: ['2026-12-06'], fills: 1, resent: false };
    changed = 0;
    afterRead = undefined;
    calls = installFetchStub([del, del13, confirmAll, confirm, settle, { url: '/pending', json: [IB_PENDING_BY_LABEL['as-expected']] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('shows the line above the days when the run has a settle record, and nothing otherwise', async () => {
    await mount(LAST);
    expect(byId('ibSettleUndoLine')).not.toBeNull();
    expect(byId('ibSettleUndoLine')!.compareDocumentPosition(byId('ibAssumedDay-2026-12-07')!) & 4).toBe(4);
    act(() => root.unmount());
    root = createRoot(container);
    await mount(null);
    expect(byId('ibSettleUndo')).toBeNull();
  });

  it('after the Undo says so, says the orders were sent only when they were, and has the page read the run again', async () => {
    await mount(LAST);
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect([...byId('ibUndoDone')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['The settle was undone.']);
    expect(changed).toBe(1);

    del.json = { days: ['2026-12-06'], fills: 1, resent: true, delivered: true };
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect([...byId('ibUndoDone')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'The settle was undone.',
      'The orders changed and were sent to Telegram.',
    ]);
  });

  it('while the Undo runs, no settle, row action or Confirm all can start', async () => {
    await mount(LAST);
    const hold = holdNext('DELETE', '/settles/');
    await h.clickId('ibSettleUndoButton');
    await act(async () => (byId('ibSettleUndoConfirm') as HTMLElement).click());
    await h.flush();
    expect(button('ibFilledAsAssumed').disabled).toBe(true);
    expect(button('ibEditAndBook-2026-12-07').disabled).toBe(true);
    expect(button('ibPendingConfirm-41').disabled).toBe(true);
    expect(button('ibPendingEdit-41').disabled).toBe(true);
    expect(button('ibPendingReject-41').disabled).toBe(true);
    expect(button('ibPendingConfirmAll').disabled).toBe(true);
    await act(async () => hold.release());
    await h.flush();
    expect(button('ibFilledAsAssumed').disabled).toBe(false);
    expect(button('ibPendingConfirmAll').disabled).toBe(false);
  });

  it('while a row action runs, the Undo cannot start', async () => {
    await mount(LAST);
    const hold = holdNext('POST', '/confirm');
    await act(async () => button('ibPendingConfirm-41').click());
    await h.flush();
    expect(button('ibSettleUndoButton').disabled).toBe(true);
    await act(async () => hold.release());
    await h.flush();
    expect(button('ibSettleUndoButton').disabled).toBe(false);
  });

  it('while a settle runs, the Undo cannot start', async () => {
    await mount(LAST);
    const hold = holdNext('POST', '/api/ib/runs/5/assumed');
    await h.clickId('ibFilledAsAssumed');
    await act(async () => h.button('Confirm', document.querySelector('[role="dialog"]')!).click());
    await h.flush();
    expect(button('ibSettleUndoButton').disabled).toBe(true);
    await act(async () => hold.release());
    await h.flush();
  });

  const undo = async () => {
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
  };
  const errorNote = () => byId('ibUndoError')?.textContent ?? null;

  it('a 404 that makes the settle go away: the error is on the page, the question is gone', async () => {
    del.status = 404;
    del.json = { error: 'not found' };
    afterRead = null;
    await mount(LAST);
    await undo();
    expect(errorNote()).toBe('The request failed (not found).');
    expect(h.dialogOpen()).toBe(false);
    expect(byId('ibSettleUndo')).toBeNull();
    expect(changed).toBe(1);
  });

  it('a 409 not-latest whose re-read brings a newer settle: the error is on the page, the question is closed and nothing is sent for the newer one', async () => {
    del.status = 409;
    del.json = { error: 'ib-settle-not-latest' };
    const newer: IbLastSettleDto = { ...LAST, id: 13, days: ['2026-12-09'], fills: 2 };
    afterRead = newer;
    await mount(LAST);
    await undo();
    expect(errorNote()).toBe('A newer settle exists. Reload the page.');
    expect(h.dialogOpen()).toBe(false);
    expect(byId('ibSettleUndoLine')!.textContent).toContain('2026-12-09 (2 fills)');
    expect([...calls].map((c) => c.url)).toEqual(['/api/ib/runs/5/settles/12']);

    del13.status = 200;
    await undo();
    expect([...calls].map((c) => c.url)).toEqual(['/api/ib/runs/5/settles/12', '/api/ib/runs/5/settles/13']);
    expect(errorNote()).toBeNull();
  });

  it('a books code is worded on the page', async () => {
    del.status = 422;
    del.json = { error: 'ib-undo-ends-cycle' };
    await mount(LAST);
    await undo();
    expect(errorNote()).toBe(
      'Undoing this settle would end the cycle: without its fills, the fills booked so far sell every share. Nothing was changed.',
    );
    expect(h.dialogOpen()).toBe(false);
  });

  it('the answer and the error are dropped when any other action of the panel starts', async () => {
    await mount(LAST);
    await undo();
    expect(byId('ibUndoDone')).not.toBeNull();
    await h.clickId('ibPendingConfirm-41');
    expect(byId('ibUndoDone')).toBeNull();

    del.status = 409;
    del.json = { error: 'ib-settle-not-latest' };
    await undo();
    expect(errorNote()).not.toBeNull();
    await h.clickId('ibPendingConfirmAll');
    expect(errorNote()).toBeNull();

    await undo();
    expect(errorNote()).not.toBeNull();
    await h.clickId('ibFilledAsAssumed');
    expect(errorNote()).not.toBeNull();
    await act(async () => h.button('Confirm', document.querySelector('[role="dialog"]')!).click());
    await h.flush();
    expect(errorNote()).toBeNull();
  });
});
