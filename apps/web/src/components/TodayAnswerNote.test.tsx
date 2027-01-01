// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { TodayAnswerDto } from '../api.splitpause.types';
import { BUY_LOC, SELL_LIMIT, TODAY_FILL } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { TodayAnswerNote } = await import('./TodayAnswerNote');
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

const FILL_HEAD = 'You have a fill of today: SELL 30 @ 66.00. The books count it from tomorrow, so the app makes no new list today.';
const FILL_TAIL = 'Place by hand what you still want today. The next orders come tomorrow morning.';

describe('TodayAnswerNote', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const note = async (answer: TodayAnswerDto, lang?: 'ko'): Promise<string> => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(null));
    await act(async () => root.render(d(LangProvider, null, d(TodayAnswerNote, { answer, ticker: 'TQQQ' }))));
    return container.textContent ?? '';
  };

  beforeEach(() => {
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

  it('after the answer the note says what happened to today\'s orders', async () => {
    expect(await note({ kind: 'sent', same: false })).toBe('New orders for today have been sent.');
    expect(await note({ kind: 'sent', same: true })).toBe('Nothing changed. Place again only what you cancelled.');
    const why = {
      'after-close': "Too late for today's orders: the market has closed. The next orders come tomorrow morning.",
      'not-trading': 'The market is closed today. The next orders come on the next trading morning.',
      'before-morning': "Today's orders come with the 07:30 message.",
      'no-price': 'There is no price of today yet. The orders follow when there is one.',
      'no-close': 'There is no last close yet. The orders follow when there is one.',
      'prices-pending': 'Answered. The orders follow when the prices of TQQQ are corrected.',
      'deleted-fills': 'You deleted fills to answer. Book them again. The next orders come tomorrow morning.',
      'own-pause': 'You paused this run today after its orders went out. The next orders come tomorrow morning.',
      'already-out': "Today's orders are out already.",
      'nothing-due': 'There are no orders for today.',
      'step-due': 'The next cycle step comes with the next morning message.',
      failed: "The run goes on, but today's orders could not be sent. See the run page.",
    } as const;
    for (const [code, text] of Object.entries(why)) expect(await note({ kind: 'none', why: code as keyof typeof why })).toBe(text);
    // no text of their own: nothing is shown
    expect(await note({ kind: 'none', why: 'inactive' })).toBe('');
    expect(await note({ kind: 'none', why: 'off' })).toBe('');

    expect(await note(TODAY_FILL)).toBe(
      `${FILL_HEAD} Voided, at the old prices: BUY LOC 14 @ 61.20. The split is 2 for 1: BUY LOC 14 @ 61.20, now 28 @ 30.60. ${FILL_TAIL}`,
    );
  });

  it('an order with no new figures is listed as it was sent', async () => {
    const fill = TODAY_FILL as Extract<TodayAnswerDto, { kind: 'fill' }>;
    expect(await note({ ...fill, voided: [BUY_LOC, SELL_LIMIT] })).toContain(
      'Voided, at the old prices: BUY LOC 14 @ 61.20, SELL limit 30 @ 66.00. The split is 2 for 1: BUY LOC 14 @ 61.20, now 28 @ 30.60.',
    );
    // without a ratio there is no split sentence
    expect(await note({ ...fill, voided: [SELL_LIMIT], numerator: null, denominator: null })).toBe(
      `${FILL_HEAD} Voided, at the old prices: SELL limit 30 @ 66.00. ${FILL_TAIL}`,
    );
    // nothing voided: neither sentence
    expect(await note({ ...fill, voided: [] })).toBe(`${FILL_HEAD} ${FILL_TAIL}`);
    // a market order has no price; a stop has one
    expect(await note({ ...fill, voided: [{ side: 'sell', type: 'market', shares: 3, price: null, then: { shares: 6, price: null } }, { side: 'sell', type: 'stop', shares: 4, price: '500000', then: null }] }))
      .toContain('Voided, at the old prices: SELL market 3, SELL stop 4 @ 50.00. The split is 2 for 1: SELL market 3, now 6.');
  });

  it('is worded in Korean', async () => {
    expect(await note({ kind: 'sent', same: true }, 'ko')).toBe('바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.');
  });
});
