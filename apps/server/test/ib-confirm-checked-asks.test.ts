import { describe, expect, test } from 'bun:test'
import type { PressResult } from '../src/domain/pending-press'
import { endBlocked } from '../src/domain/ib/confirm-checked-names'
import { IbCycleEndBlockedError } from '../src/domain/ib/write-errors'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, A_TICKER, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { laterGroup, L, pressTools, R } from './ib-confirm-checked-fixture'
import { confirmSetup, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const TOKEN = /^[0-9a-f]{12}$/
const day0 = (r: PressResult, n = 0) => r.days[n]!

/**
 * 10 shares booked at $31.50. A buy of 2 is assumed filled on 12-03 and a sell of 2 on 12-04; 12-07's buy is not reached. 12-08's orders sell
 * 10 at the close ($34.00): booked, with the two assumed days before it, that ends the cycle on the morning of 12-09.
 */
async function sellOutDay(): Promise<ConfirmSetup & { sell: number }> {
  const t = await confirmSetup()
  await t.fill('buy', 10, 315_000n, A_START)
  await t.sent(THU, [order('buy', 'loc', 'main', 320_000n, 2)])
  await t.close(THU, 310_000n)
  await t.sent(FRI, [order('sell', 'moc', 'quarter', null, 2)])
  await t.close(FRI, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(A_DAY, 310_000n)
  await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 10)])
  await t.close(A_NEXT, 340_000n)
  const sell = await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_NEXT })
  return Object.assign(t, { sell })
}

describe('the cycle-end ask', () => {
  test('the cycle-end ask stops the press before the day with endsOn, seq, book, token, leaves and later; nothing of the day written', async () => {
    const t = await sellOutDay()
    const p = pressTools(t)
    const body = await p.bodyOf({ [A_NEXT]: { take: [L(t.sell)] } })
    body.groups.push(laterGroup(WED))
    const before = await t.snapshot()
    const res = await p.pressBody(body)
    expect(res.ask).toEqual({
      day: A_NEXT, kind: 'cycle-end', endsOn: WED, seq: 1, token: expect.stringMatching(TOKEN), leaves: [], later: [WED],
      book: [
        { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: 310_000n }] },
        { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: 310_000n }] },
        { date: A_DAY, fills: [] },
      ],
    })
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[A_NEXT, 'not-run'], [WED, 'not-run']])
    expect(await t.snapshot()).toEqual(before)
  })

  test('the repeat with accept { day, acceptCycleEnd: token } books the day with the closing', async () => {
    const t = await sellOutDay()
    const p = pressTools(t)
    const ticks = { [A_NEXT]: { take: [L(t.sell)] } }
    const asked = (await p.press(ticks)).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const res = await p.press(ticks, { day: A_NEXT, acceptCycleEnd: asked.token })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1 })
    expect(await p.status(t.sell)).toBe('confirmed')
    expect(t.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    expect(t.f.ib.settles[0]!.fillIds).toHaveLength(2)
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[THU, 'assumed'], [FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('a token accepted for another day does not count', async () => {
    const t = await sellOutDay()
    const p = pressTools(t)
    const ticks = { [A_NEXT]: { take: [L(t.sell)] } }
    const asked = (await p.press(ticks)).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const res = await p.press(ticks, { day: A_DAY, acceptCycleEnd: asked.token })
    expect(res.ask).toMatchObject({ day: A_NEXT, kind: 'cycle-end', token: asked.token })
    expect(await p.status(t.sell)).toBe('pending')
    expect(t.f.ib.cycles).toHaveLength(1)
  })

  test('a blocked end refuses the day ib-cycle-end-blocked, whatever is accepted', async () => {
    const t = await confirmSetup()
    const p = pressTools(t)
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(FRI, [order('buy', 'loc', 'main', 320_000n, 2)])
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
    await t.close(A_DAY, 340_000n)
    const sell = await t.pending({ side: 'sell', shares: 10, price: 340_000n })
    const before = await t.snapshot()
    for (const accept of [null, { day: A_DAY, acceptCycleEnd: true as const }]) {
      const res = await p.press({ [A_DAY]: { take: [L(sell)] } }, accept)
      expect(res.ask).toBeNull()
      expect(day0(res)).toMatchObject({ status: 'refused', error: 'ib-cycle-end-blocked', refused: [{ key: L(sell), error: 'ib-cycle-end-blocked', days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] }] })
    }
    expect(await t.snapshot()).toEqual(before)
  })

  test('endBlocked: the first key carries the code and the days, every other key is held by it', async () => {
    const days = [{ date: FRI, why: 'flagged' as const, flag: 'no-close' as const }]
    const refusal = endBlocked(new IbCycleEndBlockedError(A_NEXT, 1, days), ['A0', 'A1', 'R7'])
    expect(refusal.error).toBe('ib-cycle-end-blocked')
    expect(refusal.refused).toEqual([
      { key: 'A0', error: 'ib-cycle-end-blocked', days },
      { key: 'A1', error: 'pending-day-held', by: 'A0' },
      { key: 'R7', error: 'pending-day-held', by: 'A0' },
    ])
    expect(endBlocked(new IbCycleEndBlockedError(A_NEXT, 1, days), []).refused).toEqual([])
  })

  test('a tick on a row greyed cycle-closed makes the day stale', async () => {
    const t = await sellOutDay()
    const p = pressTools(t)
    const ticks = { [A_NEXT]: { take: [L(t.sell)] } }
    const asked = (await p.press(ticks)).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    await p.press(ticks, { day: A_NEXT, acceptCycleEnd: asked.token })
    const old = await t.pending({ filledOn: A_DAY, captureId: 8, shares: 2, price: 290_000n })
    const [g] = (await p.groups()).filter((x) => x.day === A_DAY)
    expect(g!.lines.find((l) => l.left?.key === L(old))!.left!.disabled).toBe('cycle-closed')
    const res = await p.press({ [A_DAY]: { take: [L(old)] } })
    expect(day0(res)).toMatchObject({ status: 'stale', refused: [{ key: L(old), error: 'pending-view-changed' }] })
    expect(await p.status(old)).toBe('pending')
  })
})

describe('the early-loss ask', () => {
  const TUE = '2026-12-08'

  /** 100 shares held, the order day's orders sent at 04:30 and a regular candle of 10:00 that reached the take-profit: the day's sale is assumed (early). */
  async function earlyDay() {
    const t = await confirmSetup(A_TICKER, nyNow(WED, '10:35'))
    const k = candlesKit(t.f, t.runId, A_TICKER)
    await t.fill('buy', 100, 315_000n, A_START)
    await t.close(TUE, 310_000n, 318_000n)
    const tp = DAY_ORDERS.find((o) => o.kind === 'take-profit')!
    await k.sentAt(WED, '04:30', DAY_ORDERS)
    k.candle(WED, '10:00', 'regular', tp.price! + 1_000n)
    return { t, tp }
  }

  test('the early-loss ask: a delete that makes an early take-profit stop counting asks with its dates; acceptEarlyLoss on that day writes it', async () => {
    const { t, tp } = await earlyDay()
    const p = pressTools(t)
    // 100 + 10 - (100 - tp + 10) = tp shares: the sale of the day fits; without the buy of 10 it does not.
    const buy = await t.fill('buy', 10, 310_000n, TUE, 'main')
    await t.fill('sell', 100 - tp.shares + 10, 320_000n, TUE, 'quarter')
    const waiting = await t.pending({ filledOn: TUE, side: 'sell', shares: 1, price: 400_000n })
    const ticks = { [TUE]: { delete: [R(buy)] } }
    const before = structuredClone(t.f.ib.fills)
    const asked = await p.press(ticks)
    expect(asked.ask).toEqual({ day: TUE, kind: 'early-loss', dates: [WED] })
    expect(day0(asked).status).toBe('not-run')
    expect(t.f.ib.fills).toEqual(before)
    const wrong = await p.press(ticks, { day: A_DAY, acceptEarlyLoss: true })
    expect(wrong.ask).toMatchObject({ kind: 'early-loss' })
    const res = await p.press(ticks, { day: TUE, acceptEarlyLoss: true })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'done', deleted: 1, booked: 0 })
    expect(t.f.ib.fills.some((f) => f.id === buy)).toBe(false)
    expect(await p.status(waiting)).toBe('pending')
  })

  test('a booking that makes an early take-profit stop counting asks too (every press day, D-IB2)', async () => {
    const { t, tp } = await earlyDay()
    const p = pressTools(t)
    const row = await t.pending({ side: 'sell', shares: 100 - tp.shares + 1, price: 320_000n, filledOn: TUE })
    const ticks = { [TUE]: { take: [L(row)] } }
    expect((await p.press(ticks)).ask).toEqual({ day: TUE, kind: 'early-loss', dates: [WED] })
    expect(day0(await p.press(ticks, { day: TUE, acceptEarlyLoss: true })).status).toBe('done')
    expect(await p.status(row)).toBe('confirmed')
  })
})

describe('rebookLater', () => {
  const D1 = A_START
  const D3 = THU
  const D4 = FRI

  /** Buys of 4 and 1 on 12-01, a sell of 4 on 12-03, a buy of 2 and a sell of 1 on 12-04: deleting the extra buy sells the cycle out on 12-03, before the fills of 12-04. */
  async function lateFills() {
    const t = await confirmSetup()
    await t.fill('buy', 4, 100_000n, D1, 'main')
    const extra = await t.fill('buy', 1, 100_000n, D1, 'main')
    await t.fill('sell', 4, 120_000n, D3, 'quarter')
    const first = await t.fill('buy', 2, 100_000n, D4, 'main')
    const second = await t.fill('sell', 1, 120_000n, D4, 'quarter')
    const waiting = await t.pending({ filledOn: D1, side: 'sell', shares: 1, price: 900_000n })
    return { t, extra, first, second, waiting }
  }

  test('rebookLater on a day whose whole write is one delete: the ask, then the repeat moves the later fills', async () => {
    const { t, extra, first, second, waiting } = await lateFills()
    const p = pressTools(t)
    const ticks = { [D1]: { delete: [R(extra)] } }
    const before = structuredClone(t.f.ib.fills)
    const body = await p.bodyOf(ticks)
    body.groups.push(laterGroup(WED))
    const asked = await p.pressBody(body)
    expect(asked.ask).toEqual({ day: D1, kind: 'rebook-later', endsOn: D4, later: [WED], moves: [first, second] })
    expect(t.f.ib.fills).toEqual(before)

    // As a typed delete does: the end is asked next (naming the same fills), and the repeat carries both answers.
    const ends = (await p.press(ticks, { day: D1, rebookLater: true })).ask!
    if (ends.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    expect(ends.moves).toEqual([first, second])
    expect(t.f.ib.fills).toEqual(before)
    const res = await p.press(ticks, { day: D1, rebookLater: true, acceptCycleEnd: ends.token })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'done', deleted: 1, booked: 0 })
    const rows = t.f.ib.fills.filter((f) => f.runId === t.runId)
    expect(rows.map((f) => [f.filledOn, f.side, f.shares]).sort()).toEqual([[D1, 'buy', 4], [D3, 'sell', 4], [D4, 'buy', 2], [D4, 'sell', 1]].sort())
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(await p.status(waiting)).toBe('pending')
  })

  test('a day that also books, refused ib-fill-after-cycle-end, is a plain refusal named on its line with no ask', async () => {
    const { t, extra } = await lateFills()
    const p = pressTools(t)
    // The two rows leave the shares as they are, so the day as a whole still sells the cycle out before the fills of 12-04.
    const buy = await t.pending({ filledOn: D1, shares: 1, price: 110_000n, captureId: 8 })
    const sell = await t.pending({ filledOn: D1, side: 'sell', shares: 1, price: 130_000n, captureId: 8 })
    const before = structuredClone(t.f.ib.fills)
    for (const accept of [null, { day: D1, rebookLater: true as const }]) {
      const res = await p.press({ [D1]: { delete: [R(extra)], take: [L(buy), L(sell)] } }, accept)
      expect(res.ask).toBeNull()
      expect(day0(res)).toMatchObject({
        status: 'refused', error: 'ib-fill-after-cycle-end',
        refused: [
          { key: R(extra), error: 'ib-fill-after-cycle-end' }, { key: L(buy), error: 'pending-day-held', by: R(extra) }, { key: L(sell), error: 'pending-day-held', by: R(extra) },
        ],
      })
    }
    expect(t.f.ib.fills).toEqual(before)
  })

  test('a refusal of the accepted rebook that is no ask keeps its own code on the delete key (ib-rebook-ends-next-cycle)', async () => {
    const t = await confirmSetup()
    const p = pressTools(t)
    // Buys of 10 and 5, a sell of 10: deleting the buy of 5 sells the cycle out on 12-03, and the fills that would move end the next cycle themselves (a sell of 3 on 12-07).
    await t.fill('buy', 10, 100_000n, D1, 'main')
    const extra = await t.fill('buy', 5, 100_000n, '2026-12-02', 'main')
    await t.fill('sell', 10, 120_000n, D3, 'quarter')
    await t.fill('buy', 3, 100_000n, D4, 'main')
    await t.fill('sell', 3, 120_000n, A_DAY, 'quarter')
    await t.fill('buy', 1, 100_000n, A_NEXT, 'main')
    await t.pending({ filledOn: '2026-12-02', side: 'sell', shares: 1, price: 900_000n })
    const before = structuredClone(t.f.ib.fills)
    const ticks = { '2026-12-02': { delete: [R(extra)] } }
    // It cannot move them, so no rebook-later is asked: a plain refusal on the line.
    expect(day0(await p.press(ticks))).toMatchObject({ status: 'refused', error: 'ib-fill-after-cycle-end', refused: [{ key: R(extra), error: 'ib-fill-after-cycle-end' }] })
    const res = await p.press(ticks, { day: '2026-12-02', rebookLater: true })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'refused', error: 'ib-rebook-ends-next-cycle', refused: [{ key: R(extra), error: 'ib-rebook-ends-next-cycle', endsOn: A_NEXT }] })
    expect(t.f.ib.fills).toEqual(before)
  })
})
