// Decision 17 in the MR edit dialog: the price and fee boxes take two decimals; a prefilled four-decimal price may be shortened, never lengthened.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import type { MrReviewRow } from './reviewAdapter';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingReviewDialog } = await import('./PendingReviewDialog');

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

const ROW: MrReviewRow = { runId: 7, id: 9, captureId: 3, side: 'buy', shares: 10, price: '420312', fee: 100, filledOn: '2026-11-10', hasImage: false, imageKept: false, edited: false };

describe('MrPendingReviewDialog dollar boxes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(MrPendingReviewDialog, { row: ROW, ticker: 'AAPL', costPpm: 40, onClose: () => {}, onSaved: () => {}, onStale: () => {} })),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('typing 42.0312 into the price box leaves 42.03', async () => {
    await h.type('mrPendingPriceInput', '');
    await h.typeKeys('mrPendingPriceInput', '42.0312');
    expect(h.value('mrPendingPriceInput')).toBe('42.03');
  });

  it('the fee box takes two decimals too, and a pasted price is cut after two', async () => {
    await h.type('mrPendingFeeInput', '');
    await h.typeKeys('mrPendingFeeInput', '1.239');
    expect(h.value('mrPendingFeeInput')).toBe('1.23');
    await h.type('mrPendingPriceInput', '7.12345');
    expect(h.value('mrPendingPriceInput')).toBe('7.12');
  });

  it('a prefilled four-decimal price is shown as it is, can be shortened but not lengthened', async () => {
    expect(h.value('mrPendingPriceInput')).toBe('42.0312');
    await h.typeKeys('mrPendingPriceInput', '9');
    expect(h.value('mrPendingPriceInput')).toBe('42.0312');
    await h.type('mrPendingPriceInput', '42.031');
    expect(h.value('mrPendingPriceInput')).toBe('42.031');
    await h.typeKeys('mrPendingPriceInput', '5');
    expect(h.value('mrPendingPriceInput')).toBe('42.031');
  });
});
