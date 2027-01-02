// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import type { RunSplitViewDto } from '../api.runsplits.types';
import { SPLIT_HELD, SPLIT_NOTHING, splitAnswer } from '../testing/runSplits';
import { CANCEL_LINES, CANCEL_LIST, openSplit } from '../testing/splitPause';

GlobalRegistrator.register();

const { splitHoldHarness, PREFILL_TEXT } = await import('../testing/splitHoldBanner');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const h = await splitHoldHarness();

const NO_SHARES = 'The run holds no shares, so the split changes no figure. If an order from before the split has filled, book that fill first. Then confirm the split, or press No split.';
const NO_SHARES_NO_RATIO = 'The run holds no shares. Enter the ratio under Edit figures, or press No split.';
const UNTIL = 'The run stays paused until you resume it.';
const LINE_RESUME = 'Paused by a split, nothing left to answer: resume it';
const AUTO = splitAnswer({ runId: 7, kind: 'auto', sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 });

const removed: RunSplitViewDto = {
  hold: { ...openSplit({ found: 'removed', question: false }), recorded: false, source: 'owner' }, fillsAfter: [], prefill: null, answers: [], cancel: CANCEL_LIST,
};
const nothingOpen = (over: Partial<RunSplitViewDto> = {}): RunSplitViewDto => ({ ...SPLIT_NOTHING, answers: [AUTO], cancel: CANCEL_LIST, ...over });
const noShares = (ratio: boolean): RunSplitViewDto => ({
  ...SPLIT_HELD,
  hold: { ...SPLIT_HELD.hold!, ...(ratio ? {} : { numerator: null, denominator: null }) },
  prefill: { sharesBefore: 0, close: null, sharesAfter: ratio ? 0 : null, cashInLieuCents: ratio ? 0 : null },
});

describe('SplitHoldBanner: what to cancel and the one Resume', () => {
  h.hooks();
  const { mount, byId, click, setView, posts } = h;
  const banner = () => byId('splitHoldBanner')!;
  const buttons = () => [...banner().querySelectorAll('button')].map((b) => b.textContent);
  const primaries = () => [...banner().querySelectorAll('button')].filter((b) => b.className.includes('bg-primary')).map((b) => b.textContent);
  const lines = () => [...banner().querySelectorAll('li')].map((li) => li.textContent);
  /** The test ids of the banner's parts, in the order shown. */
  const order = (...ids: string[]) => [...banner().querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((id) => ids.includes(id));

  it('a question: how it was found, what to cancel, what the figures become, the buttons', async () => {
    setView({ ...SPLIT_HELD, cancel: CANCEL_LIST });
    await mount();
    expect(lines()).toEqual(CANCEL_LINES);
    expect(order('splitHoldText', 'cancelOrders', 'splitHoldPrefill', 'splitHoldConfirm')).toEqual(['splitHoldText', 'cancelOrders', 'splitHoldPrefill', 'splitHoldConfirm']);
    expect(byId('splitHoldPrefill')!.textContent).toBe(PREFILL_TEXT);
    expect(primaries()).toEqual(['Confirm']);
    // no Resume while the split is not answered
    expect(byId('splitHoldResume')).toBeNull();
    expect(byId('splitUntilResume')).toBeNull();
  });

  it('a view without the field names no order', async () => {
    await mount();
    expect(byId('cancelOrders')).toBeNull();
    expect(lines()).toEqual([]);
  });

  it('nothing to answer: the list, then the one Resume', async () => {
    setView(removed);
    await mount();
    expect(order('splitHoldText', 'cancelOrders', 'splitUntilResume', 'splitHoldResume')).toEqual(['splitHoldText', 'cancelOrders', 'splitUntilResume', 'splitHoldResume']);
    expect(byId('splitUntilResume')!.textContent).toBe(UNTIL);
    expect(primaries()).toEqual(['Resume']);
    await click('splitHoldResume');
    expect(h.resumed).toBe(1);
  });

  it('paused by a split with nothing open: the status line, the answer given, the list, Resume and Take back', async () => {
    setView(nothingOpen());
    await mount();
    expect(banner().querySelector('h2')!.textContent).toBe(LINE_RESUME);
    expect(byId('splitHoldAnswered')!.textContent).toBe('Split of 2026-12-08 (1-for-10) answered by itself: the run held no shares.');
    expect(order('splitHoldAnswered', 'cancelOrders', 'splitUntilResume', 'splitHoldResume', 'splitHoldTakeBack'))
      .toEqual(['splitHoldAnswered', 'cancelOrders', 'splitUntilResume', 'splitHoldResume', 'splitHoldTakeBack']);
    expect(lines()).toEqual(CANCEL_LINES);
    expect(buttons()).toEqual(['Resume', 'Take back']);
    expect(primaries()).toEqual(['Resume']);
    await click('splitHoldResume');
    expect(h.resumed).toBe(1);
    await click('splitHoldTakeBack');
    expect([...h.calls].map((c) => c.method)).toEqual(['DELETE']);
  });

  it.each([
    ['no answer', []],
    ['an answer older than 30 days', [splitAnswer({ runId: 7, kind: 'auto', createdAtMs: Date.now() - 31 * 86_400_000 })]],
  ])('paused by a split with nothing open and %s: Resume alone', async (_name, answers) => {
    setView(nothingOpen({ answers, cancel: null }));
    await mount();
    expect(banner().querySelector('h2')!.textContent).toBe(LINE_RESUME);
    expect(byId('splitHoldAnswered')).toBeNull();
    expect(byId('cancelOrders')).toBeNull();
    expect(buttons()).toEqual(['Resume']);
  });

  it.each([
    ['he paused himself', { ticker: 'SOXL', status: 'paused', pauseCause: null }],
    ['runs', { ticker: 'SOXL', status: 'active', pauseCause: null }],
  ] as const)('a run %s with nothing open has the answer alone', async (_name, run) => {
    h.run = run;
    setView(nothingOpen({ cancel: null }));
    await mount();
    expect(banner().querySelector('h2')).toBeNull();
    expect(buttons()).toEqual(['Take back']);
  });

  it('no shares with a ratio: says so in place of "Shares after: 0", with Confirm and No split', async () => {
    setView(noShares(true));
    await mount();
    expect(byId('splitHoldPrefill')!.textContent).toBe(NO_SHARES);
    expect(banner().textContent).not.toContain('Shares after');
    expect(buttons()).toEqual(['Confirm', 'No split']);
    await click('splitHoldConfirm');
    expect(posts().map((p) => p.body)).toEqual([{ effectiveOn: '2026-12-08', kind: 'confirmed', sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 }]);
  });

  const filled = () => byId('cancelOrders')!.lastElementChild!.textContent;
  const SHOT = 'If one of them has filled already, do this before you answer: book a fill from before the split\'s day; for a fill of that day or later, send its screenshot, which waits in Pending.';

  it('a question: a fill of the list is sent as a screenshot before the answer', async () => {
    setView({ ...SPLIT_HELD, cancel: CANCEL_LIST });
    await mount();
    expect(filled()).toBe(SHOT);
  });

  it('a question on a run he paused himself, which takes no screenshot: a fill is booked after the answer', async () => {
    h.run = { ticker: 'SOXL', status: 'paused', pauseCause: null };
    setView({ ...SPLIT_HELD, cancel: CANCEL_LIST });
    await mount();
    expect(filled()).toBe('If one of them has filled already: book a fill from before the split\'s day before you answer, and a fill of that day or later after you answer.');
  });

  it('nothing to answer: a fill is booked at once', async () => {
    setView(removed);
    await mount();
    expect(filled()).toBe('If one of them has filled already, book that fill first.');
  });

  it('no shares below a list of orders: the fill is spoken of once', async () => {
    setView({ ...noShares(true), cancel: CANCEL_LIST });
    await mount();
    expect(filled()).toBe(SHOT);
    expect(byId('splitHoldPrefill')!.textContent).toBe('The run holds no shares, so the split changes no figure. Confirm the split, or press No split.');
  });

  it('no shares without a ratio: Edit figures or No split', async () => {
    setView(noShares(false));
    await mount();
    expect(byId('splitHoldPrefill')!.textContent).toBe(NO_SHARES_NO_RATIO);
    expect(buttons()).toEqual(['Edit figures', 'No split']);
  });

  it('no shares with a fill dated on or after the split: the fills line alone, as the message has it', async () => {
    setView({ ...noShares(true), fillsAfter: [{ date: '2026-12-08', count: 1 }] });
    await mount();
    expect(byId('splitHoldPrefill')).toBeNull();
    expect(byId('splitHoldFillsAfter')).not.toBeNull();
    expect(banner().textContent).not.toContain('Then confirm the split');
  });

  it('a failed read offers Retry, which reads the split again', async () => {
    h.view.status = 500;
    h.view.json = { error: 'boom' };
    await mount();
    expect(byId('splitHoldRetry')!.textContent).toBe('Retry');
    h.view.status = 200;
    setView(SPLIT_HELD);
    await click('splitHoldRetry');
    expect(h.viewGets).toBe(2);
    expect(byId('splitHoldRetry')).toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });
});
