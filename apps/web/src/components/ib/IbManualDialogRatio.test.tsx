// "Fix shares and price" with the ratio as After : Before: pre-filled when a split is known, the figures computed from the books, never stored.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { alertTextOrNull, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbManualDialog } = await import('./IbManualDialog');
const { IbHoldBanner } = await import('./IbHoldBanner');
const { IbExpectedSplitBanner } = await import('./IbExpectedSplitBanner');
const { IbSplitBanner } = await import('./IbSplitBanner');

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

const DAY = '2026-12-08';
const CORRECTIONS = '/api/ib/runs/5/corrections';
/** 50 shares at $10.00 and a close of $10.00 in the old terms. */
const BOOKS = { shares: 50, avg: '100000', close: { price: '100000', terms: 'old' as const } };
/** 51 shares: 7 : 10 leaves 35 and 0.7 of a share, paid for at $14.2857. */
const FRACTION = { ...BOOKS, shares: 51 };
const RATIO = { after: 7, before: 10 };

describe('IbManualDialog: the ratio', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let done = 0;

  let mounts = 0;
  const mount = async (props: Record<string, unknown> = {}) => {
    mounts += 1;
    await act(async () =>
      root.render(d(IbManualDialog, { key: mounts, runId: 5, hold: null, today: DAY, fixedDate: DAY, onClose: () => {}, onDone: () => void (done += 1), ...props })),
    );
    await h.flush();
  };
  const blur = (id: string) => act(async () => void inputByTestId(id).dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  const ratio = async (after: string, before: string) => {
    await h.type('ibManualRatioAfter', after);
    await h.type('ibManualRatioBefore', before);
    await blur('ibManualRatioBefore');
  };
  const figures = () => [h.value('ibManualShares'), h.value('ibManualAvg'), h.value('ibManualCash')];

  beforeEach(() => {
    done = 0;
    calls = installFetchStub([{ method: 'POST', url: CORRECTIONS, status: 201, json: { id: 9 } }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('opened with a known split, the ratio and the figures from the books are filled in', async () => {
    await mount({ ratio: RATIO, booksBefore: FRACTION });
    expect(h.value('ibManualRatioAfter')).toBe('7');
    expect(h.value('ibManualRatioBefore')).toBe('10');
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
    const text = document.querySelector('[role="dialog"]')!.textContent!;
    expect(text).toContain(lookup('en', 'splitHold.after'));
    expect(text).toContain(lookup('en', 'splitHold.before'));
    expect(text).toContain(lookup('en', 'splitHold.ratioHint'));
  });

  it('a whole number of shares pre-fills no cash', async () => {
    await mount({ ratio: RATIO, booksBefore: BOOKS });
    expect(figures()).toEqual(['35', '14.2857', '']);
  });

  it('a close in the new terms is used as it is', async () => {
    await mount({ ratio: RATIO, booksBefore: { ...FRACTION, close: { price: '142857', terms: 'new' } } });
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
  });

  it('with no known split the ratio and the figures are empty as before', async () => {
    await mount({ booksBefore: BOOKS });
    expect(h.value('ibManualRatioAfter')).toBe('');
    expect(h.value('ibManualRatioBefore')).toBe('');
    expect(figures()).toEqual(['', '', '']);
  });

  it('a known split with no books fills the ratio and leaves the figures empty', async () => {
    await mount({ ratio: RATIO });
    expect(h.value('ibManualRatioAfter')).toBe('7');
    expect(figures()).toEqual(['', '', '']);
    await ratio('2', '1');
    expect(figures()).toEqual(['', '', '']);
  });

  it('a blur with 7 : 10 fills the shares, the average and the cash; the figures stay editable and a blur that changes nothing keeps them', async () => {
    await mount({ booksBefore: FRACTION });
    await ratio('7', '10');
    expect(figures()).toEqual(['35', '14.2857', '10.00']);

    await h.type('ibManualShares', '34');
    await h.type('ibManualAvg', '14.30');
    await h.type('ibManualCash', '9.50');
    await blur('ibManualRatioAfter');
    expect(figures()).toEqual(['34', '14.30', '9.50']);

    // Another ratio overwrites all three: 2 : 1 turns 51 into 102 at $5.00.
    await ratio('2', '1');
    expect(figures()).toEqual(['102', '5.0000', '']);
  });

  it('an incomplete or invalid ratio on blur changes nothing and does not crash', async () => {
    await mount({ booksBefore: BOOKS });
    await ratio('7', '');
    expect(figures()).toEqual(['', '', '']);
    for (const bad of ['0', 'abc', '2.5', '-1']) {
      await ratio('7', bad);
      expect(figures()).toEqual(['', '', '']);
    }
  });

  it('a split that takes the last share leaves 0 shares and the cash, with no price', async () => {
    await mount({ booksBefore: { ...BOOKS, shares: 1 } });
    await ratio('1', '2');
    expect(figures()).toEqual(['0', '', '10.00']);
  });

  it('save without a ratio posts as today; a valid ratio is not sent', async () => {
    await mount();
    await h.type('ibManualShares', '16');
    await h.type('ibManualAvg', '30.43');
    await h.click('Save');
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: DAY, shares: 16, avgPrice: '30.43' });
    calls.reset();

    await mount({ ratio: RATIO, booksBefore: FRACTION });
    await h.click('Save');
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: DAY, shares: 35, avgPrice: '14.2857', amountCents: 1000 });
    expect(done).toBe(2);
  });

  it('a partial or invalid ratio is refused with the worded error and posts nothing', async () => {
    await mount();
    await h.type('ibManualShares', '16');
    await h.type('ibManualAvg', '30.43');
    for (const [after, before] of [['7', ''], ['', '10'], ['0', '10'], ['7', 'abc'], ['7.5', '10']] as const) {
      await h.type('ibManualRatioAfter', after);
      await h.type('ibManualRatioBefore', before);
      await h.click('Save');
      expect(calls).toHaveLength(0);
      expect(alertTextOrNull()).toBe(lookup('en', 'splitErr.split-ratio-needed'));
    }
    expect(done).toBe(0);
  });
});

describe('the banners pass the split they know', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let corrections: unknown[] = [];
  let correctionsStatus = 200;
  const BOOKS_DTO = { shares: 51, avg: '100000', cashCents: 0, surplusCents: 0, evalCents: null, valueCents: null, runFeesCents: 0 };
  const figures = () => [h.value('ibManualShares'), h.value('ibManualAvg'), h.value('ibManualCash')];
  const mount = async (node: ReturnType<typeof d>) => {
    await act(async () => root.render(node));
    await h.flush();
  };

  beforeEach(() => {
    corrections = [];
    correctionsStatus = 200;
    installFetchStub([{ method: 'GET', url: CORRECTIONS, get status() { return correctionsStatus; }, get json() { return corrections; } }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the hold: the ratio that fits the jump, the books and the close before the split day (old terms)', async () => {
    const held = { ...IB_RUN, status: 'paused' as const, pauseCause: 'split' as const };
    const seen = { ...IB_SPLIT_HOLD.seen!, before: '100000', after: '142857', ratioNum: 7, ratioDen: 10 };
    const hold = { ...IB_SPLIT_HOLD, effectiveOn: DAY, seen };
    await mount(d(IbHoldBanner, { run: held, hold, today: DAY, books: BOOKS_DTO, onChanged: async () => {} }));
    await h.click('Fix shares and price');
    expect([h.value('ibManualRatioAfter'), h.value('ibManualRatioBefore')]).toEqual(['7', '10']);
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
  });

  it('the hold with no ratio and no price: empty ratio and figures', async () => {
    const held = { ...IB_RUN, status: 'paused' as const, pauseCause: 'split' as const };
    const hold = { ...IB_SPLIT_HOLD, found: 'missing' as const, seen: null };
    await mount(d(IbHoldBanner, { run: held, hold, today: DAY, books: BOOKS_DTO, onChanged: async () => {} }));
    await h.click('Fix shares and price');
    expect([h.value('ibManualRatioAfter'), figures()]).toEqual(['', ['', '', '']]);
  });

  it('the calendar entry: its ratio, the books and the close by its date against the split day', async () => {
    const expected = { entryId: 7, effectiveOn: DAY, numerator: 7, denominator: 10, ratioText: '7 : 10' };
    const props = { runId: 5, today: DAY, expected, books: BOOKS_DTO, onChanged: async () => {} };
    await mount(d(IbExpectedSplitBanner, { ...props, lastClose: { date: '2026-12-07', close: '100000' } }));
    await h.click('Fix shares and price');
    expect([h.value('ibManualRatioAfter'), h.value('ibManualRatioBefore')]).toEqual(['7', '10']);
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
  });

  it('the calendar entry: a close on the split day is in the new terms', async () => {
    const expected = { entryId: 7, effectiveOn: DAY, numerator: 7, denominator: 10, ratioText: '7 : 10' };
    await mount(d(IbExpectedSplitBanner, { runId: 5, today: DAY, expected, books: BOOKS_DTO, lastClose: { date: DAY, close: '142857' }, onChanged: async () => {} }));
    await h.click('Fix shares and price');
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
  });

  it('the calendar entry with an unreadable ratio: empty ratio and figures', async () => {
    const expected = { entryId: 7, effectiveOn: DAY, numerator: null, denominator: null, ratioText: '?' };
    await mount(d(IbExpectedSplitBanner, { runId: 5, today: DAY, expected, books: BOOKS_DTO, onChanged: async () => {} }));
    await h.click('Fix shares and price');
    expect([h.value('ibManualRatioAfter'), figures()]).toEqual(['', ['', '', '']]);
  });

  it('an assumed split: its ratio, the books before it and the close in the new terms', async () => {
    const split = { ...IB_ASSUMED_SPLIT, ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    await mount(d(IbSplitBanner, { runId: 5, splits: [split], today: '2026-12-09', lastClose: '142857', onChanged: async () => {} }));
    await h.clickId(`ibSplitFix-${DAY}`);
    expect([h.value('ibManualRatioAfter'), h.value('ibManualRatioBefore')]).toEqual(['7', '10']);
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
  });

  it('several assumed splits: only the newest has the close', async () => {
    const older = { ...IB_ASSUMED_SPLIT, effectiveOn: '2026-12-02', ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    const newer = { ...IB_ASSUMED_SPLIT, ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    await mount(d(IbSplitBanner, { runId: 5, splits: [older, newer], today: '2026-12-09', lastClose: '142857', onChanged: async () => {} }));
    await h.clickId('ibSplitFix-2026-12-02');
    expect(figures()).toEqual(['35', '14.2857', '']);
  });

  it('an assumed split with a split answered after it: no close, the cash stays empty and editable', async () => {
    corrections = [{ id: 3, kind: 'split', effectiveOn: '2026-12-09', answersSplit: true }];
    const split = { ...IB_ASSUMED_SPLIT, ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    await mount(d(IbSplitBanner, { runId: 5, splits: [split], today: '2026-12-10', lastClose: '142857', onChanged: async () => {} }));
    await h.clickId(`ibSplitFix-${DAY}`);
    expect(figures()).toEqual(['35', '14.2857', '']);
    await h.type('ibManualCash', '10.00');
    expect(h.value('ibManualCash')).toBe('10.00');
  });

  it('an assumed split, reopened after a split is answered after it: the close of the first open is not reused', async () => {
    const split = { ...IB_ASSUMED_SPLIT, ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    await mount(d(IbSplitBanner, { runId: 5, splits: [split], today: '2026-12-10', lastClose: '142857', onChanged: async () => {} }));
    await h.clickId(`ibSplitFix-${DAY}`);
    expect(figures()).toEqual(['35', '14.2857', '10.00']);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    corrections = [{ id: 3, kind: 'split', effectiveOn: '2026-12-09', answersSplit: true }];
    await h.clickId(`ibSplitFix-${DAY}`);
    expect(figures()).toEqual(['35', '14.2857', '']);
  });

  it('an assumed split whose corrections cannot be read: no close, the cash stays empty', async () => {
    correctionsStatus = 500;
    const split = { ...IB_ASSUMED_SPLIT, ratioNum: 7, ratioDen: 10, sharesBefore: 51, avgBefore: '100000' };
    await mount(d(IbSplitBanner, { runId: 5, splits: [split], today: '2026-12-10', lastClose: '142857', onChanged: async () => {} }));
    await h.clickId(`ibSplitFix-${DAY}`);
    expect(figures()).toEqual(['35', '14.2857', '']);
  });
});
