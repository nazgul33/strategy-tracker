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

  it('names the fill, in warning style, as a status', async () => {
    const state = { rows: [PENDING_ROW] };
    backend(state, [keepFailed('/api/pending/9/confirm', () => (state.rows = []))]);
    container = render();
    await flush();

    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));

    const notice = noticeAt(0);
    expect(notice.closest('[role=status]')).toBe(container.querySelector('[data-keep-notices]'));
    expect(notice.getAttribute('role')).toBeNull();
    expect(notice.className).toContain('text-warning');
    expect(notice.className).not.toContain('text-destructive');
    expect(notice.textContent).toContain(
      'Booked AAPL Buy 11 sh @ $12345.00 on 2026-11-10, but its review record could not be saved.',
    );
  });

  it('keeps one polite live region mounted, empty until a notice arrives', async () => {
    const state = { rows: [PENDING_ROW] };
    backend(state, [keepFailed('/api/pending/9/confirm', () => (state.rows = []))]);
    container = render();
    await flush();

    const region = container.querySelector('[data-keep-notices]') as HTMLElement;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.childElementCount).toBe(0);
    expect(region.textContent).toBe('');

    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));

    // The very same element, so a screen reader sees text added to a live region.
    expect(container.querySelector('[data-keep-notices]')).toBe(region);
    expect(region.childElementCount).toBe(1);
    expect(region.textContent).toContain('Booked AAPL Buy 11 sh');
  });

  it('a reject names it as rejected', async () => {
    const state = { rows: [PENDING_ROW] };
    backend(state, [keepFailed('/api/pending/9/reject', () => (state.rows = []))]);
    container = render();
    await flush();

    await clickNamed(t('pendingReject'));
    await clickNamed(t('keepImageKeep'));

    expect(noticeAt(0).textContent).toContain('Rejected AAPL Buy 10 sh @ $12345.00 on 2026-11-10');
  });

  it('the notice survives a failed list read after the booking', async () => {
    const list: Route = { url: '/api/pending', method: 'GET', status: 200, json: [PENDING_ROW] };
    installFetchStub([
      { url: '/api/pending/9/confirm', method: 'POST', status: 200, json: { ok: true, archived: false } },
      list,
    ]);
    container = render();
    await flush();

    await editQty('11');
    list.status = 500;
    list.json = { error: 'boom' };
    await confirmKeeping(t('keepImageKeep'));

    expect(noticeAt(0).textContent).toContain('Booked AAPL Buy 11 sh');
  });

  it('stays silent when the review record was saved (archived: true)', async () => {
    const state = { rows: [PENDING_ROW] };
    installFetchStub([
      { url: '/api/pending/9/confirm', method: 'POST', status: 200, json: { ok: true, archived: true } },
      { url: '/api/pending', method: 'GET', get json() { return state.rows; } },
    ]);
    container = render();
    await flush();

    await editQty('11');
    await confirmKeeping(t('keepImageKeep'));

    expect(container.querySelectorAll('[data-keep-notice]')).toHaveLength(0);
  });

  it('survives the next action and its error', async () => {
    const row2 = { ...PENDING_ROW, id: 10, ticker: 'MSFT' };
    const state = { rows: [PENDING_ROW, row2] };
    const b = backend(state, [
      { url: '/api/pending/10/confirm', method: 'POST', status: 422, json: { error: 'too-many-shares' } },
      keepFailed('/api/pending/9/confirm', () => (state.rows = [row2])),
    ]);
    container = render();
    await flush();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);

    await editQty('11'); // an edited row gets the keep prompt; an untouched one posts at once
    await confirmKeeping(t('keepImageKeep'));
    expect(noticeAt(0)).toBeTruthy();

    await clickNamed(t('pendingConfirm')); // the MSFT row, untouched: posts with no prompt
    expect(b.posts('/api/pending/10/confirm')).toHaveLength(1);
    expect(container.textContent).toContain(lookup('en', 'fillErr.too-many-shares'));
    expect(noticeAt(0)?.textContent).toContain('Booked AAPL Buy 11 sh');

    const alert = container.querySelector('[data-testid="pendingActionError"]')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(lookup('en', 'fillErr.too-many-shares'));
  });
});
