import { describe, expect, it } from 'bun:test';

import { lookup, type Lang } from '../../i18n/catalog';
import { ibPlan } from '../../testing/ib';
import { SEEN_0400, SEEN_1730, ibEarly } from '../../testing/ibEarly';
import { earlyNote, earlyOnPlanDay, earlyPendingText, notCountedYetText, sessionText } from './ibSeenText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

describe('sessionText', () => {
  it('words the three sessions', () => {
    expect(['pre', 'regular', 'post'].map((s) => sessionText(en, s as 'pre'))).toEqual(['pre-market', 'regular session', 'after hours']);
    expect(['pre', 'regular', 'post'].map((s) => sessionText(ko, s as 'pre'))).toEqual(['프리마켓', '정규장', '애프터마켓']);
  });
});

describe('earlyNote', () => {
  it('says where the price was reached and that it is assumed filled, with the half hour in New York time', () => {
    expect(earlyNote(en, ibEarly())).toBe('Price reached in the half hour from 10:00 ET (regular session); assumed filled.');
    expect(earlyNote(en, ibEarly({ seen: SEEN_1730, place: 'after-close' }))).toBe('Price reached in the half hour from 17:30 ET (after hours); assumed filled.');
    expect(earlyNote(en, ibEarly({ seen: SEEN_0400 }))).toBe('Price reached in the half hour from 04:00 ET (pre-market); assumed filled.');
  });

  it('says that nothing is assumed when the price was reached and the books do not fit', () => {
    expect(earlyNote(en, ibEarly({ why: 'misfit' }))).toBe(
      "Price reached in the half hour from 10:00 ET (regular session); nothing is assumed, because it does not fit this run's fills.",
    );
  });

  it('says nothing for a booked take-profit', () => {
    expect(earlyNote(en, ibEarly({ why: 'booked' }))).toBeNull();
  });

  it('can name the order it is about', () => {
    expect(earlyNote(en, ibEarly(), true)).toBe(
      'Take profit 6 @ $73.04. Price reached in the half hour from 10:00 ET (regular session); assumed filled.',
    );
  });

  it('has Korean words with no key or placeholder left', () => {
    for (const why of ['assumed', 'misfit'] as const) {
      for (const named of [false, true]) {
        const text = earlyNote(ko, ibEarly({ why }), named)!;
        expect(text).toContain('10:00');
        expect(text).not.toMatch(/[{}]|ib\./);
      }
    }
  });
});

describe('earlyPendingText', () => {
  it('names the day, where the price was reached and that the rest is judged at the close', () => {
    expect(earlyPendingText(en, ibEarly())).toBe(
      '2026-12-08: take-profit assumed filled (price reached in the half hour from 10:00 ET, regular session); the rest is judged at the close.',
    );
    expect(earlyPendingText(en, ibEarly({ seen: SEEN_1730, place: 'after-close' }))).toBe(
      '2026-12-08: take-profit assumed filled (price reached in the half hour from 17:30 ET, after hours); the rest is judged at the close.',
    );
    expect(earlyPendingText(ko, ibEarly())).not.toMatch(/[{}]|ib\./);
  });
});

describe('notCountedYetText', () => {
  const NOT_YET = "The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet.";
  const NOT_YET_EARLY =
    "The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet, except its take-profit, which is assumed filled.";

  it('is the plain line when no early take-profit of that day is assumed', () => {
    expect(notCountedYetText(en, ibPlan({ notCountedYet: '2026-12-07' }))).toBe(NOT_YET);
    expect(notCountedYetText(en, ibPlan({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-08' })] }))).toBe(NOT_YET);
    for (const why of ['misfit', 'booked'] as const) {
      expect(notCountedYetText(en, ibPlan({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-07', why })] }))).toBe(NOT_YET);
    }
  });

  it('adds the take-profit when the day it names is an early day whose take-profit is assumed', () => {
    expect(notCountedYetText(en, ibPlan({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-07' })] }))).toBe(NOT_YET_EARLY);
    expect(notCountedYetText(ko, ibPlan({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-07' })] }))).not.toMatch(/[{}]|ib\./);
  });

  it('is null with no such day, and reads a plan that has no early list', () => {
    expect(notCountedYetText(en, ibPlan({ notCountedYet: null }))).toBeNull();
    const { early: _early, ...old } = ibPlan({ notCountedYet: '2026-12-07' });
    expect(notCountedYetText(en, old as never)).toBe(NOT_YET);
  });
});

describe('earlyOnPlanDay', () => {
  it('is the early day dated the plan day, or none', () => {
    const plan = ibPlan({ date: '2026-12-08', early: [ibEarly({ date: '2026-12-07' }), ibEarly({ date: '2026-12-08', why: 'misfit' })] });
    expect(earlyOnPlanDay(plan)!.why).toBe('misfit');
    expect(earlyOnPlanDay(ibPlan({ date: '2026-12-08', early: [ibEarly({ date: '2026-12-07' })] }))).toBeNull();
    expect(earlyOnPlanDay(ibPlan({ early: [] }))).toBeNull();
  });
});
