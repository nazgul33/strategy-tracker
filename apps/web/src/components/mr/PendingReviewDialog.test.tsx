// The MR edit dialog on its own (spec D-MR4, decision 13): the screenshot beside the fields, the client checks, and what a failed save leaves.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register() (see PendingReview.test.tsx).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch, type FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import type { MrReviewRow } from './reviewAdapter';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingReviewDialog, pendingEditChecks } = await import('./PendingReviewDialog');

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

const ROW: MrReviewRow = { runId: 7, id: 9, captureId: 3, side: 'buy', shares: 10, price: '123450000', fee: 100, filledOn: '2026-11-10', hasImage: true, imageKept: false, edited: false };
const t = (key: string) => (en as Record<string, string>)[key] ?? key;
const text = (over: Partial<Parameters<typeof pendingEditChecks>[1]> = {}) => ({ side: 'buy' as const, shares: '10', price: '12,345.00', fee: '', filledOn: '2026-11-10', ...over });

describe('MrPendingReviewDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let events: string[];
  const put = { method: 'PUT' as const, url: '/api/mr/pending/9', status: 204, json: undefined as unknown };

  const show = async (row: MrReviewRow = ROW, cost: { ppm: number | undefined } = { ppm: 40 }) => {
    await act(async () =>
      root.render(
        d(MrPendingReviewDialog, {
          row, ticker: 'AAPL', costPpm: cost.ppm,
          onClose: () => events.push('close'),
          onSaved: () => events.push('saved'),
          onStale: (message?: string) => events.push(`stale:${message ?? ''}`),
        }),
      ),
    );
  };

  beforeEach(() => {
    events = [];
    Object.assign(put, { status: 204, json: undefined });
    calls = installFetchStub([put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the screenshot beside the fields in the wide dialog, filled with the stored values', async () => {
    await show();
    const panel = document.querySelector('[data-modal-panel]')!;
    expect(panel.className).toContain('max-w-4xl');
    expect(panel.querySelector('h3')?.textContent).toBe('Edit waiting fill · AAPL');
    const shot = elementByTestId('mrPendingShot');
    expect(shot.querySelector('a')!.getAttribute('href')).toBe('/api/captures/3/image');
    // The screenshot comes first, the fields after it.
    expect(shot.compareDocumentPosition(panel.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(['mrPendingSharesInput', 'mrPendingPriceInput', 'mrPendingFeeInput', 'mrPendingDateInput'].map(h.value)).toEqual(['10', '12345.0000', '1.00', '2026-11-10']);
    expect(panel.textContent).toContain("Leave empty to book the automatic fee at the run's trade cost.");
  });

  it('a row whose screenshot is gone gets the plain dialog; with no cost the fee placeholder says auto alone', async () => {
    await show({ ...ROW, hasImage: false, fee: null }, { ppm: undefined });
    expect(document.querySelector('[data-testid="mrPendingShot"]')).toBeNull();
    expect(document.querySelector('[data-modal-panel]')!.className).toContain('max-w-md');
    expect((elementByTestId('mrPendingFeeInput') as HTMLInputElement).placeholder).toBe('auto');
  });

  it('Escape does not close it; Cancel closes it with nothing sent', async () => {
    await show();
    await h.pressEscape();
    expect(events).toEqual([]);
    await h.click('Cancel');
    expect(events).toEqual(['close']);
    expect(calls).toHaveLength(0);
  });

  it('the checks mirror the server: grouped figures are read, an empty fee is null, a bad value names its field', () => {
    expect(pendingEditChecks(t, text())).toEqual({ value: { side: 'buy', shares: 10, price: '12345.00', fee: null, filledOn: '2026-11-10' } });
    expect(pendingEditChecks(t, text({ side: 'sell', fee: '0', price: '12.3456' }))).toEqual({ value: { side: 'sell', shares: 10, price: '12.3456', fee: '0', filledOn: '2026-11-10' } });
    expect(pendingEditChecks(t, text({ shares: '1e1' }))).toEqual({ error: 'Enter at least 1 share.' });
    expect(pendingEditChecks(t, text({ shares: '2147483648' }))).toEqual({ error: 'Invalid share count.' });
    expect(pendingEditChecks(t, text({ price: '0' }))).toEqual({ error: 'Enter a price like 226.81.' });
    expect(pendingEditChecks(t, text({ price: '12.34567' }))).toEqual({ error: 'Enter a price like 226.81.' });
    expect(pendingEditChecks(t, text({ fee: '-1' }))).toEqual({ error: 'Enter the fee as a number (0 is fine).' });
    expect(pendingEditChecks(t, text({ filledOn: '' }))).toEqual({ error: 'Enter a date as YYYY-MM-DD.' });
  });

  it('a refusal stays in the dialog; a failure in doubt asks for a re-read when the dialog closes', async () => {
    Object.assign(put, { status: 422, json: { error: 'invalid-price' } });
    await show();
    await h.submit();
    expect(h.errorText()).toBe('Enter a price above $0 with at most 4 decimals.');
    await h.click('Cancel');
    expect(events).toEqual(['close']);

    events = [];
    Object.assign(put, { status: 500, json: { error: 'boom' } });
    await h.submit();
    expect(h.errorText()).toContain('boom');
    await h.click('Cancel');
    expect(events).toEqual(['stale:', 'close']);
  });

  it('a run closed meanwhile closes the dialog with the reason', async () => {
    Object.assign(put, { status: 409, json: { error: 'run-closed' } });
    await show();
    await h.submit();
    expect(events).toEqual(['stale:This run is closed: its books can no longer be changed.', 'close']);
  });
});
