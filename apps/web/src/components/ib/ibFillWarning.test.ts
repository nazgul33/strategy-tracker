import { describe, expect, it } from 'bun:test';

import { lookup, type Lang } from '../../i18n/catalog';
import { IB_FILLS } from '../../testing/ibEntries';
import { fillSettleWarning, type IbWarnDay } from './ibFillWarning';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

// 2026-12-07 counts two assumed fills, 12-08 one, 12-09 none; the close of 12-10 is not in yet.
const DAYS: IbWarnDay[] = [
  { date: '2026-12-07', assumedFills: 2 },
  { date: '2026-12-08', assumedFills: 1 },
  { date: '2026-12-09', assumedFills: 0 },
  { date: '2026-12-10', assumedFills: null },
];

const SETTLES_TWO = 'Booking this settles 2026-12-07: its 2 assumed fills stop counting. To keep them, use Edit and book on the Pending tab.';
const SETTLES_ONE = 'Booking this settles 2026-12-08: its 1 assumed fill stops counting. To keep it, use Edit and book on the Pending tab.';
const SETTLES_OPEN =
  "Booking this settles 2026-12-10: nothing will be assumed for that day's other orders once its close is in. To book them together, use Edit and book on the Pending tab once the day has ended.";

const add = (filledOn: string, orderKind = '') => fillSettleWarning(en, DAYS, { filledOn, orderKind });

describe('fillSettleWarning', () => {
  it('words the day by the assumed fills it counts: several, one, or a close that is not in yet', () => {
    expect(add('2026-12-07')).toBe(SETTLES_TWO);
    expect(add('2026-12-08')).toBe(SETTLES_ONE);
    expect(add('2026-12-10')).toBe(SETTLES_OPEN);
  });

  it('says nothing for a day that counts no assumed fill: nothing is lost by settling it', () => {
    expect(add('2026-12-09')).toBeNull();
  });

  it('says nothing for a date that is not one of the days, and with no days at all', () => {
    expect(add('2026-12-04')).toBeNull();
    expect(add('')).toBeNull();
    expect(fillSettleWarning(en, [], { filledOn: '2026-12-07', orderKind: '' })).toBeNull();
  });

  it('says nothing for a take-profit fill, which does not settle its day, and warns for every other kind', () => {
    expect(add('2026-12-07', 'take-profit')).toBeNull();
    expect(add('2026-12-10', 'take-profit')).toBeNull();
    for (const kind of ['main', 'average', 'ladder', 'quarter', 'reverse-sell', 'reverse-buy']) expect(add('2026-12-07', kind)).toBe(SETTLES_TWO);
  });

  it('says nothing when the fill being edited already settles its own day', () => {
    const stored = { filledOn: '2026-12-07', orderKind: 'main' };
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: 'main' }, stored)).toBeNull();
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: 'quarter' }, stored)).toBeNull();
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: '' }, { ...stored, orderKind: null })).toBeNull();
  });

  it('reads the stored date of the edited fill as a date, whatever follows it', () => {
    const stored = { ...IB_FILLS[0]!, filledOn: '2026-12-07T00:00:00.000Z' };
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: 'main' }, stored)).toBeNull();
  });

  it('warns when an edit moves the fill to another unsettled day', () => {
    const stored = { filledOn: '2026-12-04', orderKind: 'main' };
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-08', orderKind: 'main' }, stored)).toBe(SETTLES_ONE);
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-08', orderKind: 'main' }, { ...stored, filledOn: '2026-12-07' })).toBe(SETTLES_ONE);
  });

  it('warns when an edit turns a take-profit fill into another kind, and not while it stays one', () => {
    const stored = { filledOn: '2026-12-07', orderKind: 'take-profit' };
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: 'take-profit' }, stored)).toBeNull();
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: 'quarter' }, stored)).toBe(SETTLES_TWO);
    expect(fillSettleWarning(en, DAYS, { filledOn: '2026-12-07', orderKind: '' }, stored)).toBe(SETTLES_TWO);
  });

  it('has the three texts in Korean, with the date and the count filled in', () => {
    const texts = ['2026-12-07', '2026-12-08', '2026-12-10'].map((filledOn) => fillSettleWarning(ko, DAYS, { filledOn, orderKind: '' })!);
    texts.forEach((text, i) => {
      expect(text).toContain(['2026-12-07', '2026-12-08', '2026-12-10'][i]!);
      expect(text).not.toMatch(/[{}]|ib\.fill/);
      expect(text).toContain('확인 대기 탭');
      expect(text).toContain('수정 후 기록');
    });
    expect(texts[0]).toContain('2건');
    expect(texts[1]).toContain('1건');
    expect(new Set(texts).size).toBe(3);
  });
});
