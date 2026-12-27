import { describe, expect, it } from 'bun:test';

// ibAssumedText: an assumed row's outcome, the mark of "Edit and book", the day's flag, the folded ladder rows and the counts.
import type { IbAssumedFlag, IbAssumedOutcome, IbAssumedRowDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { SEEN_0400, SEEN_1000, SEEN_1730 } from '../../testing/ibEarly';
import { assumedFlagText, assumedMarkText, assumedOutcomeText, countText, foldAssumedRows } from './ibAssumedText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const ladder = (outcome: IbAssumedOutcome): IbAssumedRowDto => ({ ...IB_DAY_FILLED.rows[2]!, outcome });
const shape = (rows: IbAssumedRowDto[]) => foldAssumedRows(rows).map((line) => ('folded' in line ? line.folded : line.row.outcome));

const TAKE_PROFIT: IbAssumedRowDto = {
  side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, remarks: [],
  outcome: 'filled', fillPrice: '730400', feeCents: 31, place: 'before-close', seen: SEEN_1000,
};

describe('assumedOutcomeText', () => {
  it('words each outcome, a filled one with its shares and fill price', () => {
    const texts = IB_DAY_FILLED.rows.map((row) => assumedOutcomeText(en, row));
    expect(texts[0]).toBe('filled 3 @ $60.00');
    expect(texts[2]).toBe('not filled');
    expect(texts[5]).toBe('not placed (outside the acceptance range)');
    expect(texts[7]).toBe('uncertain (not reached while the order was live, as far as the stored prices show)');
    expect(assumedOutcomeText(en, { ...IB_DAY_FILLED.rows[7]!, outcome: 'booked' })).toBe('booked by you');
  });

  it('words a take-profit seen in a candle by the half hour and the session, also after the close', () => {
    expect(assumedOutcomeText(en, TAKE_PROFIT)).toBe('filled (price reached in the half hour from 10:00 ET, regular session)');
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, seen: SEEN_0400 })).toBe('filled (price reached in the half hour from 04:00 ET, pre-market)');
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, place: 'after-close', seen: SEEN_1730 })).toBe(
      'filled (price reached in the half hour from 17:30 ET, after hours, after the close)',
    );
  });

  it('keeps "filled {shares} @ {price}" for a row seen in the day high, a close fill and a row with no place or seen at all', () => {
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, seen: { by: 'day-high' } })).toBe('filled 6 @ $73.04');
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, place: 'close', seen: null })).toBe('filled 6 @ $73.04');
    const { place: _place, seen: _seen, ...older } = TAKE_PROFIT;
    expect(assumedOutcomeText(en, older as IbAssumedRowDto)).toBe('filled 6 @ $73.04');
  });

  it('has words for every outcome in both languages, the candle ones with their clock time', () => {
    const outcomes: IbAssumedOutcome[] = ['filled', 'not-filled', 'uncertain', 'not-placed', 'booked'];
    for (const t of [en, ko]) {
      for (const outcome of outcomes) expect(assumedOutcomeText(t, { ...IB_DAY_FILLED.rows[0]!, outcome })).not.toContain('ib.assumed');
    }
    for (const [row, clock] of [[TAKE_PROFIT, '10:00'], [{ ...TAKE_PROFIT, place: 'after-close', seen: SEEN_1730 }, '17:30']] as const) {
      const text = assumedOutcomeText(ko, row);
      expect(text).toContain(clock);
      expect(text).not.toMatch(/[{}]|ib\./);
    }
  });
});

describe('assumedMarkText', () => {
  const DAY = { high: '612000', closePending: false };
  const NO_HIGH = { high: null, closePending: false };
  const PENDING = { high: null, closePending: true };
  const mark = (outcome: IbAssumedRowDto['outcome'], highReached?: boolean) => ({ outcome, ...(highReached === undefined ? {} : { highReached }) });
  const NOT_REACHED = ['Unlikely to have filled: no stored price of the day reached it', '체결 가능성 낮음: 그날 저장된 가격 중 도달한 것이 없음'] as const;
  const REACHED = [
    "Not known: the day's high reached it, but not while this order was live",
    '알 수 없음: 그날 고가가 이 가격에 도달했지만, 이 주문이 걸려 있던 동안은 아님',
  ] as const;

  it('words a filled order by how likely it filled, a placed-or-booked one by its outcome, an uncertain one by what is known', () => {
    const cases = [
      ['filled', mark('filled'), DAY, ['Likely filled', '체결 가능성 높음']],
      ['not filled', mark('not-filled'), DAY, ['Unlikely to have filled', '체결 가능성 낮음']],
      ['not placed', mark('not-placed'), DAY, ['not placed (outside the acceptance range)', '내지 않음 (주문가 허용 범위 밖)']],
      ['booked', mark('booked'), DAY, ['booked by you', '직접 기록함']],
      ['the high reached it', mark('uncertain', true), DAY, REACHED],
      ['a stored high', mark('uncertain'), DAY, NOT_REACHED],
      ['a stored high not reaching it', mark('uncertain', false), DAY, NOT_REACHED],
      ['nothing known', mark('uncertain'), NO_HIGH, ['Not known', '알 수 없음']],
      ['no close', mark('uncertain'), PENDING, ['Not known: the close is not stored yet', '알 수 없음: 종가가 아직 저장되지 않음']],
      // The high reaching the order comes before the close not being stored.
      ['the high reached it, no close', mark('uncertain', true), PENDING, REACHED],
    ] as const;
    for (const [name, row, day, [english, korean]] of cases) {
      expect(assumedMarkText(en, row, day), name).toBe(english);
      expect(assumedMarkText(ko, row, day), name).toBe(korean);
    }
  });

  it('has Korean words for every outcome on every kind of day, with no key or placeholder left', () => {
    for (const outcome of ['filled', 'not-filled', 'uncertain', 'not-placed', 'booked'] as const) {
      for (const day of [DAY, NO_HIGH, PENDING]) expect(assumedMarkText(ko, mark(outcome), day)).not.toMatch(/[{}]|ib\./);
    }
  });
});

describe('assumedFlagText', () => {
  it('words the four flags', () => {
    expect(assumedFlagText(en, 'no-close')).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
    expect(assumedFlagText(en, 'misfit')).toBe("The books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills.");
    const flags: IbAssumedFlag[] = ['misfit', 'old-cycle', 'no-close', 'bad-log'];
    for (const t of [en, ko]) for (const flag of flags) expect(assumedFlagText(t, flag)).not.toContain('ib.assumed');
  });
});

describe('foldAssumedRows', () => {
  it('folds a run of ladder rows that are not filled and keeps every other row', () => {
    expect(shape(IB_DAY_FILLED.rows)).toEqual(['filled', 'filled', 3, 'not-placed', 'not-filled', 'uncertain']);
  });

  it('folds only neighbours: a row between two ladder rows splits them', () => {
    expect(shape([ladder('not-filled'), ladder('not-placed'), ladder('not-filled'), ladder('not-filled')])).toEqual([1, 'not-placed', 2]);
  });

  it('does not fold a ladder row with another outcome, or another kind that is not filled', () => {
    const quarter = IB_DAY_FILLED.rows[6]!;
    expect(shape([ladder('filled'), ladder('uncertain'), quarter, quarter])).toEqual(['filled', 'uncertain', 'not-filled', 'not-filled']);
    expect(shape([])).toEqual([]);
  });
});

describe('countText', () => {
  it('uses the form for one when the count is 1', () => {
    expect(countText(en, 'ib.assumed.ladderNotFilled', 3)).toBe('3 ladder rows not filled');
    expect(countText(en, 'ib.assumed.ladderNotFilled', 1)).toBe('1 ladder row not filled');
    expect(countText(en, 'ib.assumed.banner', 2)).toBe('2 days are waiting to be settled.');
    expect(countText(en, 'ib.assumed.banner', 1)).toBe('1 day is waiting to be settled.');
    expect(countText(en, 'ib.pendingRunLine', 4)).toBe('4 days wait to be settled');
    expect(countText(en, 'ib.pendingRunLine', 1)).toBe('1 day waits to be settled');
  });
});
