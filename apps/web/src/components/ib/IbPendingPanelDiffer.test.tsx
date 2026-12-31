// An answer whose `orders` is 'differ' (the orders sent today no longer match the books) shows `ib.assumed.resultDiffer` on every surface; the settings
// dialog says it, and a 'sent' one, in its own status line.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import { lookup } from '../../i18n/catalog';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL, ibTab, ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import { dayResult } from '../../testing/pendingReviewPage';
import { settingsModalHarness } from '../../testing/ibSettingsModal';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');
const { IbSettingsModal } = await import('./IbSettingsModal');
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

const DIFFER = 'The orders sent today no longer match the books. They stay as sent; changes apply from the next trading morning.';
const SENT = 'Today\'s orders are fixed now and went out to Telegram. If Telegram did not take them, the run page says so and offers "Resend to Telegram".';
const LAST: IbLastSettleDto = { id: 12, how: 'manual', days: ['2026-12-06'], fills: 1, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
const CHANGED = { orders: 'differ' };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], ...CHANGED } as unknown };
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/settles/12', status: 200, json: { days: ['2026-12-06'], fills: 1, ...CHANGED } as unknown };
const pressed = () => ({ days: [dayResult('2026-12-07', ['2026-12-07'], 'done', { booked: 1 })], ask: null, ...CHANGED });

describe('IbPendingPanel when the sent orders no longer match', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async () => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { lastSettle: LAST });
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => {} }))));
    await h.flush();
  };
  const lines = (id: string) => [...(byId(id)?.querySelectorAll('p') ?? [])].map((p) => p.textContent);
  const confirmChecked = async () => {
    await h.clickId('ibReviewConfirm');
    await h.clickId('confirmCheckedGo');
    await h.settle();
  };

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    resetIbTab();
    setIbTab([IB_DAY_FILLED], [IB_PENDING_BY_LABEL['as-expected']]);
    installFetchStub([put, del, ...ibTabRoutes]);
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

  it('an Edit and book, an Undo and a press of "Confirm checked" answered differ show ib.assumed.resultDiffer', async () => {
    await mount();
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(lines('ibAssumedResult')).toEqual([DIFFER]);
    expect(lines('ibAssumedResult')).not.toContain(SENT);

    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect(lines('ibUndoDone')).toEqual(['The settle was undone.', DIFFER]);

    ibTab.press.answers = [pressed()];
    await confirmChecked();
    expect(byId('ibPendingOrders')!.textContent).toBe(DIFFER);
  });
});

describe('IbSettingsModal and what the save did about the orders of today', () => {
  const modal = settingsModalHarness({ act, createRoot, createElement: React.createElement, IbSettingsModal, onSaved: () => {} });

  beforeEach(async () => {
    modal.start();
    await modal.mount();
  });

  afterEach(() => modal.stop());

  it('shows ib.settingsSavedDiffer for differ, and ib.settingsSaved with ib.assumed.resultSent for sent', async () => {
    modal.save.json = CHANGED;
    await modal.type('ibLadderRowsInput', '25');
    await modal.press('Save');
    expect(modal.statusText()).toBe('Settings saved. The orders sent today no longer match them and stay as sent. Splits, the accepted volatility range and the pool apply from the next cycle; the rest applies from the next trading morning.');
    modal.stop();
    modal.start();
    modal.save.json = { orders: 'sent' };
    await modal.mount();
    await modal.type('ibLadderRowsInput', '25');
    await modal.press('Save');
    expect(modal.statusText()).toBe(`${lookup('en', 'ib.settingsSaved')} ${SENT}`);
  });
});
