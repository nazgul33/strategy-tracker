import { describe, expect, test } from 'bun:test'
import { confirmCheckedIb } from '../src/domain/ib/confirm-checked'
import { PressAborted } from '../src/domain/pending-press'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'
import { confirmSetup, threeDays, books } from './ib-pending-confirm-fixture'
import { decideReject } from './ib-review-fixture'

const captured = async (t: Awaited<ReturnType<typeof confirmSetup>>) => (await t.f.repos.ibFillRepo.listForRun(t.runId)).filter((f) => f.source === 'capture')
const day0 = <T extends { days: unknown[] }>(r: T) => r.days[0] as { status: string; booked: number; refused: unknown[]; error?: string }

describe('a press day is written whole, in the order of the place the fills are stored with', () => {
  test('two fills of one day that pass only together are both booked: a buy that needs the cash of the day\'s sell', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 300, 330_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 50), order('sell', 'loc', 'quarter', 300_000n, 100)])
    await t.close(A_DAY, 310_000n)
    const buy = await t.pending({ shares: 50, price: 310_000n, orderPrice: 314_000n })
    const sell = await t.pending({ side: 'sell', shares: 100, price: 310_000n, orderPrice: 300_000n }, false)
    const p = pressTools(t)
    expect(day0(await p.pressAll())).toMatchObject({ status: 'done', booked: 2 })
    expect((await captured(t)).map((f) => [f.side, f.orderKind])).toEqual([['buy', 'main'], ['sell', 'quarter']])
    expect([await p.status(buy), await p.status(sell)]).toEqual(['confirmed', 'confirmed'])
  })

  test('a take-profit sell that needs the shares of the day\'s buy is stored before it, and the books are those of the assumption', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 50, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 60), order('sell', 'limit', 'take-profit', 362_000n, 100)])
    await t.close(A_DAY, 310_000n, 365_000n)
    await t.pending({ shares: 60, price: 310_000n, orderPrice: 314_000n })
    await t.pending({ side: 'sell', shares: 100, price: 362_000n, orderPrice: 362_000n }, false)
    const p = pressTools(t)
    expect(day0(await p.pressAll())).toMatchObject({ status: 'done', booked: 2 })
    const stored = await captured(t)
    expect(stored.map((f) => [f.side, f.orderKind, f.dayPart])).toEqual([['sell', 'take-profit', 'before-close'], ['buy', 'main', 'close']])
    expect(stored[0]!.id).toBeLessThan(stored[1]!.id)
    expect(await t.shares()).toBe(10)
  })

  test('within a day: limit-order fills, then buys, then sells, then id', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [
      order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 313_000n, 5), order('sell', 'loc', 'quarter', 300_000n, 25),
      order('sell', 'limit', 'take-profit', 362_000n, 75),
    ])
    await t.close(A_DAY, 310_000n, 365_000n)
    // Ids ascend in this order: the quarter sell, the 12-share buy, the take-profit sell, the 5-share buy.
    await t.pending({ side: 'sell', shares: 25, price: 310_000n, orderPrice: 300_000n })
    await t.pending({ shares: 12, price: 310_000n, orderPrice: 314_000n }, false)
    await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n }, false)
    await t.pending({ shares: 5, price: 309_000n, orderPrice: 313_000n }, false)
    expect(day0(await pressTools(t).pressAll())).toMatchObject({ status: 'done', booked: 4 })
    const stored = await captured(t)
    expect(stored.map((f) => [f.side, f.orderKind])).toEqual([['sell', 'take-profit'], ['buy', 'main'], ['buy', 'average'], ['sell', 'quarter']])
    expect(stored.map((f) => f.id)).toEqual([...stored.map((f) => f.id)].sort((a, b) => a - b))
  })

  test('across days: an earlier day is stored before a later one, whatever the ids and the ranks of their rows', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    await t.sent(A_NEXT, [order('sell', 'limit', 'take-profit', 362_000n, 105)])
    await t.close(A_NEXT, 320_000n, 365_000n)
    // The later day's row has the lower id and the better rank (a limit order), and its sell needs the earlier day's buy.
    await t.pending({ side: 'sell', shares: 105, price: 362_000n, orderPrice: 362_000n, filledOn: A_NEXT })
    await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    const res = await pressTools(t).pressAll()
    expect(res.days.map((d) => [d.day, d.status, d.booked])).toEqual([[A_DAY, 'done', 1], [A_NEXT, 'done', 1]])
    expect((await captured(t)).map((f) => [f.filledOn, f.side])).toEqual([[A_DAY, 'buy'], [A_NEXT, 'sell']])
  })

  test('a take-profit row of a run that turned LOC after the press began is ranked and stored at the close, after the buy', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 366_000n, 12), order('sell', 'loc', 'take-profit', 362_000n, 75)])
    await t.close(A_DAY, 365_000n)
    // The sell has the lower id, and ranks first only when it is taken as a limit order (before the close).
    await t.pending({ side: 'sell', shares: 75, price: 365_000n, orderPrice: 362_000n })
    await t.pending({ shares: 12, price: 365_000n, orderPrice: 366_000n }, false)
    const p = pressTools(t)
    const body = await p.bodyOf(await p.allTicks())
    // The run row the press holds is from before the owner saved the take-profit as LOC; the lock re-reads it.
    t.f.ib.runs.find((r) => r.id === t.runId)!.takeProfitType = 'loc'
    expect(t.run.takeProfitType).toBe('normal')
    expect(day0(await confirmCheckedIb(t.run, body, t.deps))).toMatchObject({ status: 'done', booked: 2 })
    const stored = await captured(t)
    expect(stored.map((f) => [f.orderKind, f.dayPart])).toEqual([['main', 'close'], ['take-profit', 'close']])
    expect(stored[0]!.id).toBeLessThan(stored[1]!.id)
  })

  test('a take-profit that is a limit-on-close order ranks with the sells, after the buys of its day, as the assumption counts it', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'loc', 'take-profit', 290_000n, 75)])
    await t.close(A_DAY, 300_000n)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    const before = await books(t)
    // The sell has the lower id: only its rank puts the buy first.
    await t.pending({ side: 'sell', shares: 75, price: 300_000n, orderPrice: 290_000n })
    await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n }, false)
    expect(day0(await pressTools(t).pressAll())).toMatchObject({ status: 'done', booked: 2 })
    const fills = await captured(t)
    expect(fills.map((f) => [f.side, f.orderKind])).toEqual([['buy', 'main'], ['sell', 'take-profit']])
    expect(fills[0]!.id).toBeLessThan(fills[1]!.id)
    expect(await books(t)).toEqual(before)
  })

  test('two rows for the buys of one day with no order price book as main and average, each order taken once', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 300_000n)
    await t.pending({ shares: 12, price: 299_000n })
    await t.pending({ shares: 12, price: 299_500n }, false)
    expect(day0(await pressTools(t).pressAll())).toMatchObject({ status: 'done', booked: 2 })
    expect((await captured(t)).map((f) => [f.price, f.orderKind])).toEqual([[299_000n, 'main'], [299_500n, 'average']])
  })

  test('a row the owner saved with another kind than its matched order\'s books with the kind the owner saved', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 300_000n)
    const row = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n })
    await t.f.repos.ibPendingRepo.update(t.runId, row, { side: 'buy', shares: 12, price: 300_000n, fee: null, filledOn: A_DAY, orderKind: 'ladder' })
    const p = pressTools(t)
    expect(day0(await p.press({ [A_DAY]: { take: [L(row)] } }))).toMatchObject({ status: 'done', booked: 1 })
    expect((await captured(t)).map((f) => [f.orderKind, f.orderPrice])).toEqual([['ladder', 305_500n]])
  })
})

describe('a set-level refusal is named in the order the fills are stored in', () => {
  test('the shortest refused prefix names its last fill; the fills before it are held by it', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 40, 315_000n, A_START)
    await t.sent(A_DAY, [
      order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'loc', 'quarter', 300_000n, 25), order('sell', 'limit', 'take-profit', 362_000n, 30),
    ])
    await t.close(A_DAY, 310_000n, 365_000n)
    // Stored in the order: the take-profit sell (before the close), the buy, the quarter sell. 40 - 30 + 12 - 25 is below 0 at the third.
    const quarter = await t.pending({ side: 'sell', shares: 25, price: 310_000n, orderPrice: 300_000n })
    const main = await t.pending({ shares: 12, price: 310_000n, orderPrice: 314_000n }, false)
    const sell = await t.pending({ side: 'sell', shares: 30, price: 362_000n, orderPrice: 362_000n }, false)
    const p = pressTools(t)
    const before = await t.snapshot()
    expect(day0(await p.pressAll())).toMatchObject({
      status: 'refused', error: 'ib-negative-shares',
      refused: [{ key: L(sell), error: 'pending-day-held', by: L(quarter) }, { key: L(main), error: 'pending-day-held', by: L(quarter) }, { key: L(quarter), error: 'ib-negative-shares' }],
    })
    expect(await t.snapshot()).toEqual(before)
  })
})

describe('a refusal inside a day leaves the day as it was', () => {
  /**
   * 50 shares booked. 12-04 is assumed: its close fills a main buy of 60. 12-07 is assumed: a main buy of 12 and a take-profit sell of 100 both fill.
   * The shown shares are 50 + 60 + 12 - 100 = 22. The rows of 12-07 are the buy (the lower id) and the sell, both as expected.
   */
  test('the sell is refused ib-settle-first and the buy is held by it: nothing of the day is booked', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 50, 315_000n, A_START)
    await t.sent('2026-12-04', [order('buy', 'loc', 'main', 320_000n, 60)])
    await t.close('2026-12-04', 310_000n)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', 362_000n, 100)])
    await t.close(A_DAY, 310_200n, 365_000n)
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const sell = await t.pending({ side: 'sell', shares: 100, price: 362_000n, orderPrice: 362_000n }, false)
    expect(await t.shares()).toBe(22)
    const before = await t.snapshot()
    const p = pressTools(t)
    const res = await p.pressAll()
    expect(res.days.find((d) => d.day === A_DAY)).toMatchObject({
      status: 'refused', error: 'ib-settle-first', refused: [{ key: L(sell), error: 'ib-settle-first' }, { key: L(buy), error: 'pending-day-held', by: L(sell) }],
    })
    expect(await t.snapshot()).toEqual(before)
    expect(await t.shares()).toBe(22)
    expect(await t.days()).toEqual([['2026-12-04', null], [A_DAY, null]])
    expect([await p.status(buy), await p.status(sell)]).toEqual(['pending', 'pending'])
  })
})

describe('a day decided or failing meanwhile', () => {
  test('a row rejected after the day was read makes the day stale: nothing of it is booked', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 365_000n)
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    const p = pressTools(t)
    const writeDay = t.f.repos.ibPendingRepo.writeDay
    t.f.repos.ibPendingRepo.writeDay = async (runId, w, closing) => {
      await t.f.repos.ibPendingRepo.reject(t.runId, buy, decideReject(t.runId, buy))
      return writeDay(runId, w, closing)
    }
    const res = await p.pressAll()
    expect(day0(res)).toMatchObject({ status: 'stale' })
    expect([await p.status(tp), await p.status(buy)]).toEqual(['pending', 'rejected'])
    expect((await captured(t))).toEqual([])
  })

  test('an error that is not a refusal stops the press: the days written before it stay, the screenshot stays while a row of it waits', async () => {
    const t = await threeDays()
    await t.close(A_NEXT, 300_000n)
    const first = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const second = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    await t.pending({ shares: 1, price: 100_000n, filledOn: A_NEXT, side: 'sell' }, false)
    const p = pressTools(t)
    const body = await p.bodyOf({ [A_DAY]: { take: [L(first)] }, [A_NEXT]: { take: [L(second)] } })
    const writeDay = t.f.repos.ibPendingRepo.writeDay
    let calls = 0
    t.f.repos.ibPendingRepo.writeDay = async (...a) => {
      if (++calls === 2) throw new Error('db down')
      return writeDay(...a)
    }
    const error = await p.pressBody(body).then(() => null, (e: unknown) => e)
    expect(error).toBeInstanceOf(PressAborted)
    expect((error as PressAborted).result.days.map((d) => [d.day, d.status, d.booked])).toEqual([[A_DAY, 'done', 1]])
    expect(await p.status(first)).toBe('confirmed')
    expect(await p.status(second)).toBe('pending')
    expect(t.f.captureImages).toHaveLength(1)
  })
})
