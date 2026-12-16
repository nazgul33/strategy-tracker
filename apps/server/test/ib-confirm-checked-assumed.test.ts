import { describe, expect, test } from 'bun:test'
import { IbDayChangedError } from '../src/domain/ib/repo-types'
import { assumedSettleFills } from '../src/domain/ib/confirm-checked-assumed'
import { undoIbSettle } from '../src/domain/ib/settle-undo'
import type { PressResult } from '../src/domain/pending-press'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedOf, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { L, pressTools, R } from './ib-confirm-checked-fixture'
import { confirmSetup, threeDays, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const day0 = (r: PressResult, n = 0) => r.days[n]!
const TOKEN = /^[0-9a-f]{12}$/

/** 100 shares booked; 12-07 sells 25 at the close (MOC) and buys 12 at its limit (LOC, filled at the close of $31.02), with a take-profit limit left unfilled. */
async function mocDay(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, [
    order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'moc', 'quarter', null, 25), order('sell', 'limit', 'take-profit', 362_000n, 75),
  ])
  await t.close(A_DAY, 310_200n)
  return t
}

describe('an assumed day settles by the press', () => {
  test('the ticked orders book at their assumed fill; the unticked limit counts as not filled; the day is manual with a settle record and Undo works', async () => {
    const t = await mocDay()
    const p = pressTools(t)
    const before = structuredClone(t.f.ib.fills)
    const res = await p.press({ [A_DAY]: { settle: [0, 1] } })
    expect(res.ask).toBeNull()
    expect(res.days).toEqual([{ day: A_DAY, groups: [A_DAY], status: 'done', booked: 2, deleted: 0, cleared: 0, applied: 0, settled: 1, refused: [] }])
    const added = t.f.ib.fills.filter((f) => !before.some((b) => b.id === f.id))
    expect(added.map((f) => [f.side, f.shares, f.price, f.orderKind, f.source])).toEqual([
      ['buy', 12, 310_200n, 'main', 'manual'], ['sell', 25, 310_200n, 'quarter', 'manual'],
    ])
    expect(added.every((f) => f.fee > 0)).toBe(true)
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[A_DAY, 'manual']])
    expect(t.f.ib.settles).toMatchObject([{ how: 'manual', endedCycle: false }])
    expect(assumedOf(await t.partsAt(WED)).days).toEqual([])

    const undone = await undoIbSettle(t.run, t.f.ib.settles[0]!.id, t.deps)
    expect(undone).toEqual({ days: [A_DAY], fills: 2 })
    expect(t.f.ib.fills).toEqual(before)
    expect(assumedOf(await t.partsAt(WED)).days.map((d) => d.date)).toEqual([A_DAY])
  })

  test('a limit order ticked as filled books at its own price', async () => {
    const t = await mocDay()
    const p = pressTools(t)
    const res = await p.press({ [A_DAY]: { settle: [2] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1, settled: 1 })
    const fill = t.f.ib.fills.find((f) => f.orderKind === 'take-profit')!
    expect([fill.side, fill.shares, fill.price, fill.dayPart]).toEqual(['sell', 75, 362_000n, 'before-close'])
  })

  test('Nothing filled settles the day with no fills', async () => {
    const t = await mocDay()
    const p = pressTools(t)
    const before = structuredClone(t.f.ib.fills)
    const res = await p.press({ [A_DAY]: { settle: [] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 0, deleted: 0, settled: 1, refused: [] })
    expect(t.f.ib.fills).toEqual(before)
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[A_DAY, 'manual']])
    expect(t.f.ib.settles).toMatchObject([{ how: 'manual', fillIds: [] }])
  })

  test('assumedSettleFills refuses a ticked order with no fill price ib-no-fill-price', async () => {
    const t = await mocDay()
    const day = assumedOf(await t.partsAt(WED)).days[0]!
    const noPrice = { ...day, book: day.book.map((r, i) => (i === 1 ? { ...r, outcome: 'not-filled' as const, fillPrice: null } : r)) }
    expect(() => assumedSettleFills(t.run, noPrice, [0, 1])).toThrowError(expect.objectContaining({ refused: [{ key: 'A1', error: 'ib-no-fill-price' }], error: 'ib-no-fill-price' }))
    expect(assumedSettleFills(t.run, noPrice, [0]).map((f) => [f.side, f.shares, f.price, f.orderKind, f.filledOn, f.fee])).toEqual([['buy', 12, 310_200n, 'main', A_DAY, null]])
  })

  test('a take-profit of a normal run assumed after the close carries afterClose', async () => {
    const t = await mocDay()
    const day = assumedOf(await t.partsAt(WED)).days[0]!
    const late = { ...day, book: day.book.map((r, i) => (i === 2 ? { ...r, outcome: 'filled' as const, fillPrice: 362_000n, place: 'after-close' as const } : r)) }
    expect(assumedSettleFills(t.run, late, [2, 0]).map((f) => [f.orderKind, f.afterClose])).toEqual([['main', false], ['take-profit', true]])
  })
})

describe('oldest first', () => {
  test('a later day is refused with on = the earlier day, its first ticked key named and the others held; settling the earlier day first in the same press lets it through', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const before = await t.snapshot()
    const refused = await p.press({ [A_NEXT]: { settle: [0, 1] } })
    expect(day0(refused)).toMatchObject({
      day: A_NEXT, status: 'refused', error: 'ib-settle-oldest-first',
      refused: [{ key: 'A0', error: 'ib-settle-oldest-first', on: A_DAY }, { key: 'A1', error: 'pending-day-held', by: 'A0' }],
    })
    const nothing = await p.press({ [A_NEXT]: { settle: [] } })
    expect(day0(nothing).refused).toEqual([{ key: 'N', error: 'ib-settle-oldest-first', on: A_DAY }])
    expect(await t.snapshot()).toEqual(before)

    const both = await p.press({ [A_DAY]: { settle: [0] }, [A_NEXT]: { settle: [] } })
    expect(both.days.map((d) => [d.day, d.status, d.settled])).toEqual([[A_DAY, 'done', 1], [A_NEXT, 'done', 1]])
    expect(t.f.ib.settled.map((d) => d.tradeDate)).toEqual([A_DAY, A_NEXT])
  })

  test('an earlier day that is not ticked holds the later one, and an earlier day settled before the press does not', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    expect(day0(await p.press({ [A_NEXT]: { settle: [] } })).status).toBe('refused')
    await p.press({ [A_DAY]: { settle: [] } })
    expect(day0(await p.press({ [A_NEXT]: { settle: [] } }))).toMatchObject({ status: 'done', settled: 1 })
  })

  test('a flagged earlier day also holds a later day', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    expect(await t.days()).toEqual([[A_DAY, 'no-close'], [A_NEXT, null]])
    const p = pressTools(t)
    const res = await p.press({ [A_NEXT]: { settle: [] } })
    expect(day0(res)).toMatchObject({ status: 'refused', refused: [{ key: 'N', error: 'ib-settle-oldest-first', on: A_DAY }] })
    expect(t.f.ib.settled).toEqual([])
  })

  test('days with screenshot rows are not held to it', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n, orderPrice: null })
    const res = await p.press({ [A_NEXT]: { take: [L(row)] } })
    expect(day0(res)).toMatchObject({ day: A_NEXT, status: 'done', booked: 1, settled: 0 })
    expect(await p.status(row)).toBe('confirmed')
  })

  test('an earlier day\'s write that changes a later assumed day\'s judgement makes it stale', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 112)])
    await t.close(A_NEXT, 320_000n)
    const p = pressTools(t)
    const body = await p.bodyOf({ [A_DAY]: { settle: [] }, [A_NEXT]: { settle: [0] } })
    const res = await p.pressBody(body)
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[A_DAY, 'done'], [A_NEXT, 'stale']])
    expect(day0(res, 1).refused).toEqual([{ key: 'A0', error: 'pending-view-changed' }])
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_NEXT)).toEqual([])
    expect(t.f.ib.settled.map((d) => d.tradeDate)).toEqual([A_DAY])
  })
})

describe('the day\'s checks', () => {
  /** 10 shares at $31.50; the order day's sell of all 10 at the close ($34.00) sells the cycle out. */
  async function sellOut(): Promise<ConfirmSetup> {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 10)])
    await t.close(A_NEXT, 340_000n)
    return t
  }

  test('the cycle-end prompt on an assumed day\'s settle asks cycle-end, and the repeat with its token writes the settle with the closing', async () => {
    const t = await sellOut()
    const p = pressTools(t)
    const before = await t.snapshot()
    const asked = await p.press({ [A_NEXT]: { settle: [0] } })
    expect(asked.ask).toEqual({ day: A_NEXT, kind: 'cycle-end', endsOn: WED, seq: 1, token: expect.stringMatching(TOKEN), leaves: [], later: [], book: [] })
    expect(day0(asked).status).toBe('not-run')
    expect(await t.snapshot()).toEqual(before)
    const res = await p.press({ [A_NEXT]: { settle: [0] } }, { day: A_NEXT, acceptCycleEnd: (asked.ask as { token: string }).token })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1, settled: 1 })
    expect(t.f.ib.settles).toMatchObject([{ how: 'manual', endedCycle: true }])
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('a token accepted for another day does not count', async () => {
    const t = await sellOut()
    const p = pressTools(t)
    const asked = (await p.press({ [A_NEXT]: { settle: [0] } })).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const res = await p.press({ [A_NEXT]: { settle: [0] } }, { day: A_DAY, acceptCycleEnd: asked.token })
    expect(res.ask).toMatchObject({ day: A_NEXT, kind: 'cycle-end' })
    expect(t.f.ib.settles).toEqual([])
  })

  test('the early-loss prompt: Nothing filled on a day that an early take-profit rests on asks early-loss; acceptEarlyLoss on that day writes it', async () => {
    const t = await confirmSetup(A_TICKER, nyNow(WED, '10:35'))
    const k = candlesKit(t.f, t.runId, A_TICKER)
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    await t.close('2026-12-08', 310_000n, 318_000n)
    await k.sentAt(WED, '04:30', [order('sell', 'limit', 'take-profit', 362_000n, 112)])
    k.candle(WED, '10:00', 'regular', 363_000n)
    const p = pressTools(t)
    const before = structuredClone(t.f.ib.fills)
    const asked = await p.press({ [A_DAY]: { settle: [] } })
    expect(asked.ask).toEqual({ day: A_DAY, kind: 'early-loss', dates: [WED] })
    expect(t.f.ib.fills).toEqual(before)
    const wrong = await p.press({ [A_DAY]: { settle: [] } }, { day: A_NEXT, acceptEarlyLoss: true })
    expect(wrong.ask).toMatchObject({ kind: 'early-loss' })
    const res = await p.press({ [A_DAY]: { settle: [] } }, { day: A_DAY, acceptEarlyLoss: true })
    expect(res.ask).toBeNull()
    expect(day0(res)).toMatchObject({ status: 'done', settled: 1 })
  })

  test('a refusal of the settle names the first ticked key with the code and holds the others', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 25), order('sell', 'moc', 'average', null, 5)])
    await t.close(A_DAY, 310_000n)
    const p = pressTools(t)
    const before = await t.snapshot()
    const res = await p.press({ [A_DAY]: { settle: [0, 1] } })
    expect(day0(res)).toMatchObject({
      status: 'refused', error: 'ib-negative-shares', refused: [{ key: 'A0', error: 'ib-negative-shares' }, { key: 'A1', error: 'pending-day-held', by: 'A0' }],
    })
    expect(await t.snapshot()).toEqual(before)
  })

  test('IbDayChangedError from the store is a stale day, not a failure of the press', async () => {
    const t = await mocDay()
    const p = pressTools(t)
    const body = await p.bodyOf({ [A_DAY]: { settle: [0] } })
    t.f.repos.ibSettledDayRepo.settle = async () => { throw new IbDayChangedError() }
    const res = await p.pressBody(body)
    expect(day0(res)).toMatchObject({ status: 'stale', refused: [{ key: 'A0', error: 'pending-view-changed' }] })
    expect(t.f.ib.settled).toEqual([])
  })
})

describe('deletes on an assumed day', () => {
  /** 100 shares, the 75-share take-profit of 12-08 booked, and the rest of that day's orders assumed. */
  async function withTakeProfit() {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    const tp = await t.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
    return { t, tp }
  }

  test('ticked right fills of an assumed day are deleted in the settle\'s transaction', async () => {
    const { t, tp } = await withTakeProfit()
    const p = pressTools(t)
    const res = await p.press({ [A_NEXT]: { settle: [0], delete: [R(tp)] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1, deleted: 1, settled: 1 })
    expect(t.f.ib.fills.some((f) => f.id === tp)).toBe(false)
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_NEXT).map((f) => [f.side, f.shares, f.orderKind])).toEqual([['buy', 12, 'main']])
    expect(t.f.ib.settles).toMatchObject([{ how: 'manual' }])
    expect(t.f.ib.settled.map((d) => d.tradeDate)).toEqual([A_NEXT])
  })

  test('a delete-only assumed group is a plain delete: the day stays assumed with no settle record', async () => {
    const { t, tp } = await withTakeProfit()
    const p = pressTools(t)
    const res = await p.press({ [A_NEXT]: { delete: [R(tp)] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 0, deleted: 1, settled: 0, refused: [] })
    expect(t.f.ib.fills.some((f) => f.id === tp)).toBe(false)
    expect(t.f.ib.settles).toEqual([])
    expect(t.f.ib.settled).toEqual([])
    expect(assumedOf(await t.partsAt(WED)).days.map((d) => d.date)).toEqual([A_NEXT])
  })

  test('a delete-only assumed group gets the checks of a hand delete: an early sale that stops counting asks', async () => {
    const t = await confirmSetup(A_TICKER, nyNow(WED, '10:35'))
    const k = candlesKit(t.f, t.runId, A_TICKER)
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_NEXT, [order('buy', 'loc', 'main', 300_000n, 1)])
    await t.close(A_NEXT, 320_000n)
    const extra = await t.fill('buy', 12, 310_000n, A_NEXT, 'take-profit')
    await t.close('2026-12-08', 320_000n, 318_000n)
    await k.sentAt(WED, '04:30', [order('sell', 'limit', 'take-profit', 362_000n, 112)])
    k.candle(WED, '10:00', 'regular', 363_000n)
    const p = pressTools(t)
    const before = structuredClone(t.f.ib.fills)
    const asked = await p.press({ [A_NEXT]: { delete: [R(extra)] } })
    expect(asked.ask).toEqual({ day: A_NEXT, kind: 'early-loss', dates: [WED] })
    expect(t.f.ib.fills).toEqual(before)
  })

  test('a group of an assumed day with no tick writes nothing and counts done with zeros', async () => {
    const t = await mocDay()
    const p = pressTools(t)
    const before = await t.snapshot()
    const res = await p.press({ [A_DAY]: {} })
    expect(res.days).toEqual([{ day: A_DAY, groups: [A_DAY], status: 'done', booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [] }])
    expect(await t.snapshot()).toEqual(before)
  })
})
