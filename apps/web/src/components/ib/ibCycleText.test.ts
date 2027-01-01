import { describe, expect, it } from 'bun:test';

import type { IbRunDayFilledDto } from '../../api.ib.cycles.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { assumedFlagText } from './ibAssumedText';
import { runFilledText, runSentText } from './ibCycleText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const t = tr('en');

const NONE: IbRunDayFilledDto = { booked: null, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false };
const sentPart = (part: 'limit' | 'close', at: string) => ({ part, at, price: '384000', source: 'premarket' as const });
const M = sentPart('limit', '2026-12-01T09:30:00.000Z');
const BOTH = [M, sentPart('close', M.at)];
const TWO = [sentPart('limit', '2026-12-01T09:31:00.000Z'), sentPart('close', '2026-12-01T15:03:00.000Z')];
const CANDLE = { by: 'candle', at: '2026-12-01T15:00:00.000Z', session: 'regular' } as const;

describe('runSentText', () => {
  const day = { cancelled: false, headKind: 'morning' } as const;

  it('shows the moment of two parts fixed at once one time, in New York time', () => {
    expect(runSentText(t, { ...day, sent: BOTH })).toBe('04:30 ET');
    expect(runSentText(t, { ...day, sent: [M] })).toBe('04:30 ET');
  });

  it('shows both moments of two parts fixed apart', () => {
    expect(runSentText(t, { ...day, sent: TWO })).toBe('04:31 ET · 10:03 ET');
  });

  it('a cancelled day says so after its times', () => {
    expect(runSentText(t, { ...day, sent: BOTH, cancelled: true })).toBe('04:30 ET · cancelled');
    expect(runSentText(t, { ...day, sent: TWO, cancelled: true })).toBe('04:31 ET · 10:03 ET · cancelled');
  });

  it('a day with no part says what its head row was, or "—" with none', () => {
    expect(runSentText(t, { ...day, sent: [], headKind: 'skipped' })).toBe('Skipped: no orders');
    expect(runSentText(t, { ...day, sent: [], headKind: 'paused' })).toBe('Paused');
    expect(runSentText(t, { ...day, sent: [], headKind: null })).toBe('—');
  });

  it('is in Korean for Korean', () => {
    const text = runSentText(tr('ko'), { ...day, sent: BOTH, cancelled: true });
    expect(text).toBe(`04:30 ET · ${lookup('ko', 'ib.cycles.sent.cancelled')}`);
    expect(text).not.toContain('cancelled');
  });
});

describe('runFilledText', () => {
  it('words the booked fills and the assumed ones apart, with the sim\'s words for the figures', () => {
    expect(runFilledText(t, { filled: { ...NONE, booked: { bought: 6, sold: 0 } }, sent: [M], cancelled: false })).toBe('booked bought 6');
    expect(runFilledText(t, { filled: { ...NONE, assumed: { bought: 6, sold: 0, takeProfit: null } }, sent: [M], cancelled: false })).toBe('assumed bought 6');
    expect(runFilledText(t, { filled: { ...NONE, booked: { bought: 2, sold: 3 } }, sent: [M], cancelled: false })).toBe('booked bought 2 · sold 3');
  });

  it('a booked sale is not said to be at the close; an assumed sale at the close still is', () => {
    expect(runFilledText(t, { filled: { ...NONE, booked: { bought: 0, sold: 3 } }, sent: [M], cancelled: false })).toBe('booked sold 3');
    expect(runFilledText(t, { filled: { ...NONE, assumed: { bought: 0, sold: 3, takeProfit: null } }, sent: [M], cancelled: false })).toBe('assumed sold 3 at the close');
  });

  it('an assumed day with nothing filled does not read "assumed nothing filled"', () => {
    const empty = { bought: 0, sold: 0, takeProfit: null };
    expect(runFilledText(t, { filled: { ...NONE, assumed: empty }, sent: [M], cancelled: false })).toBe('nothing filled');
    expect(runFilledText(t, { filled: { ...NONE, assumed: empty, notCountedYet: true }, sent: [M], cancelled: false })).toBe('not counted yet');
    expect(runFilledText(t, { filled: { ...NONE, assumed: { ...empty, takeProfit: { outcome: 'uncertain' } } }, sent: [M], cancelled: false })).toBe(
      'assumed take-profit not reached',
    );
  });

  it('an assumed take-profit is worded as the simulator words it', () => {
    const assumed = { bought: 0, sold: 0, takeProfit: { outcome: 'filled', shares: 27, place: 'before-close', seen: CANDLE } } as const;
    expect(runFilledText(t, { filled: { ...NONE, assumed }, sent: [M], cancelled: false })).toBe('assumed take-profit reached 10:00 ET (regular session): sold 27');
  });

  it('an early take-profit is named with its half hour and session', () => {
    expect(runFilledText(t, { filled: { ...NONE, early: { shares: 6, seen: CANDLE }, notCountedYet: true }, sent: [M], cancelled: false })).toBe(
      'take-profit 6 assumed (half hour from 10:00 ET, regular session) · not counted yet',
    );
  });

  it('a day whose close is not stored says so', () => {
    expect(runFilledText(t, { filled: { ...NONE, notCountedYet: true }, sent: [M], cancelled: false })).toBe('not counted yet');
  });

  it('the order day with orders out reads "orders out" in place of "nothing filled"; booked fills and an early take-profit come first', () => {
    const today = { ...NONE, orderDay: true };
    expect(runFilledText(t, { filled: today, sent: [M], cancelled: false })).toBe('orders out');
    expect(runFilledText(tr('ko'), { filled: today, sent: [M], cancelled: false })).not.toBe('orders out');
    expect(runFilledText(t, { filled: { ...today, booked: { bought: 6, sold: 0 } }, sent: [M], cancelled: false })).toBe('booked bought 6');
    expect(runFilledText(t, { filled: { ...today, early: { shares: 6, seen: CANDLE } }, sent: [M], cancelled: false })).toBe('take-profit 6 assumed (half hour from 10:00 ET, regular session)');
    expect(runFilledText(t, { filled: { ...today, flag: 'misfit' }, sent: [M], cancelled: false })).toBe(assumedFlagText(t, 'misfit'));
    expect(runFilledText(t, { filled: today, sent: [], cancelled: false })).toBe('—');
  });

  it('a sent day with nothing filled says so; a day with nothing sent is "—"', () => {
    expect(runFilledText(t, { filled: NONE, sent: [M], cancelled: false })).toBe('nothing filled');
    expect(runFilledText(t, { filled: NONE, sent: [], cancelled: false })).toBe('—');
  });

  it('a flagged day reads its flag', () => {
    expect(runFilledText(t, { filled: { ...NONE, flag: 'misfit' }, sent: [M], cancelled: false })).toBe(assumedFlagText(t, 'misfit'));
  });

  it('a no-close day whose early take-profit counts does not say nothing is assumed', () => {
    const noClose = { ...NONE, flag: 'no-close', early: { shares: 6, seen: CANDLE } } as const;
    expect(runFilledText(t, { filled: noClose, sent: [M], cancelled: false })).toBe(
      "No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from 10:00 ET, regular session); book that day's fills.",
    );
    expect(runFilledText(t, { filled: { ...noClose, early: null }, sent: [M], cancelled: false })).toBe(assumedFlagText(t, 'no-close'));
    expect(runFilledText(t, { filled: { ...noClose, flag: 'misfit' }, sent: [M], cancelled: false })).toBe(assumedFlagText(t, 'misfit'));
  });

  it('a booked day that also has assumed fills reads both', () => {
    expect(
      runFilledText(t, { filled: { ...NONE, booked: { bought: 1, sold: 0 }, assumed: { bought: 2, sold: 0, takeProfit: null } }, sent: [M], cancelled: false }),
    ).toBe('booked bought 1 · assumed bought 2');
  });

  it('a cancelled day with no booked fill says that no fill is booked, never that nothing filled', () => {
    expect(runFilledText(t, { filled: NONE, sent: [M], cancelled: true })).toBe('no fill booked');
    expect(runFilledText(t, { filled: NONE, sent: [], cancelled: true })).toBe('no fill booked');
    const ko = runFilledText(tr('ko'), { filled: NONE, sent: [M], cancelled: true });
    expect(ko).toBe(lookup('ko', 'ib.cycles.filled.cancelledNone'));
    expect(ko).not.toBe(lookup('ko', 'ib.sim.filled.nothing'));
    expect(runFilledText(t, { filled: NONE, sent: [M], cancelled: false })).toBe('nothing filled');
  });

  it('a cancelled day with booked fills reads as any day with them', () => {
    expect(runFilledText(t, { filled: { ...NONE, booked: { bought: 0, sold: 3 } }, sent: [M], cancelled: true })).toBe('booked sold 3');
  });
});
