// The words of the three explanation steps of an assumed day, and of an assumed day of the plan as the day step words it.
import { describe, expect, it } from 'bun:test';

import type { IbAssumedDayDto, IbExplainStep } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { assumedDaySentence, assumedDayStep, explainSentence } from './explainText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const step = (code: IbExplainStep['code'], params: IbExplainStep['params']): IbExplainStep => ({ code, params });

const DAY = { date: '2026-12-09', close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 1, notPlaced: 0, flag: '' };
const FILL = { date: '2026-12-09', side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02' };
const UNSURE = { date: '2026-12-09', kind: 'take-profit', shares: 75, price: '36.20', high: '31.80' };

describe('explainSentence of an assumed day', () => {
  it('words the day with the close and the four counts', () => {
    expect(explainSentence(en, step('assumed-day', DAY))).toBe(
      '2026-12-09: fills not booked. Assumed from the close $31.02: 1 filled, 2 not filled, 1 uncertain, 0 not placed.',
    );
  });

  it('words a flagged day as its date and the flag text, whatever counts it carries', () => {
    for (const flag of ['misfit', 'old-cycle', 'no-close', 'bad-log'] as const) {
      const sentence = explainSentence(en, step('assumed-day', { ...DAY, close: '', high: '', filled: 0, notFilled: 0, flag }));
      expect(sentence).toBe(`2026-12-09: ${lookup('en', `ib.assumed.flag.${flag}`)}`);
      expect(sentence).not.toContain('Assumed from the close');
    }
  });

  it('words a filled order with its side, type and kind as words and its prices in dollars', () => {
    expect(explainSentence(en, step('assumed-fill', FILL))).toBe(
      '2026-12-09: Buy Limit on close (LOC) 12 @ $31.40 (Main buy) is assumed filled at $31.02.',
    );
  });

  it('words a market-on-close order without a price of its own', () => {
    const sentence = explainSentence(en, step('assumed-fill', { ...FILL, side: 'sell', type: 'moc', kind: 'reverse-sell', price: '' }));
    expect(sentence).toBe('2026-12-09: Sell Market on close (MOC) 12 (Reverse sell) is assumed filled at $31.02.');
    expect(sentence).not.toContain('@');
  });

  it('words an uncertain order with the day high, or without it when none is stored', () => {
    expect(explainSentence(en, step('assumed-uncertain', UNSURE))).toBe(
      '2026-12-09: Take profit 75 @ $36.20 was not reached in the regular session (high $31.80); assumed not filled.',
    );
    expect(explainSentence(en, step('assumed-uncertain', { ...UNSURE, high: '' }))).toBe(
      '2026-12-09: Take profit 75 @ $36.20 was not reached at the close; assumed not filled.',
    );
  });

  it('reads `kind` of these steps as an order kind and of a mode step as a day mode', () => {
    // 'main', 'ladder' and 'take-profit' are no day mode: read as one they would come out as the raw text or a missing key.
    for (const [kind, words] of [['main', 'Main buy'], ['ladder', 'Ladder buy'], ['quarter', 'Quarter sell'], ['reverse-buy', 'Reverse buy']] as const) {
      expect(explainSentence(en, step('assumed-fill', { ...FILL, kind }))).toContain(`(${words})`);
    }
    expect(explainSentence(en, step('assumed-uncertain', UNSURE))).toContain('Take profit 75');
    expect(explainSentence(en, step('mode', { kind: 'first-half' }))).toBe('Mode: First half.');
    expect(explainSentence(en, step('mode', { kind: 'reverse' }))).toBe('Mode: Reverse mode.');
  });

  it('words every sentence in Korean with no placeholder, key or code left', () => {
    const steps = [
      step('assumed-day', DAY),
      step('assumed-day', { ...DAY, flag: 'misfit' }),
      step('assumed-fill', FILL),
      step('assumed-fill', { ...FILL, type: 'moc', kind: 'reverse-sell', price: '' }),
      step('assumed-uncertain', UNSURE),
      step('assumed-uncertain', { ...UNSURE, high: '' }),
    ];
    for (const s of steps) {
      const text = explainSentence(ko, s);
      expect(text).toContain('2026-12-09');
      expect(text).not.toMatch(/[{}]|ib\.|\b(loc|moc|limit|take-profit|main|reverse-sell|misfit)\b/);
    }
    expect(explainSentence(ko, steps[2]!)).toContain('매수');
    expect(explainSentence(ko, steps[2]!)).toContain('메인 매수');
    expect(explainSentence(ko, steps[0]!)).toContain('$31.02');
  });

  it('leaves the sentences of the other steps as they were', () => {
    expect(explainSentence(en, step('returned', {}))).toBe(lookup('en', 'ib.explain.returned'));
  });
});

describe('assumedDayStep', () => {
  it('counts the outcomes of an unflagged day, a booked order in none, and writes the prices as dollar text', () => {
    expect(assumedDayStep(IB_DAY_FILLED)).toEqual(
      step('assumed-day', { date: '2026-12-07', close: '60.00', high: '61.20', filled: 2, notFilled: 4, uncertain: 1, notPlaced: 1, flag: '' }),
    );
    const booked: IbAssumedDayDto = { ...IB_DAY_QUIET, rows: [{ ...IB_DAY_QUIET.rows[0]!, outcome: 'booked' }] };
    expect(assumedDayStep(booked).params).toMatchObject({ close: '65.00', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0 });
  });

  it('carries the flag of a flagged day with no count and no price that is not there', () => {
    expect(assumedDayStep(IB_DAY_MISFIT).params).toEqual({
      date: '2026-12-08', close: '55.00', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0, flag: 'misfit',
    });
    expect(assumedDayStep(IB_DAY_NO_CLOSE).params).toMatchObject({ close: '', high: '', flag: 'no-close' });
  });

  it('is worded as the day step of the explanation is', () => {
    expect(assumedDaySentence(en, IB_DAY_FILLED)).toBe(
      '2026-12-07: fills not booked. Assumed from the close $60.00: 2 filled, 4 not filled, 1 uncertain, 1 not placed.',
    );
    expect(assumedDaySentence(en, IB_DAY_QUIET)).toBe(
      '2026-12-09: fills not booked. Assumed from the close $65.00: 0 filled, 1 not filled, 1 uncertain, 0 not placed.',
    );
    expect(assumedDaySentence(en, IB_DAY_MISFIT)).toBe(`2026-12-08: ${lookup('en', 'ib.assumed.flag.misfit')}`);
    expect(assumedDaySentence(en, IB_DAY_NO_CLOSE)).toBe(`2026-12-08: ${lookup('en', 'ib.assumed.flag.no-close')}`);
  });
});
