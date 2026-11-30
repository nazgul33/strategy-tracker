import { describe, expect, it } from 'bun:test';

import type { IbAssumedFlag, IbAssumedOutcome, IbAssumedRowDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET, IB_SETTLE_RESULT } from '../../testing/ibAssumed';
import { assumedDayHead, assumedFlagText, assumedOutcomeText, assumedThrough, countText, foldAssumedRows, settleResultTexts } from './ibAssumedText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const ladder = (outcome: IbAssumedOutcome): IbAssumedRowDto => ({ ...IB_DAY_FILLED.rows[2]!, outcome });
const shape = (rows: IbAssumedRowDto[]) => foldAssumedRows(rows).map((line) => ('folded' in line ? line.folded : line.row.outcome));

describe('assumedDayHead', () => {
  it('names the date with the close and the high, the close alone, or the date alone', () => {
    expect(assumedDayHead(en, IB_DAY_FILLED)).toBe('2026-12-07 · close $60.00 · high $61.20');
    expect(assumedDayHead(en, IB_DAY_QUIET)).toBe('2026-12-09 · close $65.00');
    expect(assumedDayHead(en, IB_DAY_NO_CLOSE)).toBe('2026-12-08');
    expect(assumedDayHead(en, { ...IB_DAY_NO_CLOSE, high: '612000' })).toBe('2026-12-08');
  });
});

describe('assumedOutcomeText', () => {
  it('words each outcome, a filled one with its shares and fill price', () => {
    const texts = IB_DAY_FILLED.rows.map((row) => assumedOutcomeText(en, row, IB_DAY_FILLED));
    expect(texts[0]).toBe('filled 3 @ $60.00');
    expect(texts[2]).toBe('not filled');
    expect(texts[5]).toBe('not placed (outside the acceptance range)');
    expect(texts[7]).toBe('uncertain (not reached in the regular session)');
    expect(assumedOutcomeText(en, { ...IB_DAY_FILLED.rows[7]!, outcome: 'booked' }, IB_DAY_FILLED)).toBe('booked by you');
  });

  it('says of an uncertain order of a day with no stored high that the close did not reach it', () => {
    const uncertain = IB_DAY_FILLED.rows[7]!;
    const noHigh = { ...IB_DAY_FILLED, high: null };
    expect(assumedOutcomeText(en, uncertain, noHigh)).toBe('uncertain (the close did not reach it)');
    expect(assumedOutcomeText(en, uncertain, IB_DAY_FILLED)).toBe('uncertain (not reached in the regular session)');
    expect(assumedOutcomeText(en, { ...uncertain, outcome: 'not-filled' }, noHigh)).toBe('not filled');
    expect(assumedOutcomeText(ko, uncertain, noHigh)).toBe('불확실 (종가가 도달하지 않음)');
  });

  it('has words for every outcome in both languages', () => {
    const outcomes: IbAssumedOutcome[] = ['filled', 'not-filled', 'uncertain', 'not-placed', 'booked'];
    for (const t of [en, ko]) {
      for (const outcome of outcomes) expect(assumedOutcomeText(t, { ...IB_DAY_FILLED.rows[0]!, outcome }, IB_DAY_FILLED)).not.toContain('ib.assumed');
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
    expect(countText(en, 'ib.assumed.filledAs', 2)).toBe('Filled as assumed (2 days)');
    expect(countText(en, 'ib.assumed.filledAs', 1)).toBe('Filled as assumed (1 day)');
    expect(countText(en, 'ib.pendingRunLine', 4)).toBe('4 days to settle');
    expect(countText(en, 'ib.pendingRunLine', 1)).toBe('1 day to settle');
  });
});

describe('assumedThrough', () => {
  it('is the newest day without a flag, whatever the order, and null without one', () => {
    expect(assumedThrough([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET])).toBe('2026-12-09');
    expect(assumedThrough([IB_DAY_QUIET, IB_DAY_FILLED])).toBe('2026-12-09');
    expect(assumedThrough([IB_DAY_FILLED, IB_DAY_MISFIT])).toBe('2026-12-07');
    expect(assumedThrough([IB_DAY_NO_CLOSE])).toBeNull();
    expect(assumedThrough([])).toBeNull();
  });
});

describe('settleResultTexts', () => {
  it('lists the booked days with their fill counts, then the days left', () => {
    expect(settleResultTexts(en, IB_SETTLE_RESULT)).toEqual([
      'Booked: 2026-12-07 (2 fills), 2026-12-09 (nothing filled).',
      'Left for you to book: 2026-12-08.',
    ]);
  });

  it('words one fill, and leaves the second line out when no day is left', () => {
    expect(settleResultTexts(en, { days: [{ date: '2026-12-07', fills: 1 }], left: [], fillIds: [31], resent: false })).toEqual(['Booked: 2026-12-07 (1 fill).']);
  });

  it('says what was left when no day was booked', () => {
    expect(settleResultTexts(en, { days: [], left: IB_SETTLE_RESULT.left, fillIds: [], resent: false })).toEqual(['Left for you to book: 2026-12-08.']);
  });

  it('says so when nothing was booked and nothing left', () => {
    expect(settleResultTexts(en, { days: [], left: [], fillIds: [], resent: false })).toEqual(['Nothing was left to book.']);
  });
});
