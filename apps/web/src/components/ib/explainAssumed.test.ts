// The words of the three explanation steps of an assumed day, and of a take-profit seen in a candle.
import { describe, expect, it } from 'bun:test';

import type { IbExplainStep } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { explainSentence } from './explainText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const step = (code: IbExplainStep['code'], params: IbExplainStep['params']): IbExplainStep => ({ code, params });

const DAY = { date: '2026-12-09', close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 1, notPlaced: 0, flag: '' };
const FILL = { date: '2026-12-09', side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02' };
const UNSURE = { date: '2026-12-09', kind: 'take-profit', shares: 75, price: '36.20', high: '31.80' };
const TP = {
  date: '2026-12-09', side: 'sell', type: 'limit', kind: 'take-profit', shares: 75, price: '36.20', fillPrice: '36.20',
  place: 'before-close', seen: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular',
};
const AFTER = { ...TP, place: 'after-close', at: '2026-12-09T22:30:00.000Z', session: 'post' };
const DAY_HIGH = { ...TP, seen: 'day-high', at: '', session: '' };
const CLOSE_FILL = { ...FILL, place: 'close', seen: '', at: '', session: '' };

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

  it('words an uncertain order in one sentence, whether or not the step carries a high', () => {
    const sentence = '2026-12-09: Take profit 75 @ $36.20: the stored prices do not show it reached while the order was live; assumed not filled.';
    expect(explainSentence(en, step('assumed-uncertain', UNSURE))).toBe(sentence);
    expect(explainSentence(en, step('assumed-uncertain', { ...UNSURE, high: '' }))).toBe(sentence);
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

  it('says the half hour and the session of a take-profit seen in a candle, and that it filled after the close', () => {
    expect(explainSentence(en, step('assumed-fill', TP))).toBe(
      '2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20: its price was reached in the half hour from 10:00 ET (regular session).',
    );
    expect(explainSentence(en, step('assumed-fill', { ...TP, at: '2026-12-09T09:00:00.000Z', session: 'pre' }))).toContain('from 04:00 ET (pre-market).');
    expect(explainSentence(en, step('assumed-fill', AFTER))).toBe(
      '2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20: its price was reached in the half hour from 17:30 ET (after hours), after the close.',
    );
  });

  it('keeps the plain sentence for a price seen in the day high, a close fill and a step from before the candles', () => {
    expect(explainSentence(en, step('assumed-fill', DAY_HIGH))).toBe('2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20.');
    // FILL has no place or candle fields, as a step logged before the candles.
    for (const params of [CLOSE_FILL, FILL]) {
      expect(explainSentence(en, step('assumed-fill', params))).toBe('2026-12-09: Buy Limit on close (LOC) 12 @ $31.40 (Main buy) is assumed filled at $31.02.');
    }
  });

  it('words every sentence in Korean with no placeholder, key or code left', () => {
    const steps = [
      step('assumed-day', DAY),
      step('assumed-day', { ...DAY, flag: 'misfit' }),
      step('assumed-fill', FILL),
      step('assumed-fill', { ...FILL, type: 'moc', kind: 'reverse-sell', price: '' }),
      step('assumed-fill', TP),
      step('assumed-fill', AFTER),
      step('assumed-fill', DAY_HIGH),
      step('assumed-fill', CLOSE_FILL),
      step('assumed-uncertain', UNSURE),
      step('assumed-uncertain', { ...UNSURE, high: '' }),
    ];
    for (const s of steps) {
      const text = explainSentence(ko, s);
      expect(text).toContain('2026-12-09');
      expect(text).not.toMatch(/[{}]|ib\.|\b(loc|moc|limit|take-profit|main|reverse-sell|misfit|regular|post|pre)\b/);
    }
    expect(explainSentence(ko, step('assumed-fill', FILL))).toContain('매수');
    expect(explainSentence(ko, step('assumed-fill', FILL))).toContain('메인 매수');
    expect(explainSentence(ko, step('assumed-day', DAY))).toContain('$31.02');
    expect(explainSentence(ko, step('assumed-fill', TP))).toContain('10:00');
    expect(explainSentence(ko, step('assumed-fill', AFTER))).toContain('17:30');
  });
});
