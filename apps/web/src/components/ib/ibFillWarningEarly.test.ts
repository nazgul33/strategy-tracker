// fillSettleWarning: the sentence about an early take-profit that a fill of another kind takes away.
import { describe, expect, it } from 'bun:test';

import { lookup, type Lang } from '../../i18n/catalog';
import { IB_FILLS } from '../../testing/ibEntries';
import { ibEarly } from '../../testing/ibEarly';
import { fillSettleWarning, type IbWarnDay } from './ibFillWarning';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const DAYS: IbWarnDay[] = [
  { date: '2026-12-07', assumedFills: 2 },
  { date: '2026-12-08', assumedFills: null },
];
const OPEN =
  "Booking this settles 2026-12-08: nothing will be assumed for that day's other orders once its close is in. To book them together, wait for the close and use Edit and book on the Pending tab.";
const EARLY = 'The take-profit assumed for that day will no longer count.';

describe('fillSettleWarning with an early day', () => {
  it('follows the warning of the day with the sentence, for a fill of another kind', () => {
    const early = [ibEarly({ date: '2026-12-08' })];
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-08', orderKind: 'quarter' }, undefined, early)).toBe(`${OPEN} ${EARLY}`);
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-08', orderKind: '' }, undefined, early)).toBe(`${OPEN} ${EARLY}`);
  });

  it('is not added for a take-profit fill, a misfit or booked early day, another date or no early day', () => {
    const args = { filledOn: '2026-12-08', orderKind: 'quarter' };
    expect(fillSettleWarning(en, DAYS, { ...args, orderKind: 'take-profit' }, undefined, [ibEarly({ date: '2026-12-08' })])).toBeNull();
    for (const why of ['misfit', 'booked'] as const) {
      expect(fillSettleWarning(en, DAYS, args, undefined, [ibEarly({ date: '2026-12-08', why })])).toBe(OPEN);
    }
    expect(fillSettleWarning(en, DAYS, args, undefined, [ibEarly({ date: '2026-12-07' })])).toBe(OPEN);
    expect(fillSettleWarning(en, DAYS, args, undefined, [])).toBe(OPEN);
    expect(fillSettleWarning(en, DAYS, args)).toBe(OPEN);
  });

  it('is not added to an edit of a fill that already settles its own day with the date unchanged', () => {
    const stored = { ...IB_FILLS[0]!, filledOn: '2026-12-08', orderKind: 'main' };
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-08', orderKind: 'main' }, stored, [ibEarly({ date: '2026-12-08' })])).toBeNull();
  });

  it('is said alone when the day has no other warning to give', () => {
    expect(fillSettleWarning(en, [], { filledOn: '2026-12-08', orderKind: 'main' }, undefined, [ibEarly({ date: '2026-12-08' })])).toBe(EARLY);
  });

  it('has Korean words with no key or placeholder left', () => {
    const text = fillSettleWarning(ko, DAYS, { filledOn: '2026-12-08', orderKind: 'main' }, undefined, [ibEarly({ date: '2026-12-08' })])!;
    expect(text).not.toMatch(/[{}]|ib\./);
    expect(text).toContain(lookup('ko', 'ib.fill.settlesEarly'));
  });
});
