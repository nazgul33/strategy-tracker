// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer } from '../testing/runSplits';

GlobalRegistrator.register();

const { splitHoldHarness, HELD_TEXT, PREFILL_TEXT } = await import('../testing/splitHoldBanner');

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
  const { mount, byId, click, setView, posts } = h;

  it('held: says which split holds the run, the pre-fill and the three actions', async () => {
    await mount();
    expect(byId('splitHoldBanner')).not.toBeNull();
    expect(byId('splitHoldText')!.textContent).toBe(HELD_TEXT);
    expect(byId('splitHoldPrefill')!.textContent).toBe(PREFILL_TEXT);
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Confirm', 'Edit figures', 'No split']);
  });

  it.each([
    ['recorded', 'provider', 'The provider records a split of SOXL, 1 for 10, on 2026-12-08.'],
    ['pending', 'pending', 'The provider reports a split of SOXL, 1 for 10, on 2026-12-08. Its prices are not corrected yet.'],
    ['recorded', 'owner', 'You entered a 1-for-10 split on 2026-12-08. No orders are planned for this run until you answer.'],
  ] as const)('a split that is %s (%s) is worded by how it was found', async (found, source, text) => {
    setView({ ...SPLIT_HELD, hold: { ...SPLIT_HELD.hold!, found, recorded: found === 'recorded', source } });
    await mount();
    expect(byId('splitHoldText')!.textContent).toBe(text);
  });

  it('says the open question above the text, also for a run he paused himself', async () => {
    h.run = { ticker: 'SOXL', status: 'paused', pauseCause: null };
    await mount();
    expect(byId('splitPauseLine')!.textContent).toBe('Paused: split 1 for 10, not answered');
    expect(byId('splitPauseStays')!.textContent).toBe('You had paused this run yourself. It stays paused until you resume it.');
  });

  it('Confirm posts kind confirmed with the shares before of the pre-fill, then calls onChanged, and the page\'s remount reads the hold again', async () => {
    await mount();
    expect(h.viewGets).toBe(1);
    setView(SPLIT_NOTHING);
    // the answer resumes the run
    h.reread = { ticker: 'SOXL', status: 'active', pauseCause: null };
    await click('splitHoldConfirm');
    expect(posts()).toEqual([
      { method: 'POST', url: '/api/runs/7/split-answers', body: { effectiveOn: SPLIT_DAY, kind: 'confirmed', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500 } },
    ]);
    expect(h.changed).toBe(1);
    // one read of the hold follows a request that worked: the remount's
    expect(h.viewGets).toBe(2);
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('No split posts kind none with the shares before of the pre-fill', async () => {
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldNone');
    expect(posts().map((p) => p.body)).toEqual([{ effectiveOn: SPLIT_DAY, kind: 'none', sharesBefore: 45 }]);
    expect(h.changed).toBe(1);
  });

  it('a 409 split-stale shows its text and reads the pre-fill again', async () => {
    await mount();
    h.post.status = 409;
    h.post.json = { error: 'split-stale' };
    setView({ ...SPLIT_HELD, prefill: { sharesBefore: 40, close: null, sharesAfter: 4, cashInLieuCents: 0 } });
    await click('splitHoldConfirm');
    expect(h.viewGets).toBe(2);
    expect(byId('splitHoldBanner')!.textContent).toContain('The shares changed after these figures were worked out. They are read again: check them.');
    expect(byId('splitHoldPrefill')!.textContent).toBe('Shares after: 4 (from 40). Cash in lieu: $0.00, estimated from the last close.');
    expect(h.changed).toBe(0);
    h.post.status = 201;
    h.post.json = { answer: splitAnswer({ runId: 7 }) };
    await click('splitHoldConfirm');
    expect(posts().at(-1)!.body).toEqual({ effectiveOn: SPLIT_DAY, kind: 'confirmed', sharesBefore: 40, sharesAfter: 4, cashInLieuCents: 0 });
  });

  it('another refusal is worded and leaves the buttons on', async () => {
    await mount();
    h.post.status = 409;
    h.post.json = { error: 'split-fills-after' };
    await click('splitHoldNone');
    expect(byId('splitHoldBanner')!.textContent).toContain('The run has fills dated on or after the split day. Delete them, answer the split, then book them again.');
    expect((byId('splitHoldNone') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a hold wins over an earlier answer', async () => {
    setView({ ...SPLIT_HELD, answers: [splitAnswer({ id: 1, effectiveOn: '2026-11-01' })] });
    await mount();
    expect(byId('splitHoldConfirm')).not.toBeNull();
    expect(byId('splitHoldTakeBack')).toBeNull();
  });

  it('a failed read shows its error note and no buttons', async () => {
    h.view.status = 500;
    h.view.json = { error: 'boom' };
    await mount();
    expect(h.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('splitHoldConfirm')).toBeNull();
  });
});
