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
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7 })] });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain(
      'Split of 2026-12-08 (1-for-10) answered: confirmed, 45 shares became 4, $25.00 cash in lieu.',
    );
    expect(byId('splitHoldConfirm')).toBeNull();
    setView(SPLIT_NOTHING);
    await click('splitHoldTakeBack');
    expect([...h.calls]).toEqual([{ method: 'DELETE', url: '/api/runs/7/split-answers/3', body: {} }]);
    expect(h.changed).toBe(1);
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('answered: the other kinds are worded, and the newest answer is the one shown', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ id: 1, effectiveOn: '2026-11-01' }), splitAnswer({ id: 2, kind: 'none', sharesAfter: null, cashInLieuCents: 0 })] });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('Split of 2026-12-08 (1-for-10) answered: no split.');
    expect(byId('splitHoldBanner')!.textContent).not.toContain('2026-11-01');
    setView({ hold: null, prefill: null, answers: [splitAnswer({ kind: 'edited', sharesAfter: 5, cashInLieuCents: 1240 })] });
    await h.remount();
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('answered with your figures: 45 shares became 5, $12.40 cash in lieu.');
    setView({ hold: null, prefill: null, answers: [splitAnswer({ kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 })] });
    await h.remount();
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('answered by itself: the run held no shares.');
  });

  it('answered: a none answer of a hold with no ratio names the ratio as unknown', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ kind: 'none', numerator: null, denominator: null, sharesAfter: null, cashInLieuCents: 0 })] });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('Split of 2026-12-08 (ratio unknown) answered: no split.');
  });

  it('answered more than 30 days ago: nothing', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7, createdAtMs: Date.now() - 31 * 86_400_000 })] });
    await mount();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(h.container.textContent).toBe('');
  });

  it('a closed run shows its answer but no Take back', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7 })] });
    await mount(undefined, true);
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(byId('splitHoldTakeBack')).toBeNull();
  });

  it('a refused take back says why', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7 })] });
    await mount();
    h.del.status = 409;
    h.del.json = { error: 'split-answer-used' };
    await click('splitHoldTakeBack');
    expect(byId('splitHoldBanner')!.textContent).toContain('This answer cannot be taken back: a newer split was answered, or the run changed after it.');
    expect(h.changed).toBe(0);
  });
});
