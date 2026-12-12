import { describe, expect, it } from 'bun:test';

import type { IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import type { IbSeenDto } from '../../../api.ib.types';
import { lookup, type Lang } from '../../../i18n/catalog';
import { IB_EXPLAIN, IB_PLAN } from '../../../testing/ib';
import { simDayShown, simFilledText, simPercentText } from './ibSimText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

type Filled = Pick<IbSimDayDto, 'filled' | 'flag'>;
const day = (filled: Partial<IbSimDayDto['filled']>, flag: IbSimDayDto['flag'] = null): Filled => ({
  filled: { bought: 0, sold: 0, takeProfit: null, ...filled },
  flag,
});
const CANDLE = { by: 'candle', at: '2025-07-22T14:30:00Z', session: 'regular' } as const;

describe('simPercentText', () => {
  it('is a signed percent with one decimal, by integer arithmetic', () => {
    expect(simPercentText(291_430, 1_000_000)).toBe('+29.1%');
    expect(simPercentText(-234_000, 1_000_000)).toBe('-23.4%');
    expect(simPercentText(-65_520, 1_000_000)).toBe('-6.6%');
    expect(simPercentText(0, 1_000_000)).toBe('0.0%');
  });

  it('rounds half away from zero and shows no sign when the figure rounds to zero', () => {
    expect(simPercentText(500, 1_000_000)).toBe('+0.1%');
    expect(simPercentText(-500, 1_000_000)).toBe('-0.1%');
    expect(simPercentText(499, 1_000_000)).toBe('0.0%');
    expect(simPercentText(-499, 1_000_000)).toBe('0.0%');
  });

  it('has no figure against an empty pool', () => {
    expect(simPercentText(100, 0)).toBe('—');
  });
});

describe('simFilledText', () => {
  it('words what filled, the parts joined by a dot', () => {
    expect(simFilledText(en, day({ bought: 9, takeProfit: { outcome: 'uncertain' } }))).toBe('bought 9 · take-profit not reached');
    expect(
      simFilledText(en, day({ sold: 134, takeProfit: { outcome: 'filled', shares: 402, place: 'before-close', seen: CANDLE } })),
    ).toBe('take-profit reached 10:30 ET (regular session): sold 402 · sold 134 at the close');
    expect(simFilledText(en, day({ sold: 44 }))).toBe('sold 44 at the close');
    expect(simFilledText(en, day({ bought: 4 }))).toBe('bought 4');
  });

  it('words a take-profit by where its price was seen', () => {
    const tp = (seen: IbSeenDto | null, place: 'before-close' | 'after-close' = 'before-close') =>
      day({ takeProfit: { outcome: 'filled', shares: 7, place, seen } });
    expect(simFilledText(en, tp({ by: 'day-high' }))).toBe("take-profit reached (the day's high): sold 7");
    expect(simFilledText(en, tp(null))).toBe('take-profit filled: sold 7');
    expect(simFilledText(en, tp({ by: 'candle', at: '2025-07-22T21:30:00Z', session: 'post' }, 'after-close'))).toBe(
      'take-profit reached 17:30 ET (after hours), after the close: sold 7',
    );
  });

  it('puts a take-profit after the close last', () => {
    const after = { outcome: 'filled', shares: 7, place: 'after-close', seen: { by: 'candle', at: '2025-07-22T21:30:00Z', session: 'post' } } as const;
    expect(simFilledText(en, day({ bought: 2, sold: 3, takeProfit: after }))).toBe(
      'bought 2 · sold 3 at the close · take-profit reached 17:30 ET (after hours), after the close: sold 7',
    );
  });

  it('says nothing filled when nothing did, and a flag stands alone', () => {
    expect(simFilledText(en, day({}))).toBe('nothing filled');
    expect(simFilledText(en, day({ bought: 3 }, 'no-close'))).toBe('no close');
    expect(simFilledText(en, day({ bought: 3 }, 'misfit'))).toBe(en('ib.assumed.flag.misfit'));
  });

  it('is worded in Korean too', () => {
    for (const d of [day({ bought: 9, sold: 2, takeProfit: { outcome: 'uncertain' } }), day({}), day({}, 'no-close')]) {
      expect(simFilledText(ko, d)).not.toMatch(/^ib\./);
      expect(simFilledText(ko, d)).not.toBe(simFilledText(en, d));
    }
  });
});

describe('simDayShown', () => {
  const { orders: _o, explain: _e, ...state } = IB_PLAN;
  const detail = (candles: IbSimDayDto['candles']): IbSimDayDetailDto => ({
    date: '2025-02-18', cycleSeq: 2, kind: 'first-half', reverseDay: 0, t: '0.966', refPrice: '263100', refSource: 'premarket', candles,
    close: '259000', filled: { bought: 9, sold: 0, takeProfit: null }, shares: 18, avg: '263700', cashCents: 952_501, flag: null,
    state: { ...state, cycleSeq: 2, ref: { price: '263100', source: 'premarket' } }, orders: [], explain: IB_EXPLAIN, assumed: null, assumedExplain: [],
  });

  it('words the reference of a 1-hour day as the 04:00 open', () => {
    const shown = simDayShown(detail('1h'));
    expect(shown.state.ref).toEqual({ price: '263100', source: 'premarket-1h' });
    const ref = shown.explain.find((s) => s.code === 'ref')!;
    expect(ref.params.source).toBe('premarket-1h');
    expect(ref.params.price).toBe('60.00');
    expect(shown.explain.filter((s) => s.code !== 'ref')).toEqual(IB_EXPLAIN.filter((s) => s.code !== 'ref'));
  });

  it('leaves a 30-minute day and a day with no candles as they are', () => {
    const a = detail('30m');
    const b = detail('none');
    expect(simDayShown(a)).toEqual(a);
    expect(simDayShown(b)).toEqual(b);
  });

  it('leaves a last-close reference of a 1-hour day alone and does not change its input', () => {
    const d = detail('1h');
    d.state.ref = { price: '263100', source: 'last-close' };
    const before = JSON.stringify(d);
    expect(simDayShown(d).state.ref!.source).toBe('last-close');
    simDayShown(detail('1h'));
    expect(JSON.stringify(d)).toBe(before);
  });
});
