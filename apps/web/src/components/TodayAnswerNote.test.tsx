// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { TodayAnswerDto } from '../api.splitpause.types';
import { BUY_LOC, SELL_LIMIT, TODAY_FILL } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunSplitNote, TodayAnswerGroups, TodayAnswerNote } = await import('./TodayAnswerNote');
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
const VOIDED = 'Voided, at the old prices:';
const SPLIT = 'The split is 2 for 1:';

describe('TodayAnswerNote', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const note = async (answer: TodayAnswerDto, lang?: 'ko'): Promise<string> => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(null));
    await act(async () => root.render(d(LangProvider, null, d(TodayAnswerNote, { answer, ticker: 'TQQQ' }))));
    return container.textContent ?? '';
  };

  /** The fill note as it is laid out: a paragraph's text, or the lines of a list. */
  const blocks = async (answer: TodayAnswerDto, lang?: 'ko') => {
    await note(answer, lang);
    return [...container.querySelector('[data-testid="todayAnswerNote"]')!.children].map((el) =>
      el.tagName === 'UL' ? [...el.children].map((li) => li.textContent) : el.textContent,
    );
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
      'before-morning': "It is before the morning run: today's orders come with it.",
      'no-price': 'There is no price of today yet. The orders follow when there is one.',
      'no-close': 'There is no last close yet, so no orders go out now. Run the morning pipeline again once there is one.',
      'prices-pending': 'Answered. The orders follow when the prices of TQQQ are corrected.',
      'deleted-fills': 'You deleted fills to answer. Book them again. The next orders come tomorrow morning.',
      'own-pause': 'You paused this run today after its orders went out. The next orders come tomorrow morning.',
      'already-out': "Today's orders have gone out or are on their way. If none arrive, see this page.",
      'split-open': 'A split is open for this run, so no orders go out. Answer it or press Resume on this page, or with the buttons of the pause message.',
      'ladder-stands': 'No new ladder goes out for this cycle. Orders you have for it stand: place again only what you cancelled. See what is left on this page.',
      blocked: 'No new orders go out now. See this page.',
      'no-more-passes': 'There is no price of today, and the app has stopped trying for today. Place by hand what you still want today. The next orders come on the next trading morning.',
      'step-due': 'The next cycle step comes with the next morning message.',
      failed: "The run goes on, but today's orders could not be sent. See this page.",
    } as const;
    for (const [code, text] of Object.entries(why)) expect(await note({ kind: 'none', why: code as keyof typeof why })).toBe(text);
    // no text of their own: nothing is shown
    expect(await note({ kind: 'none', why: 'inactive' })).toBe('');
  });

  it('today\'s fill on a run page: the voided orders and the ones after the split are two lists', async () => {
    expect(await blocks(TODAY_FILL)).toEqual([FILL_HEAD, VOIDED, ['BUY LOC 14 @ 61.20'], SPLIT, ['BUY LOC 28 @ 30.60'], FILL_TAIL]);
  });

  it('the new orders, written as the voided ones, as Telegram says them', async () => {
    const fill = TODAY_FILL as Extract<TodayAnswerDto, { kind: 'fill' }>;
    // no new figures with a ratio: less than one share is left, so there is no new order to list
    expect(await blocks({ ...fill, voided: [BUY_LOC, SELL_LIMIT] })).toEqual([
      FILL_HEAD, VOIDED, ['BUY LOC 14 @ 61.20', 'SELL limit 30 @ 66.00'], SPLIT, ['BUY LOC 28 @ 30.60'], FILL_TAIL,
    ]);
    // none left at all: no word of the split
    expect(await blocks({ ...fill, voided: [SELL_LIMIT] })).toEqual([FILL_HEAD, VOIDED, ['SELL limit 30 @ 66.00'], FILL_TAIL]);
    // without a ratio there is none either
    expect(await blocks({ ...fill, voided: [SELL_LIMIT], numerator: null, denominator: null })).toEqual([FILL_HEAD, VOIDED, ['SELL limit 30 @ 66.00'], FILL_TAIL]);
    // nothing voided: neither list
    expect(await blocks({ ...fill, voided: [] })).toEqual([FILL_HEAD, FILL_TAIL]);
    // a market order has no price; a stop has one
    expect(await blocks({ ...fill, voided: [{ side: 'sell', type: 'market', shares: 3, price: null, then: { shares: 6, price: null } }] }))
      .toEqual([FILL_HEAD, VOIDED, ['SELL market 3'], SPLIT, ['SELL market 6'], FILL_TAIL]);
  });

  it('a runs list keeps one sentence for each reason, today\'s fill included', async () => {
    const fill = TODAY_FILL as Extract<TodayAnswerDto, { kind: 'fill' }>;
    const today: TodayAnswerDto = { ...fill, voided: [BUY_LOC, SELL_LIMIT] };
    await act(async () => root.render(d(LangProvider, null, d(TodayAnswerGroups, { runs: [{ name: 'A', ticker: 'TQQQ', today }] }))));
    expect(container.textContent).toBe(
      `${FILL_HEAD} ${VOIDED} BUY LOC 14 @ 61.20, SELL limit 30 @ 66.00. ${SPLIT} BUY LOC 28 @ 30.60. ${FILL_TAIL} (A)`,
    );
    expect(container.querySelector('ul')).toBeNull();
  });

  it('a fill that waits for his confirmation is not worded as booked', async () => {
    const fill = TODAY_FILL as Extract<TodayAnswerDto, { kind: 'fill' }>;
    const waiting = { ...fill, voided: [], fills: [{ ...fill.fills[0]!, waiting: true }] };
    expect(await note(waiting)).toContain('You have a fill of today: SELL 30 @ 66.00 (waiting in Pending).');
    expect(await note(waiting, 'ko')).toContain('매도 30 @ 66.00 (대기 목록에 있음)');
  });

  it('is worded in Korean', async () => {
    expect(await note({ kind: 'sent', same: true }, 'ko')).toBe('바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.');
  });

  // the Telegram catalog's words (`today-*`, ko): one fact, one sentence
  it('gives the reasons and today\'s fill in Telegram\'s Korean words', async () => {
    const why = {
      'after-close': '오늘 주문을 넣기에는 늦었습니다. 장이 마감되었습니다. 다음 주문은 내일 아침에 옵니다.',
      'not-trading': '오늘은 휴장입니다. 다음 주문은 다음 거래일 아침에 옵니다.',
      'before-morning': '아직 아침 작업 전입니다. 오늘 주문은 아침 작업에서 옵니다.',
      'no-price': '아직 오늘 가격이 없습니다. 가격이 생기면 주문을 보냅니다.',
      'no-close': '아직 최근 종가가 없어 지금은 주문을 보내지 않습니다. 종가가 생기면 아침 파이프라인을 다시 실행하세요.',
      'prices-pending': '답했습니다. TQQQ 가격이 정정되면 주문을 보냅니다.',
      'deleted-fills': '답하려고 삭제한 체결이 있습니다. 다시 기록하세요. 다음 주문은 내일 아침에 옵니다.',
      'own-pause': '오늘 주문이 나간 뒤에 직접 일시정지한 런입니다. 다음 주문은 내일 아침에 옵니다.',
      'already-out': '오늘 주문은 이미 보냈거나 보내는 중입니다. 받지 못했다면 이 페이지를 확인하세요.',
      'split-open': '이 런에 처리하지 않은 분할이 있어 주문을 보내지 않습니다. 이 페이지나 일시정지 메시지의 버튼으로 답하거나 재개를 누르세요.',
      'ladder-stands': '이번 사이클의 새 사다리는 보내지 않습니다. 이번 사이클에 넣은 주문은 그대로 두고, 취소한 주문만 다시 넣으세요. 남은 주문은 이 페이지에서 확인하세요.',
      blocked: '지금은 새 주문을 보내지 않습니다. 이 페이지를 확인하세요.',
      'no-more-passes': '오늘 가격이 없고, 앱은 오늘 더 이상 시도하지 않습니다. 오늘 넣을 주문은 직접 넣으세요. 다음 주문은 다음 거래일 아침에 옵니다.',
      'step-due': '다음 사이클 단계는 다음 아침 메시지로 옵니다.',
      failed: '런은 이어지지만 오늘 주문을 보내지 못했습니다. 이 페이지를 확인하세요.',
    } as const;
    for (const [code, text] of Object.entries(why)) expect(await note({ kind: 'none', why: code as keyof typeof why }, 'ko')).toBe(text);
    expect(await blocks(TODAY_FILL, 'ko')).toEqual([
      '오늘 체결이 있습니다: 매도 30 @ 66.00. 장부에는 내일부터 반영되므로 오늘은 새 주문 목록을 만들지 않습니다.',
      '취소 대상(분할 전 가격):', ['매수 LOC 14 @ 61.20'], '분할 비율 2대 1:', ['매수 LOC 28 @ 30.60'],
      '오늘 넣을 주문은 직접 넣으세요. 다음 주문은 내일 아침에 옵니다.',
    ]);
  });
});

describe('RunSplitNote', () => {
  it('a new list that replaces one names the old list to cancel first', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const run = { ticker: 'SOXL', status: 'active', pauseCause: null } as const;
    const shown = async (today: TodayAnswerDto, props: { replacesAt?: string | null; today?: string }) => {
      await act(async () => root.render(d(LangProvider, null, d(RunSplitNote, { note: { today }, run, ...props }))));
      return container.textContent;
    };
    const sent = 'New orders for today have been sent.';
    const replacing = 'New orders for today have been sent. They replace the list of 04:30 ET: cancel that one first, see "Orders for 2026-12-29" below.';
    // the server sends the New York time with no zone
    const of = { replacesAt: '04:30', today: '2026-12-29' };
    expect(await shown({ kind: 'sent', same: false }, of)).toBe(replacing);
    // the same orders: nothing to cancel first
    expect(await shown({ kind: 'sent', same: true }, of)).toBe('Nothing changed. Place again only what you cancelled.');
    expect(await shown({ kind: 'sent', same: false }, { replacesAt: null, today: '2026-12-29' })).toBe(sent);
    expect(await shown({ kind: 'sent', same: false }, {})).toBe(sent);
    await act(async () => root.unmount());
  });

  it('words the next denied split in both languages', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const run = { ticker: 'SOXL', status: 'paused', pauseCause: 'split' } as const;
    const note = { key: 'splitPause.oneMore', params: { ticker: 'SOXL', num: 3, den: 1, day: '2026-12-09' } };
    for (const [lang, text] of [
      ['en', 'Your "no split" stands. One more split waits for your answer: SOXL 3 for 1 on 2026-12-09. The run stays paused.'],
      ['ko', '"분할 없음"은 그대로입니다. 답할 분할이 하나 더 있습니다: SOXL 3대 1, 2026-12-09. 런은 일시정지 상태입니다.'],
    ] as const) {
      localStorage.setItem('st-lang', lang);
      await act(async () => root.render(null));
      await act(async () => root.render(d(LangProvider, null, d(RunSplitNote, { note, run }))));
      expect(container.textContent).toBe(text);
    }
    await act(async () => root.unmount());
    localStorage.removeItem('st-lang');
  });
});
