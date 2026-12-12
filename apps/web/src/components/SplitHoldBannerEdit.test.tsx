// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { inputByTestId } from '../testing/dom';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, SPLIT_UNREAD } from '../testing/runSplits';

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
    expect(h.changed).toBe(0);
  });

  it('a hold with no ratio: no Confirm, Edit figures with empty ratio fields, No split; the text says the ratio is unknown', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Edit figures', 'No split']);
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(byId('splitHoldText')!.textContent).toContain('its ratio could not be read');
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
    await type('splitHoldEditAfter', '1');
    await type('splitHoldEditBefore', '3');
    await blur('splitHoldEditBefore');
    expect(inputByTestId('splitHoldEditShares').value).toBe('16');
    expect(inputByTestId('splitHoldEditCash').value).toBe('20.00');
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    setView(SPLIT_NOTHING);
    await click('splitHoldEditSave');
    expect(posts().map((p) => p.body)).toEqual([
      { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 50, numerator: 7, denominator: 10, sharesAfter: 35, cashInLieuCents: 0 },
    ]);
    expect(h.changed).toBe(1);
  });

  it('a hold with no ratio: save without a valid ratio shows the worded text and posts nothing', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    await click('splitHoldEdit');
    await type('splitHoldEditShares', '35');
    await type('splitHoldEditCash', '0');
    await click('splitHoldEditSave');
    expect(byId('splitHoldBanner')!.textContent).toContain('Enter the ratio as two whole numbers of 1 or more, After and Before (for example 7 : 10).');
    expect(posts()).toEqual([]);
  });

  it('the server refusals of the ratio are worded', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    await click('splitHoldEdit');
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

  it('a hold with no ratio: No split posts kind none', async () => {
    setView(SPLIT_UNREAD);
    await mount();
    setView(SPLIT_NOTHING);
    await click('splitHoldNone');
    expect(posts().map((p) => p.body)).toEqual([{ effectiveOn: SPLIT_DAY, kind: 'none', sharesBefore: 50 }]);
  });

  it('a hold with no ratio and no shares before the split offers only No split', async () => {
    setView({ ...SPLIT_UNREAD, prefill: { ...SPLIT_UNREAD.prefill!, sharesBefore: 0 } });
    await mount();
    expect([...byId('splitHoldBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['No split']);
  });

  it('a run with no shares before the split has no figures to edit', async () => {
    setView({ ...SPLIT_HELD, prefill: { sharesBefore: 0, close: null, sharesAfter: 0, cashInLieuCents: 0 } });
    await mount();
    expect(byId('splitHoldEdit')).toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });
});
