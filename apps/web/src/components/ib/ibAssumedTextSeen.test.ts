// The status words of an assumed day's rows: where a take-profit's price was seen, and the one text of an uncertain order.
import { describe, expect, it } from 'bun:test';

import type { IbAssumedRowDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_ROW_UNCERTAIN } from '../../testing/ibAssumed';
import { SEEN_0400, SEEN_1000, SEEN_1730 } from '../../testing/ibEarly';
import { assumedOutcomeText } from './ibAssumedText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const TAKE_PROFIT: IbAssumedRowDto = {
  side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, remarks: [],
  outcome: 'filled', fillPrice: '730400', feeCents: 31, place: 'before-close', seen: SEEN_1000,
};

describe('assumedOutcomeText of a take-profit seen in a candle', () => {
  it('says the half hour and the session', () => {
    expect(assumedOutcomeText(en, TAKE_PROFIT)).toBe('filled (price reached in the half hour from 10:00 ET, regular session)');
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, seen: SEEN_0400 })).toBe('filled (price reached in the half hour from 04:00 ET, pre-market)');
  });

  it('says so when the place is after the close', () => {
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, place: 'after-close', seen: SEEN_1730 })).toBe(
      'filled (price reached in the half hour from 17:30 ET, after hours, after the close)',
    );
  });

  it('has Korean words with no key or placeholder left', () => {
    const cases = [
      { row: TAKE_PROFIT, clock: '10:00' },
      { row: { ...TAKE_PROFIT, place: 'after-close' as const, seen: SEEN_1730 }, clock: '17:30' },
    ];
    for (const { row, clock } of cases) {
      const text = assumedOutcomeText(ko, row);
      expect(text).toContain(clock);
      expect(text).not.toMatch(/[{}]|ib\./);
    }
  });
});

describe('assumedOutcomeText of the other filled rows', () => {
  it('keeps "filled {shares} @ {price}" for a row seen in the day high, a close fill and a row with no place or seen at all', () => {
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, seen: { by: 'day-high' } })).toBe('filled 6 @ $73.04');
    expect(assumedOutcomeText(en, { ...TAKE_PROFIT, place: 'close', seen: null })).toBe('filled 6 @ $73.04');
    const { place: _place, seen: _seen, ...older } = TAKE_PROFIT;
    expect(assumedOutcomeText(en, older as IbAssumedRowDto)).toBe('filled 6 @ $73.04');
  });
});

describe('assumedOutcomeText of an uncertain order', () => {
  it('has one text, whatever the day stored', () => {
    expect(assumedOutcomeText(en, IB_ROW_UNCERTAIN)).toBe('uncertain (not reached while the order was live, as far as the stored prices show)');
    expect(assumedOutcomeText(ko, IB_ROW_UNCERTAIN)).toBe('불확실 (저장된 가격으로는 주문이 유효한 동안 도달하지 않음)');
  });

  it('has no key for the old "no high" wording', () => {
    expect(lookup('en', 'ib.assumed.outcome.uncertainNoHigh')).toBe('ib.assumed.outcome.uncertainNoHigh');
  });
});
