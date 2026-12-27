import { describe, expect, test } from 'bun:test'
import { pairGroup, type PairItem, type PairLine, type PairNote } from '../src/pending-pairing'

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

const same = (left: string, right: string): PairLine => ({ kind: 'same', left, right, note: null })
const update = (left: string, right: string, note: PairNote | null): PairLine => ({ kind: 'update', left, right, note })
const differs = (left: string, right: string, note: PairNote): PairLine => ({ kind: 'differs', left, right, note })
const added = (left: string): PairLine => ({ kind: 'new', left, right: null, note: null })
const booked = (right: string): PairLine => ({ kind: 'booked-only', left: null, right, note: null })

type Case = [name: string, group: { L: PairItem[]; R: PairItem[] }, lines: PairLine[]]

// Buy groups that leave no why note, crossed row or lost link.
const CASES: Case[] = [
  // 31.30 and 31.32 are different known orders, so they never draw a line. The typed 31.05 fill (no order) is the only free row a
  // known order may pair with: the nearest row, 31.30, takes it as `differs`; 31.32 and 30.90 are booked only.
  ["the owner's example with order prices on both sides: different known orders never pair (decision 15)", owner(true), [
    booked('R1'), differs('L1', 'R2', { apart: 2_500n, shares: [5, 18] }), booked('R3'), update('L2', 'R4', { fill: 500n }),
    added('L3'), same('L4', 'R5'), added('L5'),
  ]],
  ['a fill booked from an earlier screenshot beside a new row of another known order: booked only and new, never differs',
    { L: [item('L1', 311_000n, 3, 'o31.10')], R: [item('R1', 313_000n, 3, 'o31.30')] }, [booked('R1'), added('L1')]],
  ['a typed fill (no order) pairs differs with the nearest row of a known order',
    { L: [item('L1', 311_000n, 3, 'o31.10')], R: [item('R1', 313_000n, 3)] }, [differs('L1', 'R1', { apart: 2_000n })]],
  ['a row of a known order pairs differs with a typed fill',
    { L: [item('L1', 311_000n, 3)], R: [item('R1', 313_000n, 3, 'o31.30')] }, [differs('L1', 'R1', { apart: 2_000n })]],
  ['identical before same order before nearest',
    { L: [item('L1', 100_000n, 5, 'K')], R: [item('R1', 100_000n, 6, 'K'), item('R2', 100_000n, 5)] }, [booked('R1'), same('L1', 'R2')]],
  ['a nearer price loses to a same-order pair',
    { L: [item('L1', 100_000n, 5, 'K')], R: [item('R1', 100_100n, 5), item('R2', 95_000n, 5, 'K')] },
    [booked('R1'), update('L1', 'R2', { fill: 5_000n })]],
  ['a link pairs before order keys',
    { L: [item('L1', 100_000n, 5, 'K', null, 'R2')], R: [item('R1', 100_000n, 6, 'K'), item('R2', 99_000n, 5, 'J')] },
    [booked('R1'), update('L1', 'R2', { fill: 1_000n })]],
  ['a linked left equal to another right pairs with its link, not with the equal one',
    { L: [item('C1', 97_000n, 10, null, null, 'R1')], R: [item('R1', 96_500n, 10), item('R2', 97_000n, 10)] },
    [booked('R2'), update('C1', 'R1', { fill: 500n })]],
  ['a linked left identical to its link is same',
    { L: [item('L1', 100_000n, 5, 'K', null, 'R1')], R: [item('R1', 100_000n, 5, 'K')] }, [same('L1', 'R1')]],
  ['a linked left with another order key than its link is an update',
    { L: [item('L1', 100_000n, 5, 'K', null, 'R1')], R: [item('R1', 100_000n, 5, 'J')] }, [update('L1', 'R1', null)]],
  ['shares that differ show on an update, booked first',
    { L: [item('L1', 100_000n, 5, 'K')], R: [item('R1', 100_000n, 4, 'K')] }, [update('L1', 'R1', { shares: [4, 5] })]],
  ['no distance limit: 1.00 pairs with 100.00 when nothing else is free',
    { L: [item('L1', 10_000n, 5)], R: [item('R1', 1_000_000n, 5)] }, [differs('L1', 'R1', { apart: 990_000n })]],
  // Pass (c): the first free left row in column order, L1 (26.92), takes the typed fill.
  ['equal-price rows never cross: a typed fill among one close rows pairs with an unmatched key', {
    L: ['26.92', '26.95', '27.00', '27.05', '27.10'].map((k, i) => item(`L${i + 1}`, 269_000n, 1, `o${k}`)),
    R: [item('R1', 269_000n, 1, 'o26.95'), item('R2', 269_000n, 1, 'o27.00'), item('R3', 269_000n, 1, 'o27.10'), item('R4', 269_000n, 1)],
  }, [same('L1', 'R4'), same('L2', 'R1'), same('L3', 'R2'), added('L4'), same('L5', 'R3')]],
  // x (B) and q (A) are different known orders, so they never pair (decision 15).
  ['two typed rows and two keyed rows of one price: the typed rows pair first',
    { L: [item('x', 100_000n, 2, 'B'), item('y', 100_000n, 2)], R: [item('q', 100_000n, 2, 'A'), item('p', 100_000n, 2)] },
    [added('x'), booked('q'), same('y', 'p')]],
]

describe('pairGroup: the lines', () => {
  test("the owner's example without order prices", () => {
    const { L, R } = owner(false)
    const res = pairGroup('buy', L, R)
    expect(res.lines).toEqual([
      differs('L1', 'R1', { apart: 200n, shares: [15, 18] }), booked('R2'), booked('R3'), differs('L2', 'R4', { apart: 500n }),
      added('L3'), same('L4', 'R5'), added('L5'),
    ])
    expect(res.crossed).toEqual([])
  })

  test.each(CASES)('%s', (_name, { L, R }, lines) => {
    expect(pairGroup('buy', L, R)).toEqual({ lines, why: [], crossed: [], elsewhere: [] })
  })
})

describe('pairGroup: fees', () => {
  test('a read fee that differs makes the 29.90 line update on the same order and differs at 0.00 apart without one', () => {
    const withKeys = owner(true, { l4Fee: 41, r5Fee: 39 })
    expect(pairGroup('buy', withKeys.L, withKeys.R).lines).toContainEqual(update('L4', 'R5', { fee: [39, 41] }))
    const noKeys = owner(false, { l4Fee: 41, r5Fee: 39 })
    expect(pairGroup('buy', noKeys.L, noKeys.R).lines).toContainEqual(differs('L4', 'R5', { apart: 0n }))
  })

  test('a replace by a row with no fee notes the fill fee going to the automatic fee, on update and on differs', () => {
    const replaced = pairGroup('buy', [item('L1', 300_000n, 5, 'o30.00')], [item('R1', 299_500n, 5, 'o30.00', 120)])
    expect(replaced.lines).toEqual([update('L1', 'R1', { fill: 500n, fee: [120, null] })])
    const other = pairGroup('buy', [item('L1', 300_000n, 5, 'o30.00')], [item('R1', 299_500n, 6, null, 120)])
    expect(other.lines).toEqual([differs('L1', 'R1', { apart: 500n, shares: [6, 5], fee: [120, null] })])
  })

  test('a row with no fee is identical whatever the fill fee, and so is a read fee equal to it', () => {
    for (const l4Fee of [null, 39]) {
      const { L, R } = owner(true, { l4Fee, r5Fee: 39 })
      expect(pairGroup('buy', L, R).lines, `${l4Fee}`).toContainEqual(same('L4', 'R5'))
    }
  })
})

describe('pairGroup: crossing', () => {
  test('the nearest pair crosses and the row stays new with its why note', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5, 'K'), item('L2', 90_000n, 3)], [item('R1', 110_000n, 3), item('R2', 95_000n, 5, 'K')])
    expect(res.lines).toEqual([booked('R1'), update('L1', 'R2', { fill: 5_000n }), added('L2')])
    expect(res.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
    expect(res.crossed).toEqual([])
  })

  test('a crossing same-order pair leaves its left row crossed, with a why note that goes when the row is paired after all', () => {
    const res = pairGroup('buy', [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')], [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5)])
    expect(res.lines).toEqual([booked('R1'), same('L1', 'R2'), added('L2')])
    expect(res.crossed).toEqual(['L2'])
    // L2 and R1 are the same known order: step 3 skips them for crossing, records the why note there, and L2 is hand-only `crossed`.
    expect(res.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
    // Of two same-order fills that cross, the note names the nearer in price.
    const two = pairGroup(
      'buy',
      [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')],
      [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5), item('R3', 150_000n, 3, 'K')],
    )
    expect(two.crossed).toEqual(['L2'])
    expect(two.why).toEqual([{ left: 'L2', nearest: 'R1', crosses: { left: 'L1', right: 'R2' } }])
    const paired = pairGroup('buy', [item('L1', 100_000n, 5), item('L2', 90_000n, 3, 'K')], [item('R1', 102_000n, 3, 'K'), item('R2', 100_000n, 5), item('R3', 50_000n, 3)])
    expect(paired.crossed).toEqual(['L2'])
    expect(paired.lines.find((l) => l.left === 'L2')).toMatchObject({ kind: 'differs', right: 'R3' })
    expect(paired.why).toEqual([])
  })
})

describe('pairGroup: links that do not pair', () => {
  test('a linked left whose link would cross a link stays new, never pairs elsewhere, and is crossed', () => {
    const res = pairGroup(
      'buy',
      [item('L1', 100_000n, 5, null, null, 'R1'), item('L2', 95_000n, 5, null, null, 'R2')],
      [item('R1', 90_000n, 5), item('R2', 96_000n, 5), item('R3', 95_000n, 5)],
    )
    expect(res.lines.filter((l) => l.left === 'L2')).toEqual([added('L2')])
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
    expect(gone.lines).toEqual([added('L1'), booked('R1')])
    expect(gone.elsewhere).toEqual(['L1'])
    const apart = pairGroup('buy', [{ ...item('L1', 100_000n, 5, null, null, 'R1'), apart: ['R1'] }], [item('R1', 100_000n, 5)])
    expect(apart.elsewhere).toEqual(['L1'])
  })
})

describe('pairGroup: sorting and size', () => {
  test('ties by order key, then shares, then key', () => {
    const left = [item('a', 100_000n, 3), item('b', 100_000n, 2, 'Z'), item('e', 100_000n, 3, 'A'), item('d', 100_000n, 2, 'A'), item('c', 100_000n, 2, 'A')]
    const res = pairGroup('buy', left, [])
    expect(res.lines.map((l) => l.left)).toEqual(['c', 'd', 'e', 'b', 'a'])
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
