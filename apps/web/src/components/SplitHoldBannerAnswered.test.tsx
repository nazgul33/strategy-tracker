// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { SPLIT_NOTHING, splitAnswer } from '../testing/runSplits';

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

describe('SplitHoldBanner', () => {
  h.hooks();
  const { mount, byId, click, setView } = h;

  it('answered: one line with the stored figures and Take back, which sends DELETE and calls onChanged', async () => {
    setView({ hold: null, fillsAfter: [], prefill: null, answers: [splitAnswer({ runId: 7 })], cancel: null });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain(
      'Split of 2026-12-08 (1-for-10) answered: confirmed, 45 shares became 4, $25.00 cash in lieu.',
    );
    expect(byId('splitHoldConfirm')).toBeNull();
    setView(SPLIT_NOTHING);
    h.reread = { ticker: 'SOXL', status: 'active', pauseCause: null };
    await click('splitHoldTakeBack');
    expect([...h.calls]).toEqual([{ method: 'DELETE', url: '/api/runs/7/split-answers/3', body: {} }]);
    expect(h.changed).toBe(1);
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it.each([
    ['the newest answer is the one shown, a none answer worded', [splitAnswer({ id: 1, effectiveOn: '2026-11-01' }), splitAnswer({ id: 2, kind: 'none', sharesAfter: null, cashInLieuCents: 0 })], 'Split of 2026-12-08 (1-for-10) answered: no split.'],
    ['your figures', [splitAnswer({ kind: 'edited', sharesAfter: 5, cashInLieuCents: 1240 })], 'answered with your figures: 45 shares became 5, $12.40 cash in lieu.'],
    ['a run that held no shares, with no figures to speak of', [splitAnswer({ kind: 'confirmed', sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 })], 'Split of 2026-12-08 (1-for-10) answered: the run held no shares, so no figure changed.'],
    ['by itself', [splitAnswer({ kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 })], 'answered by itself: the run held no shares.'],
    ['a none answer of a hold with no ratio names it unknown', [splitAnswer({ kind: 'none', numerator: null, denominator: null, sharesAfter: null, cashInLieuCents: 0 })], 'Split of 2026-12-08 (ratio unknown) answered: no split.'],
  ])('answered: %s', async (_name, answers, line) => {
    setView({ hold: null, fillsAfter: [], prefill: null, answers, cancel: null });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain(line);
    expect(byId('splitHoldBanner')!.textContent).not.toContain('2026-11-01');
  });

  it.each([
    ['no hold and no answer: renders nothing', () => []],
    ['answered more than 30 days ago: nothing', () => [splitAnswer({ runId: 7, createdAtMs: Date.now() - 31 * 86_400_000 })]],
  ])('%s', async (_name, answers) => {
    // a run no split paused
    h.run = { ticker: 'SOXL', status: 'active', pauseCause: null };
    setView({ hold: null, fillsAfter: [], prefill: null, answers: answers(), cancel: null });
    await mount();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(h.container.textContent).toBe('');
  });

  it('a closed run shows its answer but no Take back', async () => {
    setView({ hold: null, fillsAfter: [], prefill: null, answers: [splitAnswer({ runId: 7 })], cancel: null });
    await mount(undefined, true);
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(byId('splitHoldTakeBack')).toBeNull();
  });

  it('a refused take back says why', async () => {
    h.run = { ticker: 'SOXL', status: 'active', pauseCause: null };
    setView({ hold: null, fillsAfter: [], prefill: null, answers: [splitAnswer({ runId: 7 })], cancel: null });
    await mount();
    h.del.status = 409;
    h.del.json = { error: 'split-answer-used' };
    await click('splitHoldTakeBack');
    expect(byId('splitHoldBanner')!.textContent).toContain('This answer cannot be taken back: a newer split was answered, or the run changed after it.');
    expect(h.changed).toBe(0);
  });
});
