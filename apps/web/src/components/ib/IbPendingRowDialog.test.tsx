// IbPendingRowDialog: prefill, client checks, the PUT body, worded refusals and a row that is no longer waiting.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_PENDING_BY_LABEL, IB_PENDING_UNDATED } from '../../testing/ibPending';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRowDialog } = await import('./IbPendingRowDialog');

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

const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };
const ROW = IB_PENDING_BY_LABEL['as-expected'];

describe('IbPendingRowDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let events: string[];

  const mount = async (row = ROW) => {
    await act(async () =>
      root.render(
        d(IbPendingRowDialog, {
          runId: 5,
          costPpm: 700,
          row,
          onClose: () => events.push('close'),
          onSaved: () => events.push('saved'),
          onStale: (message?: string) => events.push(message === undefined ? 'stale' : `stale: ${message}`),
        }),
      ),
    );
    await h.flush();
  };
  const placeholder = (id: string) => (elementByTestId(id) as HTMLInputElement).placeholder;

  beforeEach(() => {
    put.status = 204;
    put.json = undefined;
    events = [];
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

  it('prefills the fields from the row, under the screenshot fill title, and focuses the side', async () => {
    await mount({ ...ROW, side: 'sell', fee: 9, filledOn: '2026-12-06' });
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Screenshot fill');
    expect((elementByTestId('ibPendingSideSelect') as HTMLSelectElement).value).toBe('sell');
    expect(h.value('ibPendingSharesInput')).toBe('3');
    expect(h.value('ibPendingPriceInput')).toBe('60.0000');
    expect(h.value('ibPendingFeeInput')).toBe('0.09');
    expect(h.value('ibPendingDateInput')).toBe('2026-12-06');
    expect(document.activeElement).toBe(elementByTestId('ibPendingSideSelect'));
  });

  it('leaves the fee empty for the automatic fee and shows what it would be, at the cycle\'s rate, as the placeholder', async () => {
    await mount();
    expect(h.value('ibPendingFeeInput')).toBe('');
    expect(placeholder('ibPendingFeeInput')).toBe('auto $0.13');
    await h.type('ibPendingSharesInput', '30');
    expect(placeholder('ibPendingFeeInput')).toBe('auto $1.26');
  });

  it('ignores Escape and keeps the typed values', async () => {
    await mount();
    await h.type('ibPendingSharesInput', '7');
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('ibPendingSharesInput')).toBe('7');
    expect(events).toEqual([]);
  });

  const CHECKS: [string, string, string, string, string, string][] = [
    ['an unreadable price', '3', 'abc', '0.09', '2026-12-07', 'manualInvalidPrice'],
    ['zero shares', '0', '60.00', '0.09', '2026-12-07', 'manualInvalidQty'],
    ['shares beyond the server limit', '2147483648', '60.00', '0.09', '2026-12-07', 'ib.invalidSharesLarge'],
    ['a negative fee', '3', '60.00', '-1', '2026-12-07', 'manualInvalidFee'],
    ['a malformed date', '3', '60.00', '0.09', '2026-13', 'manualInvalidDate'],
  ];
  for (const [name, shares, price, fee, date, key] of CHECKS) {
    it(`blocks the request for ${name}`, async () => {
      await mount();
      await h.type('ibPendingSharesInput', shares);
      await h.type('ibPendingPriceInput', price);
      await h.type('ibPendingFeeInput', fee);
      await h.type('ibPendingDateInput', date);
      await h.submitForm();
      expect(calls).toHaveLength(0);
      expect(h.errorText()).toBe(lookup('en', key));
      expect(events).toEqual([]);
    });
  }

  it('sends no fee key when the fee is empty, and the PUT goes to the row', async () => {
    await mount();
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/pending/41');
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '60.0000', filledOn: '2026-12-07', orderKind: null });
    expect('fee' in (calls[0]!.body as object)).toBe(false);
  });

  it('sends every edited field, with the price ungrouped, and keeps a fee the row has', async () => {
    await mount(IB_PENDING_UNDATED);
    expect(h.value('ibPendingFeeInput')).toBe('0.09');
    await h.choose('ibPendingSideSelect', 'sell');
    await h.type('ibPendingSharesInput', '5');
    await h.type('ibPendingPriceInput', '1,234.50');
    await h.type('ibPendingDateInput', '2026-12-04');
    await h.submit();
    expect(calls[0]!.body).toEqual({ side: 'sell', shares: 5, price: '1234.50', fee: '0.09', filledOn: '2026-12-04', orderKind: null });
  });

  it('calls onSaved and then onClose, once each, on success', async () => {
    await mount();
    await h.submit();
    expect(events).toEqual(['saved', 'close']);
  });

  it('words a refusal, stays open and keeps what was typed; a retry can succeed', async () => {
    put.status = 422;
    put.json = { error: 'invalid-price' };
    await mount();
    await h.type('ibPendingSharesInput', '8');
    await h.submit();
    expect(h.errorText()).toBe('Enter a price above $0 with at most 4 decimals.');
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('ibPendingSharesInput')).toBe('8');
    expect(events).toEqual([]);

    put.status = 204;
    put.json = undefined;
    await h.submit();
    expect(events).toEqual(['saved', 'close']);
  });

  it('closes the dialog and reports a stale row when the row is no longer waiting (409)', async () => {
    put.status = 409;
    put.json = { error: 'ib-not-pending' };
    await mount();
    await h.submit();
    expect(h.dialogOpen()).toBe(true);
    expect(events).toEqual([`stale: ${lookup('en', 'ibErr.ib-not-pending')}`, 'close']);
  });

  it('a failure that is not a refusal shows the message and stays open; closing it reports a stale row', async () => {
    put.status = 500;
    put.json = { error: 'boom' };
    await mount();
    await h.submit();
    expect(h.errorText()).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log.');
    expect(h.dialogOpen()).toBe(true);
    expect(events).toEqual([]);
    await h.click('Cancel');
    expect(events).toEqual(['stale', 'close']);
  });

  it('a save that never got an answer is treated in the same way', async () => {
    await mount();
    goOffline('PUT', '/pending/');
    await h.submit();
    expect(h.errorText()).toBe('Could not reach the server. Check the connection and try again.');
    await h.click('Cancel');
    expect(events).toEqual(['stale', 'close']);
  });

  it('closing after a refusal reports nothing, and Cancel sends nothing', async () => {
    put.status = 422;
    put.json = { error: 'invalid-price' };
    await mount();
    await h.submit();
    await h.click('Cancel');
    expect(events).toEqual(['close']);

    events = [];
    calls.reset();
    await mount({ ...ROW, id: 99 });
    await h.click('Cancel');
    expect(calls).toHaveLength(0);
    expect(events).toEqual(['close']);
  });

  it('two submits before the page has drawn the first send one request', async () => {
    const hold = holdNext('PUT', '/pending/');
    await mount();
    await act(async () => {
      const form = document.querySelector('[role="dialog"] form')!;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    hold.release();
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(events).toEqual(['saved', 'close']);
  });

  it('gives the error the alert role, for a client check and for a refusal', async () => {
    await mount();
    await h.type('ibPendingSharesInput', '0');
    await h.submitForm();
    expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe(lookup('en', 'manualInvalidQty'));

    put.status = 422;
    put.json = { error: 'invalid-price' };
    await h.type('ibPendingSharesInput', '3');
    await h.submit();
    expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toBe('Enter a price above $0 with at most 4 decimals.');
  });
});
