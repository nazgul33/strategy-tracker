import { describe, expect, test } from 'bun:test'
import { settleByHand } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'
import { confirmSetup, WED } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const HEX12 = /^[0-9a-f]{12}$/

/** 10 shares and a buy row of 2 on 12-03 that ends nothing; the sell row of 12 on 12-08 sells every share once the buy is booked and ends the cycle. */
async function twoDays() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 315_000n, A_START)
  await t.sent(THU, [BUY_2])
  await t.close(THU, 310_000n)
  await t.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(FRI, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(A_DAY, 310_000n)
  await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 12)])
  await t.close(A_NEXT, 340_000n)
  const buy = await t.pending({ side: 'buy', shares: 2, price: 310_000n, filledOn: THU, orderPrice: 320_000n })
  const sell = await t.pending({ side: 'sell', shares: 12, price: 340_000n, filledOn: A_NEXT }, false)
  return { t, buy, sell }
}

/** Cycle 1 sold out on 12-07 (row), cycle 2's buy on 12-08 and its sell-out on 12-09, the clock on 12-10. */
async function threeRows() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 300_000n, A_START)
  await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
  await t.close(A_DAY, 340_000n)
  await t.sent(A_NEXT, [order('buy', 'loc', 'main', 310_000n, 10)], { cycleSeq: 2 })
  await t.close(A_NEXT, 300_000n)
  await t.sent(WED, [order('sell', 'moc', 'quarter', null, 10)], { cycleSeq: 2 })
  await t.close(WED, 340_000n)
  const ids = [
    await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_DAY }),
    await t.pending({ side: 'buy', shares: 10, price: 300_000n, filledOn: A_NEXT, orderPrice: 310_000n }, false),
    await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: WED }, false),
  ]
  const deps = { repos: t.f.repos, now: nyNow('2026-12-10', '10:00') }
  return { t: Object.assign(t, { deps }), ids }
}

describe('the press at the end of a cycle', () => {
  test('the day that would end the cycle asks and stops there; the days before it are written, its rows wait', async () => {
    const { t, buy, sell } = await twoDays()
    const p = pressTools(t)
    const res = await p.pressAll()
    expect(res.ask).toEqual({
      day: A_NEXT, kind: 'cycle-end', endsOn: WED, seq: 1, token: expect.stringMatching(HEX12), leaves: [], later: [],
      book: [{ date: FRI, fills: [] }, { date: A_DAY, fills: [] }],
    })
    expect(res.days.map((d) => [d.day, d.status, d.booked])).toEqual([[THU, 'done', 1], [A_NEXT, 'not-run', 0]])
    expect([await p.status(buy), await p.status(sell)]).toEqual(['confirmed', 'pending'])
    expect(t.f.ib.cycles).toHaveLength(1)
    expect(t.f.ib.settles).toEqual([])
  })

  test('a changed end on the named day asks again with a new token, and nothing of that day is booked', async () => {
    const { t, sell } = await twoDays()
    const p = pressTools(t)
    const first = (await p.pressAll()).ask!
    if (first.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    // A buy and a sell of 2 typed on 12-04 settle that day: the end books one day fewer, with the same shares.
    await t.fill('buy', 2, 310_000n, FRI)
    await t.fill('sell', 2, 310_000n, FRI, 'quarter')
    const before = await t.snapshot()
    const res = await p.pressAll({ day: A_NEXT, acceptCycleEnd: first.token })
    expect(res.ask).toMatchObject({ day: A_NEXT, kind: 'cycle-end', endsOn: WED, seq: 1, book: [{ date: A_DAY, fills: [] }] })
    const again = res.ask!
    if (again.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    expect(again.token).toMatch(HEX12)
    expect(again.token).not.toBe(first.token)
    expect(await t.snapshot()).toEqual(before)
    expect(await p.status(sell)).toBe('pending')

    const done = await p.pressAll({ day: A_NEXT, acceptCycleEnd: again.token })
    expect(done.ask).toBeNull()
    expect(await p.status(sell)).toBe('confirmed')
  })

  test('an earlier day that now ends the cycle asks with its own token, whatever was accepted for a later day; nothing is written', async () => {
    const { t, ids } = await threeRows()
    const p = pressTools(t)
    const asked = (await p.pressAll()).ask!
    expect(asked).toMatchObject({ day: A_DAY, kind: 'cycle-end', endsOn: A_NEXT, seq: 1 })
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const named = await p.pressAll({ day: WED, acceptCycleEnd: asked.token })
    expect(named.ask).toMatchObject({ day: A_DAY, kind: 'cycle-end', token: asked.token })
    for (const id of ids) expect(await p.status(id)).toBe('pending')
    expect(t.f.ib.cycles).toHaveLength(1)
    expect(t.f.ib.settles).toEqual([])
  })

  test('the acceptance covers one end: after it a later day that ends the next cycle asks again', async () => {
    const { t, ids } = await threeRows()
    const p = pressTools(t)
    const asked = (await p.pressAll()).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const second = await p.pressAll({ day: A_DAY, acceptCycleEnd: asked.token })
    expect(second.days.map((d) => [d.day, d.status])).toEqual([[A_DAY, 'done'], [A_NEXT, 'done'], [WED, 'not-run']])
    const token = (second.ask as { token: string }).token
    expect(token).toMatch(HEX12)
    expect(second.ask).toMatchObject({ day: WED, kind: 'cycle-end', endsOn: '2026-12-10', seq: 2 })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(await p.status(ids[2]!)).toBe('pending')

    const third = await p.pressAll({ day: WED, acceptCycleEnd: token })
    expect(third.ask).toBeNull()
    expect(await p.status(ids[2]!)).toBe('confirmed')
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2, 3])
    expect(t.f.ib.settles).toHaveLength(2)
  })

  test('a blocked end is refused whatever is accepted, and books the end once the blocking day is settled', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(FRI, [BUY_2])
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
    await t.close(A_DAY, 340_000n)
    const sell = await t.pending({ side: 'sell', shares: 10, price: 340_000n })
    const p = pressTools(t)
    const before = await t.snapshot()
    const bare = await p.pressAll()
    expect(bare.ask).toBeNull()
    expect(bare.days.find((d) => d.day === A_DAY)).toMatchObject({ status: 'refused', error: 'ib-cycle-end-blocked' })
    const res = await p.pressAll({ day: A_DAY, acceptCycleEnd: true })
    expect(res.ask).toBeNull()
    expect(res.days.find((d) => d.day === A_DAY)).toMatchObject({ status: 'refused', error: 'ib-cycle-end-blocked', refused: [{ key: L(sell), error: 'ib-cycle-end-blocked', days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] }] })
    expect(await t.snapshot()).toEqual(before)

    await settleByHand(t.run, FRI, { fills: [] }, t.deps)
    const again = await p.pressAll({ day: A_DAY, acceptCycleEnd: true })
    expect(again.days.find((d) => d.day === A_DAY)).toMatchObject({ status: 'done', booked: 1 })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})
