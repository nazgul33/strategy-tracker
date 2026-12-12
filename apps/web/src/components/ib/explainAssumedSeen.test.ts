// The words of the assumed steps the server sends since the candles are read: a take-profit seen in a candle, and an uncertain order.
import { describe, expect, it } from 'bun:test';

import type { IbExplainStep } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { explainSentence } from './explainText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const step = (code: IbExplainStep['code'], params: IbExplainStep['params']): IbExplainStep => ({ code, params });

const TP = {
  date: '2026-12-09', side: 'sell', type: 'limit', kind: 'take-profit', shares: 75, price: '36.20', fillPrice: '36.20',
  place: 'before-close', seen: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular',
};
const AFTER = { ...TP, place: 'after-close', at: '2026-12-09T22:30:00.000Z', session: 'post' };
const DAY_HIGH = { ...TP, seen: 'day-high', at: '', session: '' };
const CLOSE_FILL = { date: '2026-12-09', side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' };
const OLDER = { date: '2026-12-09', side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02' };

describe('explainSentence of a filled take-profit', () => {
  it('says the half hour and the session of a candle in the regular session or the pre-market', () => {
    expect(explainSentence(en, step('assumed-fill', TP))).toBe(
      '2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20: its price was reached in the half hour from 10:00 ET (regular session).',
    );
    expect(explainSentence(en, step('assumed-fill', { ...TP, at: '2026-12-09T09:00:00.000Z', session: 'pre' }))).toContain('from 04:00 ET (pre-market).');
  });

  it('says so when it filled after the close', () => {
    expect(explainSentence(en, step('assumed-fill', AFTER))).toBe(
      '2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20: its price was reached in the half hour from 17:30 ET (after hours), after the close.',
    );
  });

  it('keeps the plain sentence for a price seen in the day high, a close fill and a step from before the candles', () => {
    const plain = '2026-12-09: Sell Limit order 75 @ $36.20 (Take profit) is assumed filled at $36.20.';
    expect(explainSentence(en, step('assumed-fill', DAY_HIGH))).toBe(plain);
    expect(explainSentence(en, step('assumed-fill', CLOSE_FILL))).toBe('2026-12-09: Buy Limit on close (LOC) 12 @ $31.40 (Main buy) is assumed filled at $31.02.');
    expect(explainSentence(en, step('assumed-fill', OLDER))).toBe('2026-12-09: Buy Limit on close (LOC) 12 @ $31.40 (Main buy) is assumed filled at $31.02.');
  });

  it('words every variant in Korean with no placeholder, key or code left', () => {
    for (const params of [TP, AFTER, DAY_HIGH, CLOSE_FILL, OLDER]) {
      const text = explainSentence(ko, step('assumed-fill', params));
      expect(text).toContain('2026-12-09');
      expect(text).not.toMatch(/[{}]|ib\.|\b(loc|moc|limit|take-profit|main|regular|post|pre)\b/);
    }
    expect(explainSentence(ko, step('assumed-fill', TP))).toContain('10:00');
    expect(explainSentence(ko, step('assumed-fill', AFTER))).toContain('17:30');
  });
});

describe('explainSentence of an uncertain order', () => {
  const UNSURE = { date: '2026-12-09', kind: 'take-profit', shares: 75, price: '36.20' };

  it('has one sentence, whatever the older step says of the high', () => {
    const text = '2026-12-09: Take profit 75 @ $36.20: the stored prices do not show it reached while the order was live; assumed not filled.';
    expect(explainSentence(en, step('assumed-uncertain', UNSURE))).toBe(text);
    expect(explainSentence(en, step('assumed-uncertain', { ...UNSURE, high: '31.80' }))).toBe(text);
    expect(explainSentence(en, step('assumed-uncertain', { ...UNSURE, high: '' }))).toBe(text);
  });

  it('words it in Korean', () => {
    for (const high of ['31.80', '']) {
      expect(explainSentence(ko, step('assumed-uncertain', { ...UNSURE, high }))).not.toMatch(/[{}]|ib\./);
    }
  });

  it('has no sentence key for the old no-high wording', () => {
    expect(lookup('en', 'ib.explain.assumed-uncertain-nohigh')).toBe('ib.explain.assumed-uncertain-nohigh');
  });
});
