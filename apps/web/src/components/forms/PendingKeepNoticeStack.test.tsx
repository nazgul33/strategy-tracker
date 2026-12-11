import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import type { Route } from '../../testing/pendingKeepKit';

if (!globalThis.IS_REACT_ACT_ENVIRONMENT) globalThis.IS_REACT_ACT_ENVIRONMENT = true;
GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingTable } = await import('./PendingTable');
const { lookup } = await import('../../i18n/catalog');
const { useT } = await import('../../i18n');
const { installFetchStub, restoreFetch } = await import('../../testing/fetchStub');
const { pendingKeepKit } = await import('../../testing/pendingKeepKit');
const { PENDING_ROW } = await import('../../testing/pendingRow');


// A keep-requested confirm/reject whose review record could not be saved (`archived:
// false` even though the server keeps the screenshot before the row flips) must leave
// a LASTING, NAMED warning notice — not the old transient inline error, which vanished
// on the next action. Notices sit in ONE persistent `div[data-keep-notices][role=status]`
// live region (an element mounted together with its text is not reliably announced), each
// a `div[data-keep-notice]` naming the fill; the action error stays a `role=alert` with a
// stable testid (Review Round 2).
describe('pending keep record-failed notices', () => {
  let container: HTMLElement = document.createElement('div');
  const { roots, t, render, btn, noticeAt, dismissButtons, click, pressByKeyboard, clickNamed, typeField, editQty, confirmKeeping, keepFailed, backend, flush } = pendingKeepKit({
    React, act, createRoot, PendingTable, useT, getContainer: () => container,
  });

  afterEach(() => {
    roots.splice(0).forEach((root) => act(() => root.unmount()));
    restoreFetch();
    document.body.innerHTML = '';
  });
  afterAll(() => GlobalRegistrator.unregister());

  it('two notices stack and dismiss one at a time', async () => {
    const row2 = { ...PENDING_ROW, id: 10, ticker: 'MSFT' };
    const state = { rows: [PENDING_ROW, row2] };
    const b = backend(state, [
      keepFailed('/api/pending/9/confirm', () => (state.rows = [row2])),
      keepFailed('/api/pending/10/confirm', () => (state.rows = [])),
    ]);
    container = render();
    await flush();

    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));
    await editQty('11'); // the MSFT row sits first now
    await confirmKeeping(t('keepImageKeep'));
    expect(b.posts('/api/pending/9/confirm')).toHaveLength(1);
    expect(b.posts('/api/pending/10/confirm')).toHaveLength(1);

    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(2);
    expect(noticeAt(0).textContent).toContain('AAPL'); // oldest first
    expect(noticeAt(1).textContent).toContain('MSFT');

    await click(dismissButtons()[0]!);
    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(1);
    expect(noticeAt(0).textContent).toContain('MSFT');

    await click(dismissButtons()[0]!);
    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(0);
  });

  it('dismissing moves focus to the next notice, then to the region when none remain', async () => {
    const row2 = { ...PENDING_ROW, id: 10, ticker: 'MSFT' };
    const state = { rows: [PENDING_ROW, row2] };
    backend(state, [
      keepFailed('/api/pending/9/confirm', () => (state.rows = [row2])),
      keepFailed('/api/pending/10/confirm', () => (state.rows = [])),
    ]);
    container = render();
    await flush();
    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));
    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));
    expect(dismissButtons()).toHaveLength(2);

    await pressByKeyboard(dismissButtons()[0]!);
    expect(dismissButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(dismissButtons()[0]!);

    await pressByKeyboard(dismissButtons()[0]!);
    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(0);
    expect(document.activeElement).toBe(container.querySelector('[data-keep-notices]'));
  });

  it('the action error is an alert with a stable hook', async () => {
    const state = { rows: [PENDING_ROW] };
    backend(state, [{ url: '/api/pending/9/confirm', method: 'POST', status: 409, json: { error: 'ticker-mismatch' } }]);
    container = render();
    await flush();

    await clickNamed(t('pendingConfirm'));

    const alert = container.querySelector('[data-testid="pendingActionError"]')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(t('pendingTickerMismatch'));
    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(0);
  });

  it("dismissing the keep prompt after the fee popup returns focus to that row's Confirm", async () => {
    // The fee popup hands the row off to the keep prompt: the prompt's opener is the
    // "Use auto fee" button, which its own click destroys. Focus must follow the
    // chain to the control that opened the pair (Review Focus 1; Modal's opener chain).
    const state = { rows: [PENDING_ROW] };
    backend(state, []);
    container = render();
    await flush();

    await editQty('11'); // dirty, so the keep prompt waits for the row after the fee popup
    await typeField(t('pendingColFee'), ''); // a blanked fee makes Confirm ask about the auto fee
    const confirmBtn = btn(t('pendingConfirm'));
    await pressByKeyboard(confirmBtn); // opens the auto-fee popup
    expect(container.querySelector('[role=dialog]')!.textContent).toContain(t('pendingDefaultFeeUse'));
    await pressByKeyboard(btn(t('pendingDefaultFeeUse'))); // and its button hands off to the keep prompt
    expect(container.querySelector('[role=dialog]')!.textContent).toContain(t('keepImageKeep'));

    await click(btn('✕', container.querySelector('[role=dialog]')!));

    expect(document.activeElement).toBe(confirmBtn);
  });

  it('ko copy', () => {
    expect(lookup('ko', 'keepRecordFailedBooked', { ticker: 'AAPL', side: '매수', shares: '10', price: '1.00', date: '2026-11-10' })).toBe(
      'AAPL 매수 10주 @ $1.00, 2026-11-10 체결을 기록했지만 검토 기록을 저장하지 못했습니다. 스크린샷은 보관되었으며 다음 서버 재시작 후 검토 탭에 표시됩니다.',
    );
    expect(
      lookup('ko', 'keepRecordFailedRejected', { ticker: 'AAPL', side: '매도', shares: '10', price: '1.00', date: '2026-11-10' }),
    ).toBe(
      'AAPL 매도 10주 @ $1.00, 2026-11-10 체결을 반려했지만 검토 기록을 저장하지 못했습니다. 스크린샷은 보관되었으며 다음 서버 재시작 후 검토 탭에 표시됩니다.',
    );
  });
});

