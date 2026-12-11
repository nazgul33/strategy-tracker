// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunSplitViewDto } from '../api.runsplits.types';
import { inputByTestId, setInputValue } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer } from '../testing/runSplits';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitHoldBanner } = await import('./SplitHoldBanner');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const HELD_TEXT =
  'The split calendar lists a 1-for-10 split on 2026-12-08; the price provider has not reported it yet. No orders are planned for this run until you answer.';
const PREFILL_TEXT = 'Shares after: 4 (from 45). Cash in lieu: $25.00, estimated from the last close.';

describe('SplitHoldBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let view: Route;
  let post: Route;
  let del: Route;

  const mount = async (lang?: 'ko', closed = false) => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () =>
      root.render(d(LangProvider, null, d(SplitHoldBanner, { runId: 7, closed, onChanged: async () => void (changed += 1) }))),
    );
    await flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => {
    const el = byId(id);
    if (!el) throw new Error(`[${id}] not found`);
    await act(async () => el.click());
    await flush();
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const setView = (json: RunSplitViewDto) => {
    view.json = json;
  };
  const posts = () => calls.filter((c) => c.method === 'POST');

  beforeEach(() => {
    view = { url: '/api/runs/7/split', json: SPLIT_HELD };
    post = { method: 'POST', url: '/api/runs/7/split-answers', status: 201, json: { answer: splitAnswer({ runId: 7 }) } };
    del = { method: 'DELETE', url: '/api/runs/7/split-answers/3', status: 204, json: {} };
    calls = installFetchStub([post, del, view]);
    changed = 0;
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('held: says which split holds the run, the pre-fill and the three actions', async () => {
    await mount();
    expect(byId('splitHoldBanner')).not.toBeNull();
    expect(byId('splitHoldText')!.textContent).toBe(HELD_TEXT);
    expect(byId('splitHoldPrefill')!.textContent).toBe(PREFILL_TEXT);
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Confirm', 'Edit figures', 'No split']);
  });

  it('held by a split the provider reported or the owner entered words its source', async () => {
    setView({ ...SPLIT_HELD, hold: { ...SPLIT_HELD.hold!, recorded: true, source: 'provider' } });
    await mount();
    expect(byId('splitHoldText')!.textContent).toStartWith('The price provider reported a 1-for-10 split on 2026-12-08.');
  });

  it('Confirm posts kind confirmed with the shares before of the pre-fill, then calls onChanged and reads the hold again', async () => {
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldConfirm');
    expect(posts()).toEqual([
      { method: 'POST', url: '/api/runs/7/split-answers', body: { effectiveOn: SPLIT_DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 } },
    ]);
    expect(changed).toBe(1);
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('Edit figures shows two fields with the pre-fill; saving posts the typed figures, cash $12.40 as 1240 cents', async () => {
    await mount();
    await click('splitHoldEdit');
    expect(inputByTestId('splitHoldEditShares').value).toBe('4');
    expect(inputByTestId('splitHoldEditCash').value).toBe('25.00');
    await type('splitHoldEditShares', '5');
    await type('splitHoldEditCash', '12.40');
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([{ effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 45, sharesAfter: 5, cashInLieuCents: 1240 }]);
    expect(changed).toBe(1);
  });

  it('Edit figures refuses figures that are not whole shares of 1 or more and cash of 0 or more, and posts nothing', async () => {
    await mount();
    await click('splitHoldEdit');
    await type('splitHoldEditShares', '0');
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('Enter whole shares after (1 or more) and cash in lieu of $0 or more.');
    await type('splitHoldEditShares', '2.5');
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('Enter whole shares after');
    await type('splitHoldEditShares', '3');
    await type('splitHoldEditCash', '-1');
    await click('splitHoldEditSave');
    expect(posts()).toEqual([]);
    expect(changed).toBe(0);
  });

  it('a run with no shares before the split has no figures to edit', async () => {
    setView({ ...SPLIT_HELD, prefill: { sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 } });
    await mount();
    expect(byId('splitHoldEdit')).toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });

  it('No split posts kind none with the shares before of the pre-fill', async () => {
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldNone');
    expect(posts().map((p) => p.body)).toEqual([{ effectiveOn: SPLIT_DAY, kind: 'none', sharesBefore: 45 }]);
    expect(changed).toBe(1);
  });

  it('a 409 split-stale shows its text and reads the pre-fill again', async () => {
    await mount();
    post.status = 409;
    post.json = { error: 'split-stale' };
    setView({ ...SPLIT_HELD, prefill: { sharesBefore: 40, sharesAfter: 4, cashInLieuCents: 0 } });
    await click('splitHoldConfirm');
    expect(byId('splitHoldBanner')!.textContent).toContain('The shares changed after these figures were worked out. They are read again: check them.');
    expect(byId('splitHoldPrefill')!.textContent).toBe('Shares after: 4 (from 40). Cash in lieu: $0.00, estimated from the last close.');
    expect(changed).toBe(0);
    post.status = 201;
    post.json = { answer: splitAnswer({ runId: 7 }) };
    await click('splitHoldConfirm');
    expect(posts().at(-1)!.body).toEqual({ effectiveOn: SPLIT_DAY, kind: 'confirmed', sharesBefore: 40, cashInLieuCents: 0 });
  });

  it('another refusal is worded and leaves the buttons on', async () => {
    await mount();
    post.status = 409;
    post.json = { error: 'split-fills-after' };
    await click('splitHoldNone');
    expect(byId('splitHoldBanner')!.textContent).toContain('The run has fills dated on or after the split day. Delete them, answer the split, then book them again.');
    expect((byId('splitHoldNone') as HTMLButtonElement).disabled).toBe(false);
  });

  it('answered: one line with the stored figures and Take back, which sends DELETE and calls onChanged', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7 })] });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain(
      'Split of 2026-12-08 (1-for-10) answered: confirmed, 45 shares became 4, $25.00 cash in lieu.',
    );
    expect(byId('splitHoldConfirm')).toBeNull();
    setView(SPLIT_NOTHING);
    await click('splitHoldTakeBack');
    expect([...calls]).toEqual([{ method: 'DELETE', url: '/api/runs/7/split-answers/3', body: {} }]);
    expect(changed).toBe(1);
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('answered: the other kinds are worded, and the newest answer is the one shown', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ id: 1, effectiveOn: '2026-11-01' }), splitAnswer({ id: 2, kind: 'none', sharesAfter: null, cashInLieuCents: 0 })] });
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('Split of 2026-12-08 (1-for-10) answered: no split.');
    expect(byId('splitHoldBanner')!.textContent).not.toContain('2026-11-01');
    setView({ hold: null, prefill: null, answers: [splitAnswer({ kind: 'edited', sharesAfter: 5, cashInLieuCents: 1240 })] });
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('answered with your figures: 45 shares became 5, $12.40 cash in lieu.');
    setView({ hold: null, prefill: null, answers: [splitAnswer({ kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 })] });
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount();
    expect(byId('splitHoldBanner')!.textContent).toContain('answered by itself: the run held no shares.');
  });

  it('answered more than 30 days ago: nothing', async () => {
    setView({ hold: null, prefill: null, answers: [splitAnswer({ runId: 7, createdAtMs: Date.now() - 31 * 86_400_000 })] });
    await mount();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(container.textContent).toBe('');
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
    del.status = 409;
    del.json = { error: 'split-answer-used' };
    await click('splitHoldTakeBack');
    expect(byId('splitHoldBanner')!.textContent).toContain('This answer cannot be taken back: a newer split was answered, or the run changed after it.');
    expect(changed).toBe(0);
  });

  it('no hold and no answer: renders nothing', async () => {
    setView(SPLIT_NOTHING);
    await mount();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('a hold wins over an earlier answer', async () => {
    setView({ ...SPLIT_HELD, answers: [splitAnswer({ id: 1, effectiveOn: '2026-11-01' })] });
    await mount();
    expect(byId('splitHoldConfirm')).not.toBeNull();
    expect(byId('splitHoldTakeBack')).toBeNull();
  });

  it('a failed read shows its error note and no buttons', async () => {
    view.status = 500;
    view.json = { error: 'boom' };
    await mount();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('splitHoldConfirm')).toBeNull();
  });

  it('is worded in Korean', async () => {
    await mount('ko');
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['확인', '수치 수정', '분할 아님']);
    expect(byId('splitHoldText')!.textContent).toContain('2026-12-08');
  });
});
