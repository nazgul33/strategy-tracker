import { describe, expect, test } from 'bun:test';
import type { SimEvent, SimPlanDto } from '../../../api';
import { morningAge, simEventGroup, skipReasons } from './simview';

describe('morningAge', () => {
  test('previous end-of-day age plus the overnight advanceDay bump', () => {
    expect(morningAge({ '1': 6 }, 1)).toBe(7);
    expect(morningAge({ '1': 6 }, 0)).toBeUndefined();
    expect(morningAge(undefined, 1)).toBeUndefined();
    expect(morningAge({}, 0)).toBeUndefined();
  });
});

describe('simEventGroup', () => {
  const buy = { type: 'fill', side: 'buy', bucketIndex: 0, shares: 10, price: '1', feeCents: 0 } as const;
  const sell = { type: 'fill', side: 'sell', bucketIndex: 0, shares: 10, price: '1', feeCents: 0 } as const;
  const skipped = { type: 'skipped', bucketIndex: 0, reason: 'no-quote' } as const;

  const stop = { ...sell, kind: 'stop_sell' } as const;
  const loc = { ...sell, kind: 'sell_loc' } as const;
  const market = { ...sell, kind: 'market_sell' } as const;

  test('groups by the kind of the fill, and by the side and the day for a fill with no kind', () => {
    // `buy` and `sell` carry no kind, as in plans stored before fills had one.
    const cases = [
      ['a skip', skipped, true, 'skipped'],
      ['a buy with no kind', buy, false, 'buy'],
      ['a buy_loc', { ...buy, kind: 'buy_loc' }, false, 'buy'],
      ['a sell with no kind', sell, false, 'target'],
      ['a sell with no kind on the last day (the forced liquidation)', sell, true, 'force'],
      ['a stop_sell', stop, false, 'stop'],
      ['a stop_sell on the last day (still a stop)', stop, true, 'stop'],
      ['a sell_loc', loc, false, 'target'],
      ['a sell_loc on the last day (still a target)', loc, true, 'target'],
      ['a market_sell before the last day (a forced exit)', market, false, 'force'],
      ['a market_sell on the last day', market, true, 'force'],
    ] as const;
    for (const [name, event, lastDay, group] of cases) expect([name, simEventGroup(event, lastDay)]).toEqual([name, group]);
  });
});

describe('skipReasons', () => {
  const t = (key: string, vars?: Record<string, string | number>) =>
    key === 'digest.sell-capped' ? `sell capped (price ${vars?.price})` : key;

  test('pairs a skip with the first unconsumed notice for its bucket', () => {
    const plan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 3, limitPrice: '0', shares: 10 }],
      notices: [
        { code: 'sell-capped', params: { bucket: 3, price: 340 } },
      ],
    } as unknown as SimPlanDto;
    const { reasons, visibleNotices } = skipReasons(plan, t);
    // Keyed by skip-row index (index into plan.skips), not bucketIndex.
    expect(reasons.get(0)).toBe('sell capped (price 340)');
    expect(visibleNotices).toEqual([]);
  });

  test('pairing matches on bucket regardless of notice code — first wins', () => {
    const plan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 3, limitPrice: '0', shares: 10 }],
      notices: [
        { code: 'other', params: { bucket: 3 } },
        { code: 'sell-capped', params: { bucket: 3, price: 340 } },
      ],
    } as unknown as SimPlanDto;
    // Pins renderDigest semantics (digest.ts:22): findIndex takes the first
    // *unconsumed* notice with a matching bucket param, whatever its code.
    const { reasons, visibleNotices } = skipReasons(plan, t);
    expect(reasons.get(0)).toBe('digest.other');
    // The consumed winner is suppressed; the unconsumed loser stays visible.
    expect(visibleNotices).toEqual([{ code: 'sell-capped', params: { bucket: 3, price: 340 } }]);
  });

  test('pairs skips with notices whose bucket param is a string (legacy stored plans)', () => {
    // The old sell-cap producer wrote params.bucket as String(b.index) while
    // skip.bucketIndex is a number; plans persisted by that code store the
    // mismatch, so pairing must compare both sides as strings.
    const plan = {
      orders: [],
      skips: [
        { kind: 'sell_loc', bucketIndex: 1, limitPrice: '164.5', shares: 700 },
        { kind: 'sell_loc', bucketIndex: 2, limitPrice: '150.7007', shares: 100 },
      ],
      notices: [
        { code: 'sell-capped', params: { bucket: '1', price: 164.5 } },
        { code: 'sell-capped', params: { bucket: '2', price: 150.7007 } },
      ],
    } as unknown as SimPlanDto;
    const { reasons, visibleNotices } = skipReasons(plan, t);
    expect(reasons.get(0)).toBe('sell capped (price 164.5)');
    expect(reasons.get(1)).toBe('sell capped (price 150.7007)');
    expect(visibleNotices).toEqual([]);
  });

  test('a skip with no matching notice gets no reason', () => {
    const plan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 1, limitPrice: '0', shares: 10 }],
      notices: [{ code: 'sell-capped', params: { bucket: 5, price: 340 } }],
    } as unknown as SimPlanDto;
    const { reasons, visibleNotices } = skipReasons(plan, t);
    expect(reasons.has(0)).toBe(false);
    expect(visibleNotices).toEqual(plan.notices);
  });

  test('a consumed notice is dropped from visibleNotices; the rest keep their order', () => {
    const plan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 3, limitPrice: '0', shares: 10 }],
      notices: [
        { code: 'no-bucket-available', params: { bucket: 2 } },
        { code: 'sell-capped', params: { bucket: 3, price: 340 } },
        { code: 'unconfirmed', params: { bucket: 4, count: 1, date: '2026-11-10' } },
      ],
    } as unknown as SimPlanDto;
    // Pins renderDigest suppression (digest.ts:31-34): a notice consumed as a
    // skip's reason must not also render in the notices block — in order.
    const { reasons, visibleNotices } = skipReasons(plan, t);
    expect(reasons.get(0)).toBe('sell capped (price 340)');
    expect(visibleNotices).toEqual([
      { code: 'no-bucket-available', params: { bucket: 2 } },
      { code: 'unconfirmed', params: { bucket: 4, count: 1, date: '2026-11-10' } },
    ]);
  });
});
