import { describe, expect, test } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { DAY, fill, pressSetup } from './vr-confirm-checked-fixture'

const G = `${DAY}:buy`
const L = (id: number) => `L${id}`
const cents = (n: number) => 2000 - 10 * n

/** Rung `n` of a ladder of 2-share LOC buys: its own price, order price, order time. */
const rung = (n: number, over: Partial<RawFill> = {}): RawFill => {
  const price = (cents(n) / 100).toFixed(2)
  return fill({ shares: 2, price, orderPrice: price, orderType: '매수/LOC', orderedShares: 2, orderTime: `09:${String(10 + n).padStart(2, '0')}:00`, ...over })
}
const usd = (n: number): bigint => BigInt(cents(n)) * 100n

describe('a partial press on a day with typed fills (decisions 14 and 16, the second try)', () => {
  async function ladderDay() {
    const s = await pressSetup()
    const typed = []
    for (const n of [3, 4, 5]) typed.push(await s.book('buy', 2, usd(n), DAY))
    // a typed fill beside rung 12 that no row equals: nothing stamps it, so the mark that cites it stays explained
    const beside = await s.book('buy', 2, 187_700n, DAY)
    await s.take({ base64: Buffer.from('ladder').toString('base64'), mime: 'image/png' }, Array.from({ length: 12 }, (_, i) => rung(i + 1)))
    return { s, typed, beside }
  }

  test('after the three same rows are cleared, New ticks every remaining rung and the stamped fills are hand only from-screenshot', async () => {
    const { s, typed, beside } = await ladderDay()
    const [g0] = await s.groups()
    expect(g0!.lines.filter((l) => l.kind === 'same')).toHaveLength(3)
    expect(g0!.lines.filter((l) => l.kind === 'new').every((l) => l.left!.handOnly === null)).toBe(true)
    expect(g0!.lines.filter((l) => l.kind === 'differs').map((l) => [l.left!.handOnly, l.right!.key])).toEqual([[null, `R${beside}`]])

    const first = g0!.lines.filter((l) => l.kind === 'new').slice(0, 6).map((l) => l.left!.key)
    const res = await s.press({ [G]: { take: first } })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 6, cleared: 3 })
    expect((await s.fills()).filter((f) => typed.includes(f.id)).every((f) => f.orderPrice !== null && f.orderTime !== null)).toBe(true)

    const [g] = await s.groups()
    const news = g!.lines.filter((l) => l.kind === 'new')
    expect(news.length).toBe(12 - 3 - 6 - 1)
    expect(news.map((l) => l.left!.handOnly)).toEqual(news.map(() => null))
    // the marks left cite the unstamped typed fill beside rung 12 (price 18.77) and are explained; none cites a stamped fill (19.70, 19.80 or 19.60)
    const marks = news.flatMap((l) => l.left!.tags.flatMap((t) => (t.t === 'mark' ? [t] : [])))
    expect(marks.length).toBeGreaterThan(0)
    expect(marks.map((t) => [t.price, t.explained])).toEqual(marks.map(() => [187_700n, true]))
    // the row that differs from the unstamped typed fill keeps its mark, explained, and "Differs" still ticks it
    const differs = g!.lines.filter((l) => l.kind === 'differs')
    expect(differs.map((l) => [l.left!.handOnly, l.right!.key, l.right!.handOnly])).toEqual([[null, `R${beside}`, null]])
    expect(differs[0]!.left!.tags).toContainEqual(expect.objectContaining({ t: 'mark', kind: 'booked', explained: true }))

    const stamped = g!.lines.filter((l) => l.right !== null && typed.includes(Number(l.right.key.slice(1))))
    expect(stamped.map((l) => [l.kind, l.right!.source, l.right!.handOnly])).toEqual(typed.map(() => ['booked-only', 'screenshot', 'from-screenshot']))

    // what "Match screenshots" would delete: the web ticks the right box of a booked only or differs line that is neither greyed nor hand only
    const deletable = g!.lines.filter((l) => (l.kind === 'booked-only' || l.kind === 'differs') && l.right !== null && l.right.disabled === null && l.right.handOnly === null)
    expect(deletable.flatMap((l) => (typed.includes(Number(l.right!.key.slice(1))) ? [l.right!.key] : []))).toEqual([])
  })

  test('a typed fill with no identity is still tickable on a booked only line', async () => {
    const s = await pressSetup()
    const id = { orderType: '매수/LOC', orderedShares: 10, orderPrice: 452_000n, orderTime: '09:31:00' }
    await s.row({ shares: 10, price: 451_500n, ...id })
    await s.book('buy', 4, 440_000n, DAY, { source: 'capture', ...id })
    const typed = await s.book('buy', 3, 420_000n, DAY)
    const [g] = await s.groups()
    expect(g!.lines.find((l) => l.right?.key === `R${typed}`)).toMatchObject({ kind: 'booked-only', right: { source: 'typed', handOnly: null } })
  })

  test('a second market order at another time is no mark in the view, as at intake', async () => {
    const s = await pressSetup()
    const market = { orderType: '매수/MOC', orderedShares: 3 }
    await s.book('buy', 3, 443_900n, DAY, { source: 'capture', orderPrice: null, ...market, orderTime: '09:31:05' })
    const row = await s.row({ price: 443_900n, orderPrice: null, ...market, orderTime: '10:15:00' })
    const [g] = await s.groups()
    const line = g!.lines.find((l) => l.left?.key === L(row))!
    expect(line.kind).toBe('new')
    expect(line.left!.tags.some((t) => t.t === 'mark')).toBe(false)
    expect(line.left!.handOnly).toBeNull()
  })

  test('a mark refresh that fails after the write is logged and the day is still done', async () => {
    const { s } = await ladderDay()
    const [g] = await s.groups()
    s.repos.vrPendingRepo.update = async () => { throw new Error('db gone') }
    const logged: unknown[][] = []
    const was = console.error
    console.error = (...a: unknown[]) => { logged.push(a) }
    try {
      const res = await s.press({ [G]: { take: g!.lines.filter((l) => l.kind === 'new').slice(0, 2).map((l) => l.left!.key) } })
      expect(res.days[0]).toMatchObject({ status: 'done', booked: 2, cleared: 3 })
    } finally {
      console.error = was
    }
    expect(logged).toHaveLength(1)
    expect(logged[0]![0]).toBe('marks after a stamp not refreshed:')
    expect(logged[0]![2]).toBeInstanceOf(Error)
    expect((logged[0]![2] as Error).message).toBe('db gone')
    expect(await s.fills()).toHaveLength(4 + 2)
    // the fail-safe: the remaining rows keep their stored marks, which cite a stamped fill (19.70), so they stay hand only `marked`
    const [after] = await s.groups()
    const news = after!.lines.filter((l) => l.kind === 'new')
    expect(news.length).toBeGreaterThan(0)
    expect(news.map((l) => l.left!.handOnly)).toEqual(news.map(() => 'marked'))
    expect(news.flatMap((l) => l.left!.tags.flatMap((t) => (t.t === 'mark' ? [[t.price, t.explained ?? false]] : [])))).toEqual(news.map(() => [usd(3), false]))
  })
})
