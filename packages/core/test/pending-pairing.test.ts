import { describe, expect, test } from 'bun:test'
import { pairGroup, type PairItem } from '../src/pending-pairing'

function item(key: string, price: bigint, shares: number, orderKey: string | null = null, fee: number | null = null, link: string | null = null): PairItem {
  return { key, price, shares, fee, orderKey, link }
}

const owner = (withKeys: boolean, patch: { l4Fee?: number | null; r5Fee?: number | null } = {}) => {
  const k = (s: string | null) => (withKeys ? s : null)
  const L = [
    item('L1', 313_000n, 18, k('o31.30')),
    item('L2', 305_000n, 5, k('o30.50')),
    item('L3', 301_000n, 3, k('o30.10')),
    item('L4', 299_000n, 1, k('o29.90'), patch.l4Fee ?? null),
    item('L5', 297_500n, 2, k('o29.75')),
  ]
  const R = [
    item('R1', 313_200n, 15, k('o31.32')),
    item('R2', 310_500n, 5, null),
    item('R3', 309_000n, 4, k('o30.90')),
    item('R4', 304_500n, 5, k('o30.50')),
    item('R5', 299_000n, 1, k('o29.90'), patch.r5Fee ?? null),
  ]
  return { L, R }
}

describe('pairGroup: the owner example', () => {
  test("the owner's example without order prices", () => {
    const { L, R } = owner(false)
    const res = pairGroup('buy', L, R)
    expect(res.lines).toEqual([
      { kind: 'differs', left: 'L1', right: 'R1', note: { apart: 200n, shares: [15, 18] } },
      { kind: 'booked-only', left: null, right: 'R2', note: null },
      { kind: 'booked-only', left: null, right: 'R3', note: null },
      { kind: 'differs', left: 'L2', right: 'R4', note: { apart: 500n } },
      { kind: 'new', left: 'L3', right: null, note: null },
      { kind: 'same', left: 'L4', right: 'R5', note: null },
      { kind: 'new', left: 'L5', right: null, note: null },
    ])
    expect(res.crossed).toEqual([])
  })

  test("the owner's example with order prices on the screenshot only reads as D11 gives it", () => {
    const { L, R } = owner(true)
    const res = pairGroup(
      'buy',
      L,
      R.map((r) => ({ ...r, orderKey: null })),
    )
    expect(res.lines).toEqual([
      { kind: 'differs', left: 'L1', right: 'R1', note: { apart: 200n, shares: [15, 18] } },
      { kind: 'booked-only', left: null, right: 'R2', note: null },
      { kind: 'booked-only', left: null, right: 'R3', note: null },
      { kind: 'differs', left: 'L2', right: 'R4', note: { apart: 500n } },
      { kind: 'new', left: 'L3', right: null, note: null },
      { kind: 'same', left: 'L4', right: 'R5', note: null },
      { kind: 'new', left: 'L5', right: null, note: null },
    ])
    expect(res.crossed).toEqual([])
  })

  test("the owner's example with order prices on both sides: different known orders never pair (decision 15)", () => {
    const { L, R } = owner(true)
    const res = pairGroup('buy', L, R)
    // 31.30 and 31.32 are different known orders, so they never draw a line. The typed 31.05 fill (no order) is the only free row a
    // known order may pair with: the nearest row, 31.30, takes it as `differs`; 31.32 and 30.90 are booked only.
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'differs', left: 'L1', right: 'R2', note: { apart: 2_500n, shares: [5, 18] } },
      { kind: 'booked-only', left: null, right: 'R3', note: null },
      { kind: 'update', left: 'L2', right: 'R4', note: { fill: 500n } },
      { kind: 'new', left: 'L3', right: null, note: null },
      { kind: 'same', left: 'L4', right: 'R5', note: null },
      { kind: 'new', left: 'L5', right: null, note: null },
    ])
    expect(res.why).toEqual([])
    expect(res.crossed).toEqual([])
  })

  test("the owner's example with order prices and no typed fill: 31.30 is new and 31.32 is booked only", () => {
    const { L, R } = owner(true)
    const res = pairGroup(
      'buy',
      L,
      R.filter((r) => r.key !== 'R2'),
    )
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'new', left: 'L1', right: null, note: null },
      { kind: 'booked-only', left: null, right: 'R3', note: null },
      { kind: 'update', left: 'L2', right: 'R4', note: { fill: 500n } },
      { kind: 'new', left: 'L3', right: null, note: null },
      { kind: 'same', left: 'L4', right: 'R5', note: null },
      { kind: 'new', left: 'L5', right: null, note: null },
    ])
    expect(res.why).toEqual([])
  })

  test('a fill booked from an earlier screenshot beside a new row of another known order: booked only and new, never differs', () => {
    const res = pairGroup('buy', [item('L1', 311_000n, 3, 'o31.10')], [item('R1', 313_000n, 3, 'o31.30')])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'new', left: 'L1', right: null, note: null },
    ])
    expect(res.why).toEqual([])
  })

  test('a typed fill (no order) still pairs differs with the nearest row of a known order', () => {
    const res = pairGroup('buy', [item('L1', 311_000n, 3, 'o31.10')], [item('R1', 313_000n, 3)])
    expect(res.lines).toEqual([{ kind: 'differs', left: 'L1', right: 'R1', note: { apart: 2_000n } }])
    const reverse = pairGroup('buy', [item('L1', 311_000n, 3)], [item('R1', 313_000n, 3, 'o31.30')])
    expect(reverse.lines).toEqual([{ kind: 'differs', left: 'L1', right: 'R1', note: { apart: 2_000n } }])
  })

  test('a read fee that differs makes the 29.90 line update on the same order and differs at 0.00 apart without one', () => {
    const withKeys = owner(true, { l4Fee: 41, r5Fee: 39 })
    const a = pairGroup('buy', withKeys.L, withKeys.R)
    expect(a.lines).toContainEqual({ kind: 'update', left: 'L4', right: 'R5', note: { fee: [39, 41] } })
    const noKeys = owner(false, { l4Fee: 41, r5Fee: 39 })
    const b = pairGroup('buy', noKeys.L, noKeys.R)
    expect(b.lines).toContainEqual({ kind: 'differs', left: 'L4', right: 'R5', note: { apart: 0n } })
  })

  test('a replace by a row with no fee notes the fill fee going to the automatic fee, on update and on differs', () => {
    const update = pairGroup('buy', [item('L1', 300_000n, 5, 'o30.00')], [item('R1', 299_500n, 5, 'o30.00', 120)])
    expect(update.lines).toEqual([{ kind: 'update', left: 'L1', right: 'R1', note: { fill: 500n, fee: [120, null] } }])
    const differs = pairGroup('buy', [item('L1', 300_000n, 5, 'o30.00')], [item('R1', 299_500n, 6, null, 120)])
    expect(differs.lines).toEqual([{ kind: 'differs', left: 'L1', right: 'R1', note: { apart: 500n, shares: [6, 5], fee: [120, null] } }])
  })

  test('no fee note when neither side has a fee', () => {
    const res = pairGroup('buy', [item('L1', 300_000n, 5, 'o30.00')], [item('R1', 299_500n, 5, 'o30.00')])
    expect(res.lines).toEqual([{ kind: 'update', left: 'L1', right: 'R1', note: { fill: 500n } }])
  })

  test('a row with no fee is identical whatever the fill fee', () => {
    const { L, R } = owner(true, { l4Fee: null, r5Fee: 39 })
    expect(pairGroup('buy', L, R).lines).toContainEqual({ kind: 'same', left: 'L4', right: 'R5', note: null })
  })

  test('a read fee equal to the fill fee is identical', () => {
    const { L, R } = owner(true, { l4Fee: 39, r5Fee: 39 })
    expect(pairGroup('buy', L, R).lines).toContainEqual({ kind: 'same', left: 'L4', right: 'R5', note: null })
  })
})

describe('pairGroup: crossing', () => {
  test('the nearest pair crosses and the row stays new with its why note', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K'), item('L2', 90_000n, 3)], [item('R1', 110_000n, 3), item('R2', 95_000n, 5, 'K')])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'update', left: 'L1', right: 'R2', note: { fill: 5_000n } },
      { kind: 'new', left: 'L2', right: null, note: null },
    ])
    expect(res.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
    expect(res.crossed).toEqual([])
  })

  test('a crossing same-order pair leaves its left row crossed', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')], [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5)])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'same', left: 'L1', right: 'R2', note: null },
      { kind: 'new', left: 'L2', right: null, note: null },
    ])
    expect(res.crossed).toEqual(['L2'])
    // L2 and R1 are the same known order: step 3 skips them for crossing, records the why note there, and L2 is hand-only `crossed`.
    expect(res.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
  })

  test('a why note is dropped when the row is paired after all', () => {
    // L2 first meets R1 (crosses the anchor), then pairs with R3, which sits below the anchor.
    const res = pairGroup(
      'buy',
      [item('L1', 100_000n, 5, 'K'), item('L2', 90_000n, 3)],
      [item('R1', 105_000n, 3), item('R2', 100_000n, 5, 'K'), item('R3', 50_000n, 3)],
    )
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'same', left: 'L1', right: 'R2', note: null },
      { kind: 'differs', left: 'L2', right: 'R3', note: { apart: 40_000n } },
    ])
    expect(res.why).toEqual([])
  })
})

describe('pairGroup: the why note of a crossed same-order row', () => {
  test('names the nearest same-order fill, and is dropped when the row is paired after all', () => {
    // L2 (K) has two same-order fills, R1 and R3; both cross the L1/R2 pair, R1 is the nearer in price.
    const res = pairGroup(
      'buy',
      [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')],
      [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5), item('R3', 150_000n, 3, 'K')],
    )
    expect(res.crossed).toEqual(['L2'])
    expect(res.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
    const paired = pairGroup('buy', [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')], [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5), item('R3', 50_000n, 3)])
    expect(paired.crossed).toEqual(['L2'])
    expect(paired.lines.find((l) => l.left === 'L2')).toMatchObject({ kind: 'differs', right: 'R3' })
    expect(paired.why).toEqual([])
  })
})

describe('pairGroup: order of the steps', () => {
  test('identical before same order before nearest', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K')], [item('R1', 100_000n, 6, 'K'), item('R2', 100_000n, 5)])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'same', left: 'L1', right: 'R2', note: null },
    ])
  })

  test('a nearer price loses to a same-order pair', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K')], [item('R1', 100_100n, 5), item('R2', 95_000n, 5, 'K')])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'update', left: 'L1', right: 'R2', note: { fill: 5_000n } },
    ])
  })

  test('a link pairs before order keys', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K', null, 'R2')], [item('R1', 100_000n, 6, 'K'), item('R2', 99_000n, 5, 'J')])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R1', note: null },
      { kind: 'update', left: 'L1', right: 'R2', note: { fill: 1_000n } },
    ])
    expect(res.elsewhere).toEqual([])
  })

  test('a linked left equal to another right pairs with its link, not with the equal one', () => {
    const res = pairGroup('buy', [item('C1', 97_000n, 10, null, null, 'R1')], [item('R1', 96_500n, 10), item('R2', 97_000n, 10)])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R2', note: null },
      { kind: 'update', left: 'C1', right: 'R1', note: { fill: 500n } },
    ])
  })

  test('a linked left identical to its link is same; with different order keys it is an update', () => {
    expect(pairGroup('buy', [item('L1', 100_000n, 5, 'K', null, 'R1')], [item('R1', 100_000n, 5, 'K')]).lines).toEqual([
      { kind: 'same', left: 'L1', right: 'R1', note: null },
    ])
    expect(pairGroup('buy', [item('L1', 100_000n, 5, 'K', null, 'R1')], [item('R1', 100_000n, 5, 'J')]).lines).toEqual([
      { kind: 'update', left: 'L1', right: 'R1', note: null },
    ])
  })

  test('a linked left whose link would cross a link stays new, never pairs elsewhere, and is crossed', () => {
    const res = pairGroup(
      'buy',
      [item('L1', 100_000n, 5, null, null, 'R1'), item('L2', 95_000n, 5, null, null, 'R2')],
      [item('R1', 90_000n, 5), item('R2', 96_000n, 5), item('R3', 95_000n, 5)],
    )
    expect(res.lines.filter((l) => l.left === 'L2')).toEqual([{ kind: 'new', left: 'L2', right: null, note: null }])
    expect(res.lines.find((l) => l.left === 'L1')).toMatchObject({ kind: 'update', right: 'R1' })
    expect(res.lines.find((l) => l.right === 'R3')).toMatchObject({ kind: 'booked-only', left: null })
    expect(res.crossed).toEqual(['L2'])
    expect(res.elsewhere).toEqual([])
  })

  test('a linked left whose link is taken or missing stays new', () => {
    const taken = pairGroup('buy', [item('L1', 100_000n, 5, null, null, 'R1'), item('L2', 100_000n, 5, null, null, 'R1')], [item('R1', 100_000n, 5), item('R2', 100_000n, 5)])
    expect(taken.lines.filter((l) => l.kind === 'new')).toHaveLength(1)
    expect(taken.lines.find((l) => l.right === 'R2')!.kind).toBe('booked-only')
    expect(taken.elsewhere).toEqual(['L2'])
    const gone = pairGroup('buy', [item('L1', 100_000n, 5, null, null, 'R9')], [item('R1', 100_000n, 5)])
    expect(gone.lines).toEqual([
      { kind: 'new', left: 'L1', right: null, note: null },
      { kind: 'booked-only', left: null, right: 'R1', note: null },
    ])
    expect(gone.elsewhere).toEqual(['L1'])
    const apart = pairGroup('buy', [{ ...item('L1', 100_000n, 5, null, null, 'R1'), apart: ['R1'] }], [item('R1', 100_000n, 5)])
    expect(apart.elsewhere).toEqual(['L1'])
  })

  test('shares that differ show on an update, booked first', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K')], [item('R1', 100_000n, 4, 'K')])
    expect(res.lines).toEqual([{ kind: 'update', left: 'L1', right: 'R1', note: { shares: [4, 5] } }])
  })
})

describe('pairGroup: sorting and shapes', () => {
  test('sells sorted low to high', () => {
    const res = pairGroup(
      'sell',
      [item('L1', 110_000n, 5), item('L2', 100_000n, 5)],
      [item('R1', 110_000n, 5), item('R2', 100_000n, 5)],
    )
    expect(res.lines).toEqual([
      { kind: 'same', left: 'L2', right: 'R2', note: null },
      { kind: 'same', left: 'L1', right: 'R1', note: null },
    ])
  })

  test('ties by order key, then shares, then key', () => {
    const left = [item('a', 100_000n, 3), item('b', 100_000n, 2, 'Z'), item('e', 100_000n, 3, 'A'), item('d', 100_000n, 2, 'A'), item('c', 100_000n, 2, 'A')]
    const res = pairGroup('buy', left, [])
    expect(res.lines.map((l) => l.left)).toEqual(['c', 'd', 'e', 'b', 'a'])
  })

  test('an empty left side gives booked-only lines in price order', () => {
    const res = pairGroup('buy', [], [item('R1', 90_000n, 1), item('R2', 100_000n, 1)])
    expect(res.lines).toEqual([
      { kind: 'booked-only', left: null, right: 'R2', note: null },
      { kind: 'booked-only', left: null, right: 'R1', note: null },
    ])
    expect(res.why).toEqual([])
    expect(res.crossed).toEqual([])
  })

  test('an empty right side gives new lines in price order', () => {
    const res = pairGroup('sell', [item('L1', 110_000n, 1), item('L2', 100_000n, 1)], [])
    expect(res.lines).toEqual([
      { kind: 'new', left: 'L2', right: null, note: null },
      { kind: 'new', left: 'L1', right: null, note: null },
    ])
  })

  test('a free row between anchors keeps its column place', () => {
    const res = pairGroup(
      'buy',
      [item('L1', 100_000n, 5), item('L2', 90_000n, 1), item('L3', 80_000n, 5)],
      [item('R1', 100_000n, 5), item('R2', 80_000n, 5)],
    )
    expect(res.lines).toEqual([
      { kind: 'same', left: 'L1', right: 'R1', note: null },
      { kind: 'new', left: 'L2', right: null, note: null },
      { kind: 'same', left: 'L3', right: 'R2', note: null },
    ])
  })

  test('equal-price rows never cross: a typed fill among one close rows pairs with an unmatched key', () => {
    const left = ['26.92', '26.95', '27.00', '27.05', '27.10'].map((k, i) => item(`L${i + 1}`, 269_000n, 1, `o${k}`))
    const right = [item('R1', 269_000n, 1, 'o26.95'), item('R2', 269_000n, 1, 'o27.00'), item('R3', 269_000n, 1, 'o27.10'), item('R4', 269_000n, 1)]
    const res = pairGroup('buy', left, right)
    // Pass (b): the first free left row in column order, L1 (26.92), takes the typed fill.
    expect(res.lines).toEqual([
      { kind: 'same', left: 'L1', right: 'R4', note: null },
      { kind: 'same', left: 'L2', right: 'R1', note: null },
      { kind: 'same', left: 'L3', right: 'R2', note: null },
      { kind: 'new', left: 'L4', right: null, note: null },
      { kind: 'same', left: 'L5', right: 'R3', note: null },
    ])
    expect(res.why).toEqual([])
    expect(res.crossed).toEqual([])
  })

  test('two typed rows and two keyed rows of one price: the typed rows pair first', () => {
    const res = pairGroup('buy', [item('x', 100_000n, 2, 'B'), item('y', 100_000n, 2)], [item('q', 100_000n, 2, 'A'), item('p', 100_000n, 2)])
    // x (B) and q (A) are different known orders, so they never pair (decision 15).
    expect(res.lines).toEqual([
      { kind: 'new', left: 'x', right: null, note: null },
      { kind: 'booked-only', left: null, right: 'q', note: null },
      { kind: 'same', left: 'y', right: 'p', note: null },
    ])
    expect(res.why).toEqual([])
    expect(res.crossed).toEqual([])
  })

  test('no distance limit: 1.00 pairs with 100.00 when nothing else is free', () => {
    const res = pairGroup('buy', [item('L1', 10_000n, 5)], [item('R1', 1_000_000n, 5)])
    expect(res.lines).toEqual([{ kind: 'differs', left: 'L1', right: 'R1', note: { apart: 990_000n } }])
  })

  test('30 rungs against 25 fills in under 50 ms', () => {
    const left = Array.from({ length: 30 }, (_, i) => item(`L${i}`, BigInt(1_000_000 - i * 10_000), 1 + (i % 3)))
    const right = Array.from({ length: 25 }, (_, i) => item(`R${i}`, BigInt(1_005_000 - i * 12_000), 1 + (i % 4)))
    const start = performance.now()
    const res = pairGroup('buy', left, right)
    const ms = performance.now() - start
    expect(ms).toBeLessThan(50)
    const left2 = res.lines.filter((l) => l.left !== null).length
    const right2 = res.lines.filter((l) => l.right !== null).length
    expect([left2, right2]).toEqual([30, 25])
  })
})

describe('pairGroup: properties over seeded random groups', () => {
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  test('200 groups: every key once, both columns monotone, no strict crossing', () => {
    const next = rng(20261214)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!
    const prices = [100_000n, 110_000n, 120_000n, 130_000n]
    const keys = [null, null, 'A', 'B', 'C']
    const fees = [null, null, 39, 41]
    const make = (prefix: string, n: number): PairItem[] =>
      Array.from({ length: n }, (_, i) => item(`${prefix}${i}`, pick(prices), pick([1, 2]), pick(keys), pick(fees)))
    for (let g = 0; g < 200; g++) {
      const side = next() < 0.5 ? 'buy' : 'sell'
      const left = make('L', Math.floor(next() * 8))
      const right = make('R', Math.floor(next() * 8))
      const res = pairGroup(side, left, right)
      const price = new Map([...left, ...right].map((i) => [i.key, i.price]))
      const lk = res.lines.flatMap((l) => (l.left === null ? [] : [l.left]))
      const rk = res.lines.flatMap((l) => (l.right === null ? [] : [l.right]))
      expect([...lk].sort()).toEqual(left.map((i) => i.key).sort())
      expect([...rk].sort()).toEqual(right.map((i) => i.key).sort())
      const sign = side === 'buy' ? -1n : 1n
      for (const col of [lk, rk]) {
        for (let i = 1; i < col.length; i++) expect((price.get(col[i]!)! - price.get(col[i - 1]!)!) * sign >= 0n).toBe(true)
      }
      const pairs = res.lines.filter((l) => l.left !== null && l.right !== null)
      for (const a of pairs) {
        for (const b of pairs) {
          const dl = (price.get(b.left!)! - price.get(a.left!)!) * sign
          const dr = (price.get(b.right!)! - price.get(a.right!)!) * sign
          expect(dl > 0n && dr < 0n).toBe(false)
        }
      }
    }
  })
})

describe('pairGroup: apart', () => {
  test('a left item never pairs with a right key it holds apart: identical, same order and nearest all pass it by', () => {
    const r = pairGroup('buy', [{ ...item('L1', 300_000n, 12), apart: ['R1'] }], [item('R1', 300_000n, 12)])
    expect(r.lines.map((l) => [l.kind, l.left, l.right])).toEqual([['new', 'L1', null], ['booked-only', null, 'R1']])
    const keyed = pairGroup('buy', [{ ...item('L1', 300_500n, 12, 'o1'), apart: ['R1'] }, item('L2', 299_000n, 3)], [item('R1', 300_000n, 12, 'o1')])
    expect(keyed.lines.find((l) => l.right === 'R1')).toMatchObject({ kind: 'differs', left: 'L2' })
    const linked = pairGroup('buy', [{ ...item('L1', 300_000n, 12, null, null, 'R1'), apart: ['R1'] }], [item('R1', 300_000n, 12)])
    expect(linked.lines.map((l) => [l.kind, l.left, l.right])).toEqual([['new', 'L1', null], ['booked-only', null, 'R1']])
  })
})
