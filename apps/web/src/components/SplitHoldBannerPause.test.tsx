// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import type { RunSplitViewDto, SplitHoldDto } from '../api.runsplits.types';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer } from '../testing/runSplits';
import { JUMP_SEEN, openSplit, STAYS_TEXT } from '../testing/splitPause';

GlobalRegistrator.register();

const { splitHoldHarness } = await import('../testing/splitHoldBanner');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const h = await splitHoldHarness();

const hold = (over: Partial<SplitHoldDto>): SplitHoldDto => ({ ...openSplit(), recorded: false, source: 'calendar', ...over });
const jumpView = (sharesBefore: number): RunSplitViewDto => ({
  hold: hold({ found: 'jump', numerator: null, denominator: null, seen: JUMP_SEEN, source: 'prices' }),
  fillsAfter: [],
  prefill: { sharesBefore, close: { price: '604000', terms: 'new' }, sharesAfter: null, cashInLieuCents: null },
  answers: [],
  cancel: null,
});
const removedView = (answers = [splitAnswer({ runId: 7, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })]): RunSplitViewDto => ({
  hold: hold({ found: 'removed', question: false, source: 'owner' }),
  fillsAfter: [],
  prefill: null,
  answers,
  cancel: null,
});

describe('SplitHoldBanner on a split pause', () => {
  h.hooks();
  const { mount, byId, click, setView, posts, type, blur } = h;
  const buttons = () => [...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent);
  const banner = () => byId('splitHoldBanner')!.textContent!;
  const button = (id: string) => byId(id) as HTMLButtonElement;

  it('the banner of the jump shows both prices and asks for ratio and count', async () => {
    setView(jumpView(45));
    await mount();
    expect(byId('splitHoldText')!.textContent).toBe(
      'A price check compared SOXL $120.10 (close of 2026-12-07) with $60.40 (2026-12-08). That fits a split of 2 for 1. It can also be a real fall. Look at your share count at the broker.',
    );
    expect(byId('splitHoldPrefill')!.textContent).toBe('The run holds 45 shares before the split.');
    expect(buttons()).toEqual(['Edit figures', 'No split']);
    await click('splitHoldEdit');
    await type('splitHoldEditAfter', '2');
    await type('splitHoldEditBefore', '1');
    await blur('splitHoldEditBefore');
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 45, numerator: 2, denominator: 1, sharesAfter: 90, cashInLieuCents: 0 },
    ]);
  });

  it('missing closes are worded with the ticker', async () => {
    setView({ ...jumpView(45), hold: hold({ found: 'missing', numerator: null, denominator: null, source: 'prices' }) });
    await mount();
    expect(byId('splitHoldText')!.textContent).toBe('The last closes of SOXL are missing. That happens around a split.');
    expect(buttons()).toEqual(['Edit figures', 'No split']);
  });

  it('a run with no shares asks for the ratio only and sends sharesAfter 0', async () => {
    setView(jumpView(0));
    await mount();
    expect(buttons()).toEqual(['Edit figures', 'No split']);
    await click('splitHoldEdit');
    expect(byId('splitHoldEditShares')).toBeNull();
    expect(byId('splitHoldEditCash')).toBeNull();
    await click('splitHoldEditSave');
    expect(posts()).toEqual([]);
    await type('splitHoldEditAfter', '2');
    await type('splitHoldEditBefore', '1');
    await blur('splitHoldEditBefore');
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 0, numerator: 2, denominator: 1, sharesAfter: 0, cashInLieuCents: 0 },
    ]);
  });

  it('the banner names the fills and how to go on, and "No split" stays enabled', async () => {
    setView({ ...SPLIT_HELD, fillsAfter: [{ date: '2026-12-08', count: 1 }, { date: '2026-12-09', count: 1 }] });
    await mount();
    expect(byId('splitHoldFillsAfter')!.textContent).toBe(
      'Fills dated on or after the split: 1 on 2026-12-08, 1 on 2026-12-09. If it was a split: delete each, answer, then book each again. "No split" works at once.',
    );
    expect(button('splitHoldConfirm').disabled).toBe(true);
    expect(button('splitHoldEdit').disabled).toBe(true);
    expect(button('splitHoldNone').disabled).toBe(false);
  });

  it('a record after "no split" says that the answer stands, with the count', async () => {
    setView({
      ...SPLIT_HELD,
      hold: hold({ found: 'recorded', recorded: true, source: 'provider', numerator: 1, denominator: 10 }),
      answers: [splitAnswer({ runId: 7, kind: 'none', sharesAfter: null, cashInLieuCents: 0 })],
    });
    await mount();
    expect(byId('splitHoldAfterNone')!.textContent).toBe('The provider now records this split. Your "no split" still stands: the run counts 45 shares.');
    expect(buttons()).toEqual(['Confirm', 'Edit figures', 'No split']);
  });

  it('an answer for a run he paused himself says that it stays paused, and nothing about orders', async () => {
    h.run = { ticker: 'SOXL', status: 'paused', pauseCause: null };
    await mount();
    h.post.json = { answer: splitAnswer({ runId: 7 }), today: { kind: 'none', why: 'inactive' } };
    setView(SPLIT_NOTHING);
    await click('splitHoldNone');
    expect(byId('todayAnswerNote')).toBeNull();
    expect(byId('splitPauseStays')!.textContent).toBe(STAYS_TEXT);
  });

  it('orders that went out are never told beside "you had paused this run": the run on screen is the one from before', async () => {
    h.run = { ticker: 'SOXL', status: 'paused', pauseCause: null };
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldNone');
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
    expect(byId('splitPauseStays')).toBeNull();
  });

  it('removed after an answer: Resume, and the take-back, which shows the count', async () => {
    setView(removedView([splitAnswer({ runId: 7, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0, createdAtMs: Date.now() - 60 * 86_400_000 })]));
    await mount();
    expect(byId('splitPauseLine')!.textContent).toBe('Paused: split 2 for 1, check the count and resume');
    expect(byId('splitHoldText')!.textContent).toBe(
      'The split of 2026-12-08 that you entered on another run was removed. This run counted it. Check the count, then resume.',
    );
    // however old the answer is: the run stands on it
    expect(byId('splitHoldAnswered')!.textContent).toContain('30 shares became 60');
    expect(buttons()).toEqual(['Resume', 'Take back']);
    await click('splitHoldResume');
    expect(h.resumed).toBe(1);
    h.del.json = { shares: 30 };
    setView(removedView([]));
    await click('splitHoldTakeBack');
    expect(byId('splitNote')!.textContent).toBe('The answer is taken back. The run counts 30 shares.');
    expect(buttons()).toEqual(['Resume']);
  });

  it('a removed split of a run that is not paused has no Resume', async () => {
    h.run = { ticker: 'SOXL', status: 'active', pauseCause: null };
    setView(removedView());
    await mount();
    expect(byId('splitHoldResume')).toBeNull();
  });

  it('a take-back that is refused says that the answer stays', async () => {
    setView(removedView());
    await mount();
    h.del.status = 409;
    h.del.json = { error: 'split-answer-used' };
    await click('splitHoldTakeBack');
    expect(banner()).toContain('The answer stays, because the run has used it since. Resume goes on with it.');
    expect(h.changed).toBe(0);
  });

  it('the pause line is the heading of the banner, with a question and without', async () => {
    const heading = () => byId('splitHoldBanner')!.querySelector('h2')!.textContent;
    await mount();
    expect(heading()).toBe('Paused: split 1 for 10, not answered');
    expect(banner()).not.toContain('Held for a stock split');
    await h.remount();
    setView(removedView());
    await mount();
    expect(heading()).toBe('Paused: split 2 for 1, check the count and resume');
  });

  it('one fill needs no sentence of its own', async () => {
    setView({ ...SPLIT_HELD, fillsAfter: [{ date: '2026-12-08', count: 1 }] });
    await mount();
    expect(byId('splitHoldFillsAfter')!.textContent).toBe(
      'Fills dated on or after the split: 1 on 2026-12-08. If it was a split: delete each, answer, then book each again. "No split" works at once.',
    );
  });

  it('a record after "no split" gives no count while fills are dated on or after the split', async () => {
    setView({
      ...SPLIT_HELD,
      fillsAfter: [{ date: '2026-12-08', count: 2 }],
      hold: hold({ found: 'recorded', recorded: true, source: 'provider', numerator: 1, denominator: 10 }),
      answers: [splitAnswer({ runId: 7, kind: 'none', sharesAfter: null, cashInLieuCents: 0 })],
    });
    await mount();
    expect(byId('splitHoldAfterNone')!.textContent).toBe('The provider now records this split. Your "no split" still stands.');
  });

  const KEPT = 'V, band and Pool of this cycle stay from the old count.';
  it.each([
    [undefined, KEPT],
    ['ko', '이 사이클의 V, 밴드, Pool은 이전 수량 기준 그대로입니다.'],
  ] as const)('an answer that keeps the cycle says so beside today\'s orders (%s)', async (lang, sentence) => {
    h.post.json = { answer: splitAnswer({ runId: 7 }), today: { kind: 'sent', same: false }, cycleKept: true };
    await mount(lang);
    setView(SPLIT_NOTHING);
    await click('splitHoldConfirm');
    expect(byId('todayAnswerNote')).not.toBeNull();
    expect(byId('splitCycleKept')!.textContent).toBe(sentence);
  });

  it('an answer without that field says nothing about the cycle', async () => {
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldConfirm');
    expect(byId('splitCycleKept')).toBeNull();
  });

  it('in Korean the No split button says what Telegram\'s says', async () => {
    await mount('ko');
    expect(byId('splitHoldNone')!.textContent).toBe('분할 없음');
  });
});
