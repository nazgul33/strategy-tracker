// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { SplitHoldDto, SplitPrefillDto } from '../api.runsplits.types';
import { inputByTestId, setInputValue } from '../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitFiguresForm } = await import('./SplitFiguresForm');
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

type Body = { numerator: number; denominator: number; sharesAfter: number; cashInLieuCents: number };

const hold = (numerator: number | null, denominator: number | null): SplitHoldDto => ({
  effectiveOn: '2026-12-08',
  numerator,
  denominator,
  recorded: false,
  source: 'calendar',
});

/** 50 shares, a close of $10.00 in the old terms. */
const UNREAD: SplitPrefillDto = { sharesBefore: 50, close: { price: '100000', terms: 'old' }, sharesAfter: null, cashInLieuCents: null };
/** 45 shares held for 1-for-10 at a close of $5.00 in the old terms: 4 shares, $25.00. */
const READ: SplitPrefillDto = { sharesBefore: 45, close: { price: '50000', terms: 'old' }, sharesAfter: 4, cashInLieuCents: 2500 };

describe('SplitFiguresForm', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let saved: Body[];
  let invalid: string[];
  let cancelled: number;

  const mount = async (h: SplitHoldDto, prefill: SplitPrefillDto) => {
    await act(async () =>
      root.render(
        d(LangProvider, null, d(SplitFiguresForm, {
          hold: h,
          prefill,
          busy: false,
          onSave: (body: Body) => void saved.push(body),
          onInvalid: (text: string) => void invalid.push(text),
          onCancel: () => void (cancelled += 1),
        })),
      ),
    );
  };
  const value = (id: string) => inputByTestId(id).value;
  const type = (id: string, text: string) => act(async () => setInputValue(inputByTestId(id), text));
  const blur = (id: string) => act(async () => void inputByTestId(id).dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  const save = () => act(async () => void (document.querySelector('[data-testid="splitHoldEditSave"]') as HTMLElement).click());

  beforeEach(() => {
    saved = [];
    invalid = [];
    cancelled = 0;
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('a hold with a ratio opens with After and Before from the hold and the figures from the pre-fill', async () => {
    await mount(hold(1, 10), READ);
    expect(value('splitHoldEditAfter')).toBe('1');
    expect(value('splitHoldEditBefore')).toBe('10');
    expect(value('splitHoldEditShares')).toBe('4');
    expect(value('splitHoldEditCash')).toBe('25.00');
    expect(container.textContent).toContain('After');
    expect(container.textContent).toContain('Before');
    expect(container.textContent).toContain('7 : 10 turns 50 shares into 35.');
    expect([...container.querySelectorAll('input')].map((i) => i.getAttribute('data-testid'))[0]).toBe('splitHoldEditAfter');
  });

  it('a hold with no ratio opens with empty fields', async () => {
    await mount(hold(null, null), UNREAD);
    for (const id of ['splitHoldEditAfter', 'splitHoldEditBefore', 'splitHoldEditShares', 'splitHoldEditCash']) expect(value(id)).toBe('');
  });

  it('7 and 10 of 50 shares fill 35 shares and, with no fraction, $0.00 cash; a later ratio overwrites both figures', async () => {
    await mount(hold(null, null), UNREAD);
    await type('splitHoldEditAfter', '7');
    expect(value('splitHoldEditShares')).toBe('');
    await blur('splitHoldEditAfter');
    expect(value('splitHoldEditShares')).toBe('');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('35');
    expect(value('splitHoldEditCash')).toBe('0.00');
    await type('splitHoldEditAfter', '1');
    await type('splitHoldEditBefore', '3');
    await blur('splitHoldEditBefore');
    // 50 x 1 / 3 = 16 and 2/3 of a share at 3 x $10.00 = $30.00 in the new terms: $20.00
    expect(value('splitHoldEditShares')).toBe('16');
    expect(value('splitHoldEditCash')).toBe('20.00');
  });

  it('a fraction: 7 : 10 of 51 shares is 35 shares and 0.7 share at the new-terms price', async () => {
    await mount(hold(null, null), { ...UNREAD, sharesBefore: 51 });
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('35');
    // $10.00 x 10 / 7 = $14.2857 per new share; 0.7 share is $10.00
    expect(value('splitHoldEditCash')).toBe('10.00');
  });

  it('a close in the new terms is used as the price of the new shares, a close of none gives $0.00 cash', async () => {
    await mount(hold(null, null), { ...UNREAD, sharesBefore: 51, close: { price: '142857', terms: 'new' } });
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('35');
    expect(value('splitHoldEditCash')).toBe('10.00');
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount(hold(null, null), { ...UNREAD, sharesBefore: 51, close: null });
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('35');
    expect(value('splitHoldEditCash')).toBe('0.00');
  });

  it('the figures stay editable after a recompute', async () => {
    await mount(hold(null, null), UNREAD);
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    await type('splitHoldEditShares', '34');
    await type('splitHoldEditCash', '3.10');
    expect(value('splitHoldEditShares')).toBe('34');
    expect(value('splitHoldEditCash')).toBe('3.10');
  });

  it('a blur that changed nothing keeps the typed figures; a changed ratio overwrites them (hold with a ratio)', async () => {
    await mount(hold(1, 10), READ);
    await type('splitHoldEditShares', '5');
    await type('splitHoldEditCash', '12.40');
    await blur('splitHoldEditAfter');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('5');
    expect(value('splitHoldEditCash')).toBe('12.40');
    // the same ratio written with other numbers is not a change either
    await type('splitHoldEditAfter', '2');
    await type('splitHoldEditBefore', '20');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('5');
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('31');
    expect(value('splitHoldEditCash')).toBe('3.57');
  });

  it('a blur that changed nothing keeps the typed figures; a changed ratio overwrites them (hold with no ratio)', async () => {
    await mount(hold(null, null), UNREAD);
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    await type('splitHoldEditShares', '34');
    await type('splitHoldEditCash', '3.10');
    await blur('splitHoldEditAfter');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('34');
    expect(value('splitHoldEditCash')).toBe('3.10');
    await type('splitHoldEditAfter', '1');
    await type('splitHoldEditBefore', '3');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('16');
    expect(value('splitHoldEditCash')).toBe('20.00');
  });

  it('a ratio that is not two whole numbers of 1 or more (0, empty, 2.5, text) does not recompute and does not crash', async () => {
    await mount(hold(1, 10), READ);
    for (const bad of ['0', '', '2.5', 'x', '-3', '1000001']) {
      await type('splitHoldEditAfter', bad);
      await blur('splitHoldEditAfter');
      expect(value('splitHoldEditShares')).toBe('4');
      expect(value('splitHoldEditCash')).toBe('25.00');
    }
    await type('splitHoldEditAfter', '2');
    await type('splitHoldEditBefore', '0');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('4');
  });

  it("the hold's own ratio re-fills the server's pre-fill figures, not a recompute (the server's $25.00 is not the recompute's)", async () => {
    // the pre-fill's cash is the server's; a 1-for-10 recompute of 45 shares at $5.00 old would give $25.00 too, so the pre-fill differs on purpose
    await mount(hold(1, 10), { ...READ, cashInLieuCents: 2499 });
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('31');
    await type('splitHoldEditAfter', '1');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditShares')).toBe('4');
    expect(value('splitHoldEditCash')).toBe('24.99');
    await type('splitHoldEditAfter', '2');
    await type('splitHoldEditBefore', '20');
    await blur('splitHoldEditBefore');
    expect(value('splitHoldEditCash')).toBe('24.99');
  });

  it('save without a valid ratio says the ratio is needed and sends nothing', async () => {
    await mount(hold(null, null), UNREAD);
    await type('splitHoldEditShares', '35');
    await type('splitHoldEditCash', '0.00');
    await save();
    expect(invalid).toEqual(['Enter the ratio as two whole numbers of 1 or more, After and Before (for example 7 : 10).']);
    expect(saved).toEqual([]);
    await type('splitHoldEditAfter', '7');
    await save();
    expect(invalid.length).toBe(2);
    expect(saved).toEqual([]);
  });

  it('save with a ratio and figures sends the ratio, the shares and the cash in cents', async () => {
    await mount(hold(null, null), UNREAD);
    await type('splitHoldEditAfter', '7');
    await type('splitHoldEditBefore', '10');
    await blur('splitHoldEditBefore');
    await type('splitHoldEditCash', '12.40');
    await save();
    expect(saved).toEqual([{ numerator: 7, denominator: 10, sharesAfter: 35, cashInLieuCents: 1240 }]);
    expect(invalid).toEqual([]);
  });

  it('save with bad figures says so and sends nothing', async () => {
    await mount(hold(1, 10), READ);
    await type('splitHoldEditShares', '0');
    await save();
    await type('splitHoldEditShares', '3');
    await type('splitHoldEditCash', '-1');
    await save();
    expect(invalid).toEqual(Array(2).fill('Enter whole shares after (1 or more) and cash in lieu of $0 or more.'));
    expect(saved).toEqual([]);
  });

  it('is worded in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount(hold(null, null), UNREAD);
    expect([...container.querySelectorAll('label > span')].map((e) => e.textContent)).toEqual(['분할 후', '분할 전', '분할 후 수량', '단주 대금(USD)']);
    expect(container.textContent).toContain('7 : 10이면 50주가 35주가 됩니다.');
  });
});
