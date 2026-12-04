// IbPendingPanel and the Undo of the newest settle: where it shows, what the page says after it, and the busy guard both ways.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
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
const settle = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, resent: false } as unknown };

describe('IbPendingPanel Undo', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;

  const mount = async (last: IbLastSettleDto | null) => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { lastSettle: last });
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => (changed += 1) }))));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const button = (id: string) => byId(id) as HTMLButtonElement;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    del.status = 200;
    del.json = { days: ['2026-12-06'], fills: 1, resent: false };
    changed = 0;
    installFetchStub([del, confirm, settle, { url: '/pending', json: [IB_PENDING_BY_LABEL['as-expected']] }]);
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

    del.json = { days: ['2026-12-06'], fills: 1, resent: true };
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
});
