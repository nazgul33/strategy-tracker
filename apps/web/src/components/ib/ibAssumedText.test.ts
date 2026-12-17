import { describe, expect, it } from 'bun:test';

import type { IbAssumedFlag, IbAssumedOutcome, IbAssumedRowDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { assumedFlagText, assumedOutcomeText, countText, foldAssumedRows } from './ibAssumedText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const ladder = (outcome: IbAssumedOutcome): IbAssumedRowDto => ({ ...IB_DAY_FILLED.rows[2]!, outcome });
const shape = (rows: IbAssumedRowDto[]) => foldAssumedRows(rows).map((line) => ('folded' in line ? line.folded : line.row.outcome));

describe('assumedOutcomeText', () => {
  it('words each outcome, a filled one with its shares and fill price', () => {
    const texts = IB_DAY_FILLED.rows.map((row) => assumedOutcomeText(en, row));
    expect(texts[0]).toBe('filled 3 @ $60.00');
    expect(texts[2]).toBe('not filled');
    expect(texts[5]).toBe('not placed (outside the acceptance range)');
    expect(texts[7]).toBe('uncertain (not reached while the order was live, as far as the stored prices show)');
    expect(assumedOutcomeText(en, { ...IB_DAY_FILLED.rows[7]!, outcome: 'booked' })).toBe('booked by you');
  });

  it('has words for every outcome in both languages', () => {
    const outcomes: IbAssumedOutcome[] = ['filled', 'not-filled', 'uncertain', 'not-placed', 'booked'];
    for (const t of [en, ko]) {
      for (const outcome of outcomes) expect(assumedOutcomeText(t, { ...IB_DAY_FILLED.rows[0]!, outcome })).not.toContain('ib.assumed');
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
