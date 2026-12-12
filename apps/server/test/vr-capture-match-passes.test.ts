import { describe, test, expect } from 'bun:test'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { knownOrderPrice, matchVrFills, tradingDaysApart, type VrExisting } from '../src/domain/vr/capture-match'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const ex = (kind: VrExisting['kind'], shares: number, price: string, op: string | null = null, over: Partial<VrExisting> = {}): VrExisting =>
  ({ kind, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...over })
const inc = (shares: number, price: string, op?: string, over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'TQQQ', shares, price, date: D, ...(op === undefined ? {} : { orderPrice: op }), ...over })
// [shares, price, order price, cited price] per kept row, in screenshot order
const run = (existing: VrExisting[], incoming: RawFill[]) => {
  const m = matchVrFills(existing, incoming, TODAY)
  return { dropped: m.dropped, rows: m.rows.map((r) => [r.fill.shares, r.fill.price, r.fill.orderPrice ?? null, r.dupPrice === null ? null : formatUsd(r.dupPrice)]) }
}
const perms = <T>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])))

describe('order of the passes', () => {
  test('a fill with a known order price takes an entry without one before a fill without one does', () => {
    expect(run([ex('waiting', 3, '42.00'), ex('waiting', 3, '42.00', '44.39')], [inc(3, '42.00'), inc(3, '42.00', '43.66')])).toEqual({ dropped: 2, rows: [] })
  })

  test('the kept rows come back in screenshot order, as the same objects', () => {
    const x = inc(4, '43.00'), y = inc(3, '44.39'), z = inc(5, '41.00')
    const m = matchVrFills([ex('booked', 3, '44.39')], [x, y, z], TODAY)
    expect(m.dropped).toBe(1)
    expect(m.rows.map((r) => r.fill)).toEqual([x, z])
    expect(m.rows[0]!.fill).toBe(x)
    expect(m.rows[1]!.fill).toBe(z)
  })

  test('a booked entry is cited before a waiting one, a waiting one before a rejected one', () => {
    const entries = [ex('rejected', 3, '44.00', '44.39'), ex('waiting', 3, '43.00', '44.39'), ex('booked', 3, '42.00', '44.39')]
    expect(run(entries, [inc(8, '44.39', '44.39')]).rows).toEqual([[8, '44.39', '44.39', '42.00']])
  })

  test('the entries are sorted by kind by the matcher itself, not by the caller', () => {
    expect(run([ex('waiting', 3, '42.00'), ex('booked', 3, '42.00', '44.39')], [inc(3, '42.00', '44.39')])).toEqual({ dropped: 1, rows: [] })
    expect(run([ex('rejected', 3, '42.00', '44.39'), ex('booked', 3, '41.00', '44.39')], [inc(8, '42.00', '44.39')]).rows).toEqual([[8, '42.00', '44.39', '41.00']])
  })
})

describe('days of a ladder', () => {
  const rungs = ['44.39', '43.66', '42.95', '42.26', '41.59', '40.93', '40.28', '39.64', '39.01', '38.39', '37.78', '37.18', '36.59']
  const rung = (p: string, side: 'buy' | 'sell' = 'buy') => inc(3, p, p, { side })
  const entry = (p: string) => ex('waiting', 3, p, p)

  test('ten rows on an empty run are all plain', () => {
    expect(run([], rungs.slice(0, 10).map((p) => rung(p)))).toEqual({ dropped: 0, rows: rungs.slice(0, 10).map((p) => [3, p, p, null]) })
  })

  test('a successor screenshot repeating five rows and adding three: five dropped, three plain, none marked', () => {
    expect(run(rungs.slice(0, 10).map(entry), [...rungs.slice(5, 10), ...rungs.slice(10, 13)].map((p) => rung(p))))
      .toEqual({ dropped: 5, rows: rungs.slice(10, 13).map((p) => [3, p, p, null]) })
  })

  test('a sell ladder behaves the same', () => {
    const sells = rungs.slice(0, 3).map((p) => ex('waiting', 2, p, p, { side: 'sell' }))
    expect(run(sells, ['42.95', '42.26', '41.59'].map((p) => inc(2, p, p, { side: 'sell' }))))
      .toEqual({ dropped: 1, rows: [[2, '42.26', '42.26', null], [2, '41.59', '41.59', null]] })
  })

  test('a sell does not meet a buy of the same lot and price', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '44.39', '44.39', { side: 'sell' })])).toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', null]] })
  })

  describe('a gap open: five rungs all fill at 40.00', () => {
    const ops = ['44.39', '43.66', '42.95', '42.26', '41.59', '40.93']
    const at = (i: number) => inc(3, '40.00', ops[i])
    const seen = ops.slice(0, 3).map((o) => ex('waiting', 3, '40.00', o))

    test('rows 3 to 5 after rows 1 to 3: the repeated row is dropped, the two new ones are marked', () => {
      expect(run(seen, [at(2), at(3), at(4)])).toEqual({ dropped: 1, rows: [[3, '40.00', '42.26', '40.00'], [3, '40.00', '41.59', '40.00']] })
    })
    test('rows 1 to 5 after rows 1 to 3: three dropped, two plain', () => {
      expect(run(seen, [0, 1, 2, 3, 4].map(at))).toEqual({ dropped: 3, rows: [[3, '40.00', '42.26', null], [3, '40.00', '41.59', null]] })
    })
    test('rows 3 to 6: one dropped, three marked, whatever the order of the rows', () => {
      for (const order of perms([2, 3, 4, 5])) {
        const got = run(seen, order.map(at))
        expect(got.dropped).toBe(1)
        expect(got.rows).toHaveLength(3)
        expect(got.rows.every((r) => r[3] === '40.00')).toBe(true)
      }
    })
  })

  test('a typed fill with an order price keeps another rung\'s fill at the same price', () => {
    expect(run([ex('booked', 3, '40.00', '44.39')], [inc(3, '40.00', '43.66'), inc(3, '40.00', '44.39')]))
      .toEqual({ dropped: 1, rows: [[3, '40.00', '43.66', null]] })
    expect(run([ex('booked', 3, '40.00', '44.39')], [inc(3, '40.00', '43.66')])).toEqual({ dropped: 0, rows: [[3, '40.00', '43.66', '40.00']] })
  })

  describe('the multi-day view has no order prices', () => {
    const ops = ['44.39', '43.66', '42.95', '42.26', '41.59']
    test('single-day first, multi-day after: five dropped', () => {
      expect(run(ops.map((o) => ex('waiting', 3, '42.00', o)), ops.map(() => inc(3, '42.00')))).toEqual({ dropped: 5, rows: [] })
    })
    test('multi-day first, single-day after: five dropped', () => {
      expect(run(ops.map(() => ex('waiting', 3, '42.00')), ops.map((o) => inc(3, '42.00', o)))).toEqual({ dropped: 5, rows: [] })
    })
    test('two multi-day entries and three single-day rows: two dropped, the row with the last order price is kept plain', () => {
      expect(run([ex('waiting', 3, '42.00'), ex('waiting', 3, '42.00')], ['44.39', '43.66', '42.95'].map((o) => inc(3, '42.00', o))))
        .toEqual({ dropped: 2, rows: [[3, '42.00', '44.39', null]] })
    })
  })
})

describe('a typed fill has no order price', () => {
  const typed = [ex('booked', 3, '44.39')]
  test('the same fill read from a screenshot is dropped', () => {
    expect(run(typed, [inc(3, '44.39', '44.39')])).toEqual({ dropped: 1, rows: [] })
  })
  test('another rung of the same lot is marked, citing the typed fill', () => {
    expect(run(typed, [inc(3, '43.66', '43.66')])).toEqual({ dropped: 0, rows: [[3, '43.66', '43.66', '44.39']] })
  })
  test('with its own row in the same screenshot the typed fill is consumed and the other rung is plain', () => {
    expect(run(typed, [inc(3, '44.39', '44.39'), inc(3, '43.66', '43.66')])).toEqual({ dropped: 1, rows: [[3, '43.66', '43.66', null]] })
  })
})

describe('a partial fill', () => {
  const part = (shares: number) => inc(shares, '42.95', '42.95')
  const entry = (shares: number, kind: VrExisting['kind'] = 'waiting') => ex(kind, shares, '42.95', '42.95')
  test('both parts in one screenshot on an empty run: the second is marked as a twin of the first', () => {
    expect(run([], [part(4), part(6)])).toEqual({ dropped: 0, rows: [[4, '42.95', '42.95', null], [6, '42.95', '42.95', '42.95']] })
  })
  test('both parts again are dropped; only the second part is dropped alone', () => {
    expect(run([entry(4), entry(6)], [part(4), part(6)])).toEqual({ dropped: 2, rows: [] })
    expect(run([entry(4), entry(6)], [part(6)])).toEqual({ dropped: 1, rows: [] })
  })
  test('a mid-day part, then the whole order of 10: the 10 is marked', () => {
    expect(run([entry(4, 'booked')], [part(10)])).toEqual({ dropped: 0, rows: [[10, '42.95', '42.95', '42.95']] })
  })
  test('a mid-day part, then both parts: the 4 is dropped and the 6 is marked', () => {
    expect(run([entry(4, 'booked')], [part(4), part(6)])).toEqual({ dropped: 1, rows: [[6, '42.95', '42.95', '42.95']] })
  })
})

describe('knownOrderPrice', () => {
  test('a positive price is known; zero, empty, missing and unreadable are not', () => {
    expect(knownOrderPrice('44.39')).toBe(443_900n)
    expect(knownOrderPrice('44.3900')).toBe(443_900n)
    expect(knownOrderPrice(443_900n)).toBe(443_900n)
    for (const v of ['0', '0.0000', '', 'abc', 0n, null, undefined]) expect(knownOrderPrice(v)).toBeNull()
  })
})

describe('what is not the matcher to decide', () => {
  test('another side, shares, price or date is kept; only the price can mark', () => {
    const book = [ex('booked', 3, '44.39')]
    const got = run(book, [inc(3, '44.39', undefined, { side: 'sell' }), inc(4, '44.39'), inc(3, '44.40'), inc(3, '44.39', undefined, { date: '2026-11-08' })])
    expect(got.dropped).toBe(0)
    expect(got.rows.map((r) => r[3])).toEqual([null, null, '44.39', null])
  })
  test('nothing existing drops nothing', () => {
    expect(run([], [inc(3, '44.39')])).toEqual({ dropped: 0, rows: [[3, '44.39', null, null]] })
  })
})

describe('twins inside one screenshot', () => {
  const marked = (rows: (string | number | null)[][]) => rows.filter((r) => r[3] !== null)

  test('the same row twice on an empty run: two rows, exactly one marked, citing its price', () => {
    const got = run([], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')])
    expect(got.dropped).toBe(0)
    expect(got.rows).toHaveLength(2)
    expect(marked(got.rows)).toEqual([[3, '44.39', '44.39', '44.39']])
  })

  test('two parts of one price and one order price: exactly one is marked', () => {
    const got = run([], [inc(4, '42.95', '42.95'), inc(6, '42.95', '42.95')])
    expect(got.rows).toHaveLength(2)
    expect(marked(got.rows)).toHaveLength(1)
  })

  test('three rows with one known order price: exactly one stays unmarked', () => {
    const got = run([], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')])
    expect(got.rows).toHaveLength(3)
    expect(marked(got.rows)).toHaveLength(2)
  })

  test('the twin cites the price of the row that stays, which can differ from its own', () => {
    const got = run([], [inc(3, '42.00', '44.39'), inc(3, '42.30', '44.39')])
    expect(got.rows.map((r) => r[3])).toEqual([null, '42.00'])
  })

  test('two equal rows without an order price are both plain', () => {
    expect(run([], [inc(3, '44.39'), inc(3, '44.39')])).toEqual({ dropped: 0, rows: [[3, '44.39', null, null], [3, '44.39', null, null]] })
  })

  test('five rungs filled at 40.00 with five different order prices are all plain', () => {
    const got = run([], ['44.39', '43.66', '42.95', '42.26', '41.59'].map((o) => inc(3, '40.00', o)))
    expect(got.rows.map((r) => r[3])).toEqual([null, null, null, null, null])
  })

  test('another side or another date is not a twin', () => {
    expect(marked(run([], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39', { side: 'sell' }), inc(3, '44.39', '44.39', { date: '2026-11-08' })]).rows)).toEqual([])
  })

  test('a group whose rows were all marked against an entry keeps those marks and their citation', () => {
    expect(run([ex('booked', 3, '42.00', '44.39')], [inc(3, '42.80', '44.39'), inc(8, '42.00', '44.39')]).rows)
      .toEqual([[3, '42.80', '44.39', '42.00'], [8, '42.00', '44.39', '42.00']])
  })
})

describe('known limits (one order price unknown)', () => {
  test('known limit, not a guarantee: as many rows without order prices as entries of other rungs are all dropped', () => {
    expect(run([ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')], [inc(3, '42.00'), inc(3, '42.00')])).toEqual({ dropped: 2, rows: [] })
  })

  test('known limit, not a guarantee: a typed fill without an order price drops another rung read at the same price', () => {
    expect(run([ex('booked', 3, '42.00')], [inc(3, '42.00', '43.66')])).toEqual({ dropped: 1, rows: [] })
  })

  test('a price and an order price misread alike come back plain when no order or day is close', () => {
    expect(run([ex('booked', 3, '44.39', '44.39')], [inc(3, '43.60', '43.60')])).toEqual({ dropped: 0, rows: [[3, '43.60', '43.60', null]] })
  })
})

describe('the same order read again on a near day', () => {
  // 2026-11-09 is a Monday; Thanksgiving, 2026-11-26, is closed
  const day = (date: string) => ({ date })
  const entry = (filledOn = D) => [ex('booked', 3, '44.39', '44.39', { filledOn })]

  test('one trading day later: marked with the entry price, never dropped', () => {
    expect(run(entry(), [inc(3, '44.39', '44.39', day('2026-11-10'))])).toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', '44.39']] })
    expect(run(entry('2026-11-10'), [inc(3, '44.39', '44.39', day(D))])).toEqual({ dropped: 0, rows: [[3, '44.39', '44.39', '44.39']] })
  })

  test('another order price on the next day stays plain', () => {
    expect(run(entry(), [inc(3, '44.39', '44.60', day('2026-11-10'))])).toEqual({ dropped: 0, rows: [[3, '44.39', '44.60', null]] })
  })

  test('another lot or side stays plain', () => {
    expect(run(entry(), [inc(4, '44.39', '44.39', day('2026-11-10'))]).rows.map((r) => r[3])).toEqual([null])
    expect(run(entry(), [inc(3, '44.00', '44.39', day('2026-11-10'))]).rows.map((r) => r[3])).toEqual([null])
    expect(run(entry(), [inc(3, '44.39', '44.39', { date: '2026-11-10', side: 'sell' })]).rows.map((r) => r[3])).toEqual([null])
  })

  test('five trading days away is marked, six is plain', () => {
    expect(run(entry(), [inc(3, '44.39', '44.39', day('2026-11-16'))]).rows.map((r) => r[3])).toEqual(['44.39'])
    expect(run(entry(), [inc(3, '44.39', '44.39', day('2026-11-17'))]).rows.map((r) => r[3])).toEqual([null])
  })

  test('weekends and holidays do not count', () => {
    expect(run(entry('2026-11-25'), [inc(3, '44.39', '44.39', day('2026-12-03'))]).rows.map((r) => r[3])).toEqual(['44.39'])
    expect(run(entry('2026-11-25'), [inc(3, '44.39', '44.39', day('2026-12-04'))]).rows.map((r) => r[3])).toEqual([null])
    expect(run(entry('2026-11-20'), [inc(3, '44.39', '44.39', day('2026-11-23'))]).rows.map((r) => r[3])).toEqual(['44.39'])
  })

  test('a rejected entry marks too, and an entry that a drop used up still marks', () => {
    expect(run([ex('rejected', 3, '44.39', '44.39')], [inc(3, '44.39', '44.39', day('2026-11-10'))]).rows.map((r) => r[3])).toEqual(['44.39'])
    expect(run(entry(), [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39', day('2026-11-10'))])).toEqual({ dropped: 1, rows: [[3, '44.39', '44.39', '44.39']] })
  })
})

describe('the result does not depend on the order of the incoming fills', () => {
  const key = (rows: { fill: RawFill; dupPrice: bigint | null }[]) =>
    rows.map((r) => JSON.stringify([r.fill.shares, r.fill.price, r.fill.orderPrice ?? null, r.fill.fee ?? null, r.fill.date ?? null, r.dupPrice?.toString() ?? null])).sort()
  const inputs: [string, VrExisting[], RawFill[]][] = [
    ['a gap open', [ex('waiting', 3, '40.00', '44.39'), ex('waiting', 3, '40.00', '43.66'), ex('waiting', 3, '40.00', '42.95')],
      [inc(3, '40.00', '42.95'), inc(3, '40.00', '42.26'), inc(3, '40.00', '41.59'), inc(3, '40.00', '40.93')]],
    ['(a) without order prices', [ex('waiting', 3, '44.39', '44.39'), ex('waiting', 3, '43.66', '43.66'), ex('waiting', 3, '42.95', '42.95')],
      [inc(3, '42.95'), inc(3, '42.26'), inc(3, '41.59')]],
    ['a misread order price next to a real rung', [ex('booked', 3, '42.00', '44.39')], [inc(3, '42.00', '46.00'), inc(3, '42.00', '45.15')]],
    ['fills that differ only in the fee', [ex('booked', 3, '42.00')], [inc(3, '42.00', undefined, { fee: '0.10' }), inc(3, '42.00')]],
    ['a twin pair in one screenshot', [ex('booked', 3, '44.00')], [inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39'), inc(4, '44.39', '44.39', { fee: '0.10' }), inc(3, '43.00', '43.00')]],
    ['fewer fills without an order price than entries of the lot', [ex('waiting', 3, '42.00', '44.39'), ex('waiting', 3, '42.00', '43.66')],
      [inc(3, '42.00'), inc(3, '42.00', '44.39'), inc(3, '42.00', '0')]],
    ['a market fill and an unknown fill against one entry without an order price and one with', [ex('booked', 3, '44.39'), ex('booked', 3, '44.39', '44.39')],
      [inc(3, '44.39'), inc(3, '44.39', '0')]],
    ['a market fill and a row read twice', [ex('booked', 3, '44.39')], [inc(3, '44.39', '0'), inc(3, '44.39', '44.39'), inc(3, '44.39', '44.39')]],
    ['mixed known and unknown order prices', [ex('waiting', 3, '42.00'), ex('waiting', 3, '42.00', '44.39')], [inc(3, '42.00'), inc(3, '42.00', '43.66')]],
  ]
  test.each(inputs)('%s', (_name, existing, incoming) => {
    const first = matchVrFills(existing, incoming, TODAY)
    for (const p of perms(incoming)) {
      const got = matchVrFills(existing, p, TODAY)
      expect(got.dropped).toBe(first.dropped)
      expect(key(got.rows)).toEqual(key(first.rows))
    }
  })
})

describe('the distance between two days outside the calendar\'s covered years', () => {
  test('it counts weekdays only, without throwing', () => {
    expect(tradingDaysApart('2035-03-02', '2035-03-05')).toBe(1)
    expect(tradingDaysApart('2035-03-05', '2035-03-09')).toBe(4)
    expect(tradingDaysApart('2035-03-09', '2035-03-05')).toBe(4)
    expect(tradingDaysApart('2035-03-03', '2035-03-04')).toBe(0)
  })

  test('a fill matches an entry of another day in such a year by the same rules', () => {
    const got = matchVrFills([ex('booked', 3, '44.39', '44.39', { filledOn: '2035-03-05' })], [inc(3, '44.39', '44.39', { date: '2035-03-05' })], '2035-03-06')
    expect(got.dropped).toBe(1)
  })
})
