// "Logged but not delivered": every answer that says the orders changed (`resent`) and did not reach Telegram (`delivered` false) shows
// `ib.assumed.resultLogged` where `ib.assumed.resultResent` shows for a delivered one; the settings dialog says it in its own text.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { CONFIRM_ALL_QUIET, IB_PENDING_BY_LABEL } from '../../testing/ibPending';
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

const LOGGED = 'The orders changed; the new ones were logged but not delivered to Telegram.';
const SENT = 'The orders changed and were sent to Telegram.';
const LAST: IbLastSettleDto = { id: 12, how: 'manual', days: ['2026-12-06'], fills: 1, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
const NOT_DELIVERED = { resent: true, delivered: false };
const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], ...NOT_DELIVERED } as unknown };
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/settles/12', status: 200, json: { days: ['2026-12-06'], fills: 1, ...NOT_DELIVERED } as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, ...NOT_DELIVERED } as unknown };
const confirmAll = {
  method: 'POST' as const,
  url: '/pending/confirm-all',
  status: 200,
  json: { confirmed: 1, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, ...CONFIRM_ALL_QUIET, ...NOT_DELIVERED } as unknown,
};

describe('IbPendingPanel when the orders were logged but not delivered', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async () => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { lastSettle: LAST });
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => {} }))));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const lines = (id: string) => [...(byId(id)?.querySelectorAll('p') ?? [])].map((p) => p.textContent);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    post.json = { ...IB_SETTLE_RESULT, ...NOT_DELIVERED };
    installFetchStub([put, del, confirmAll, confirm, post, { url: '/pending', json: [IB_PENDING_BY_LABEL['as-expected']] }]);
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

  it('a settle, an Edit and book, an Undo, a confirm and a confirm-all answered resent and not delivered show ib.assumed.resultLogged', async () => {
    await mount();
    await h.clickId('ibFilledAsAssumed');
    await act(async () => h.button('Confirm', document.querySelector('[role="dialog"]')!).click());
    await h.flush();
    expect(lines('ibAssumedResult')).toContain(LOGGED);
    expect(lines('ibAssumedResult')).not.toContain(SENT);

    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(lines('ibAssumedResult')).toEqual([LOGGED]);

    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect(lines('ibUndoDone')).toEqual(['The settle was undone.', LOGGED]);

    await h.clickId('ibPendingConfirm-41');
    expect(byId('ibPendingResent')!.textContent).toBe(LOGGED);

    await h.clickId('ibPendingConfirmAll');
    expect(lines('ibConfirmAllSummary')).toContain(LOGGED);
  });

  it('a delivered answer still shows ib.assumed.resultResent', async () => {
    confirm.json = { fillId: 50, resent: true, delivered: true };
    await mount();
    await h.clickId('ibPendingConfirm-41');
    expect(byId('ibPendingResent')!.textContent).toBe(SENT);
    confirm.json = { fillId: 50, ...NOT_DELIVERED };
  });
});

describe('IbSettingsModal when the changed orders were logged but not delivered', () => {
  const modal = settingsModalHarness({ act, createRoot, createElement: React.createElement, IbSettingsModal, onSaved: () => {} });

  beforeEach(async () => {
    modal.start();
    await modal.mount();
  });

  afterEach(() => modal.stop());

  it('shows ib.settingsSavedLogged when resent and not delivered, and ib.settingsSavedResent when delivered', async () => {
    modal.save.json = NOT_DELIVERED;
    await modal.type('ibLadderRowsInput', '25');
    await modal.press('Save');
    expect(modal.statusText()).toBe('Settings saved. The changed orders were logged but not delivered to Telegram.');
    modal.stop();
    modal.start();
    modal.save.json = { resent: true, delivered: true };
    await modal.mount();
    await modal.type('ibLadderRowsInput', '25');
    await modal.press('Save');
    expect(modal.statusText()).toBe('Settings saved. The changed orders were sent to Telegram, replacing the earlier ones.');
  });
});

describe('IbSettingsModal tones', () => {
  const modal = settingsModalHarness({ act, createRoot, createElement: React.createElement, IbSettingsModal, onSaved: () => {} });

  beforeEach(async () => {
    modal.start();
    await modal.mount();
  });

  afterEach(() => modal.stop());

  it.each([
    [{ resent: false, delivered: false }, 'text-positive'],
    [{ resent: true, delivered: true }, 'text-positive'],
    [{ resent: true, delivered: false }, 'text-warning'],
  ])('the saved note of %j has the tone %s', async (answer, tone) => {
    modal.save.json = answer;
    await modal.type('ibLadderRowsInput', '25');
    await modal.press('Save');
    const note = document.querySelector('[role="status"]')!;
    expect(note.className).toContain(tone);
    expect(note.className).not.toContain(tone === 'text-warning' ? 'text-positive' : 'text-warning');
  });
});

describe('the Korean of every new key', () => {
  it.each([
    ['ib.assumed.resultLogged', '주문이 바뀌었습니다. 새 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.'],
    ['ib.settingsSavedLogged', '설정을 저장했습니다. 바뀐 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.'],
    ['ib.fetchRef.storedLogged', '프리마켓 가격을 저장했습니다. 주문 내용이 최종 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.'],
    ['ib.resendLogged', '기록했지만 텔레그램으로 전달하지 못했습니다 (#{id}).'],
  ])('%s', (key, ko) => {
    expect(lookup('ko', key)).toBe(ko);
  });
});
