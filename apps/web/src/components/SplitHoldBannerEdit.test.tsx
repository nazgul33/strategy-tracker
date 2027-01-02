// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { inputByTestId } from '../testing/dom';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, SPLIT_UNREAD } from '../testing/runSplits';

GlobalRegistrator.register();

const { splitHoldHarness } = await import('../testing/splitHoldBanner');
const { act } = await import('react');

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
  const { mount, byId, click, type, setView, blur, posts } = h;

  it('Edit figures opens with After and Before from the hold and the figures from the pre-fill; saving posts the ratio and the typed figures, cash $12.40 as 1240 cents', async () => {
    await mount();
    await click('splitHoldEdit');
    expect(inputByTestId('splitHoldEditAfter').value).toBe('1');
    expect(inputByTestId('splitHoldEditBefore').value).toBe('10');
    expect(inputByTestId('splitHoldEditShares').value).toBe('4');
    expect(inputByTestId('splitHoldEditCash').value).toBe('25.00');
    await type('splitHoldEditShares', '5');
    await type('splitHoldEditCash', '12.40');
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 45, numerator: 1, denominator: 10, sharesAfter: 5, cashInLieuCents: 1240 },
    ]);
    expect(h.changed).toBe(1);
  });

  it('while Edit figures is open, nothing books the figures above it: Save is the one primary button', async () => {
    await mount();
    await click('splitHoldEdit');
    const labels = () => [...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent);
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(byId('splitHoldNone')).toBeNull();
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].filter((b) => b.className.includes('bg-primary'))).toHaveLength(1);
    await act(async () => [...byId('splitHoldBanner')!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
    expect(labels()).toEqual(['Confirm', 'Edit figures', 'No split']);
  });

  it('a save refused for fills leaves Cancel to press, and "No split" comes back', async () => {
    await mount();
    await click('splitHoldEdit');
    h.post.status = 409;
    h.post.json = { error: 'split-fills-after' };
    setView({ ...SPLIT_HELD, fillsAfter: [{ date: SPLIT_DAY, count: 1 }] });
    await click('splitHoldEditSave');
    const button = (text: string) => [...byId('splitHoldBanner')!.querySelectorAll('button')].find((b) => b.textContent === text)!;
    expect([(byId('splitHoldEditSave') as HTMLButtonElement).disabled, button('Cancel').disabled]).toEqual([true, false]);
    await act(async () => button('Cancel').click());
    expect((byId('splitHoldNone') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Edit figures on a changed ratio: blurring computes the figures, and the save posts that ratio', async () => {
    await mount();
    await click('splitHoldEdit');
    await type('splitHoldEditAfter', '7');
    await blur('splitHoldEditAfter');
    // 45 x 7 / 10 = 31 and a half share at 10 x $5.00 / 7 = $7.1429: $3.57
    expect(inputByTestId('splitHoldEditShares').value).toBe('31');
    expect(inputByTestId('splitHoldEditCash').value).toBe('3.57');
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 45, numerator: 7, denominator: 10, sharesAfter: 31, cashInLieuCents: 357 },
    ]);
  });

  it('a hold with no ratio: no Confirm, Edit figures with empty ratio fields, No split; the text says the ratio is unknown', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Edit figures', 'No split']);
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(byId('splitHoldText')!.textContent).toBe('The split calendar lists a split of SOXL, ratio unknown, on 2026-12-08.');
    expect(byId('splitHoldPrefill')!.textContent).toBe('The run holds 50 shares before the split.');
    await click('splitHoldEdit');
    for (const id of ['splitHoldEditAfter', 'splitHoldEditBefore', 'splitHoldEditShares', 'splitHoldEditCash']) expect(inputByTestId(id).value).toBe('');
  });

  it('a hold with no ratio: typing 7 and 10 fills 35 shares from 50 and the cash from the close, and the save posts the ratio', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    await click('splitHoldEdit');
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(inputByTestId('splitHoldEditShares').value).toBe('35');
    expect(inputByTestId('splitHoldEditCash').value).toBe('0.00');
    setView(SPLIT_NOTHING);
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 50, numerator: 7, denominator: 10, sharesAfter: 35, cashInLieuCents: 0 },
    ]);
    expect(h.changed).toBe(1);
  });

  it('a save without a ratio sends nothing, and the server refusals of the ratio are worded', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    await click('splitHoldEdit');
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('Enter the ratio as two whole numbers');
    expect(posts()).toEqual([]);
    await type('splitHoldEditAfter', '5');
    await type('splitHoldEditBefore', '5');
    await blur('splitHoldEditBefore');
    h.post.status = 422;
    h.post.json = { error: 'invalid-split-answer' };
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('These figures or this ratio cannot be saved');
    h.post.json = { error: 'split-ratio-needed' };
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('Enter the ratio as two whole numbers');
    expect(byId('splitHoldEditSave')).not.toBeNull();
  });

  it('a run with no shares before the split has no figures to edit', async () => {
    setView({ ...SPLIT_HELD, prefill: { sharesBefore: 0, close: null, sharesAfter: 0, cashInLieuCents: 0 } });
    await mount();
    expect(byId('splitHoldEdit')).toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });

  it('a split that changed under an open form re-fills it: 1 for 10 becomes 1 for 5 on another day', async () => {
    await mount();
    await click('splitHoldEdit');
    h.post.status = 409;
    h.post.json = { error: 'split-stale' };
    setView({
      ...SPLIT_HELD,
      hold: { ...SPLIT_HELD.hold!, effectiveOn: '2026-12-09', denominator: 5 },
      prefill: { sharesBefore: 50, close: { price: '50000', terms: 'old' }, sharesAfter: 10, cashInLieuCents: 0 },
    });
    await click('splitHoldEditSave');
    const values = () => ['After', 'Before', 'Shares', 'Cash'].map((f) => inputByTestId(`splitHoldEdit${f}`).value);
    expect(values()).toEqual(['1', '5', '10', '0.00']);
    await click('splitHoldEditSave');
    expect(posts().at(-1)!.body).toEqual(
      { effectiveOn: '2026-12-09', kind: 'edited', sharesBefore: 50, numerator: 1, denominator: 5, sharesAfter: 10, cashInLieuCents: 0 },
    );
  });
});
