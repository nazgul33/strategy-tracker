import { describe, test, expect } from 'bun:test'
import { IbNameTakenError, type NewIbCycle, type NewIbRun } from '../src/domain/ib/repo-types'
import type { SharedRunRow } from '../src/domain/vr/repo-types'
import { IB_FAKE_RUN_ID_BASE, makeIbFakes } from './ib-fakes'

const newRun = (over: Partial<NewIbRun> = {}): NewIbRun => ({
  ticker: 'TQQQ', name: 'ib', costPpm: 25, startDate: '2026-11-02',
  splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
  acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, ...over,
})
const newCycle = (runId: number, seq: number, over: Partial<NewIbCycle> = {}): NewIbCycle =>
  ({ runId, seq, startDate: '2026-12-01', poolCents: 1_500_000, surplusCents: 4_000, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0, ...over })
const other = (id: number, name: string): SharedRunRow =>
  ({ id, strategyKey: 'mean-reversion', ticker: 'NVDA', name, costPpm: 0, status: 'active', createdAt: '' })

describe('fake ibRunRepo', () => {
  test('create hands out ids above the base, writes cycle 1 and starts active without a hold', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibRunRepo.create(newRun())
    expect(id).toBeGreaterThan(IB_FAKE_RUN_ID_BASE)
    expect(await f.repos.ibRunRepo.get(id)).toMatchObject({ id, strategyKey: 'infinite-buying', status: 'active', holdReason: null, costPpm: 25, splits: 40 })
    expect(f.cycles).toHaveLength(1)
    expect(await f.repos.ibCycleRepo.latest(id)).toMatchObject({ runId: id, seq: 1, startDate: '2026-11-02', poolCents: 2_000_000, surplusCents: 0, splits: 40, volatilityPpm: 150_000, costPpm: 25, openFillId: 0 })
    expect(await f.repos.ibRunRepo.get(id + 1)).toBeNull()
  })

  test('a created run assumes from its start date', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibRunRepo.create(newRun({ startDate: '2026-11-05' }))
    expect((await f.repos.ibRunRepo.get(id))!.assumeFrom).toBe('2026-11-05')
    expect((await f.repos.ibRunRepo.list()).map((r) => r.assumeFrom)).toEqual(['2026-11-05'])
  })

  test('a name held by another run or an IB run is refused and nothing is added', async () => {
    const store = [other(5, 'taken')]
    const f = makeIbFakes({ otherRuns: () => store })
    await expect(f.repos.ibRunRepo.create(newRun({ name: 'taken' }))).rejects.toBeInstanceOf(IbNameTakenError)
    expect(f.runs).toHaveLength(0)
    expect(f.cycles).toHaveLength(0)
    await f.repos.ibRunRepo.create(newRun({ name: 'mine' }))
    await expect(f.repos.ibRunRepo.create(newRun({ name: 'mine' }))).rejects.toBeInstanceOf(IbNameTakenError)
    store.push(other(6, 'later'))
    await expect(f.repos.ibRunRepo.create(newRun({ name: 'later' }))).rejects.toBeInstanceOf(IbNameTakenError)
  })

  test('ids stay above every other run id', async () => {
    const f = makeIbFakes({ otherRuns: () => [other(300_000, 'big')] })
    expect(await f.repos.ibRunRepo.create(newRun())).toBeGreaterThan(300_000)
  })

  test('list is ascending by id and get hands out copies', async () => {
    const f = makeIbFakes()
    const a = await f.repos.ibRunRepo.create(newRun({ name: 'a' }))
    const b = await f.repos.ibRunRepo.create(newRun({ name: 'b' }))
    expect((await f.repos.ibRunRepo.list()).map((r) => r.id)).toEqual([a, b])
    const row = (await f.repos.ibRunRepo.get(a))!
    row.status = 'closed'
    expect((await f.repos.ibRunRepo.get(a))!.status).toBe('active')
  })

  test('updateStatus writes the status with the hold reason, and skips a run that is not an IB run', async () => {
    const store = [other(5, 'mr')]
    const f = makeIbFakes({ otherRuns: () => store })
    const id = await f.repos.ibRunRepo.create(newRun())
    await f.repos.ibRunRepo.updateStatus(5, 'paused', 'split-suspected')
    expect(store[0]!.status).toBe('active')
    await f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    expect(await f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    await f.repos.ibRunRepo.updateStatus(id, 'active', null)
    expect(await f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'active', holdReason: null })
  })

  test('updateSettings changes the run and its latest cycle cost, never an earlier cycle', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibRunRepo.create(newRun())
    await f.repos.ibCycleRepo.open(newCycle(id, 2, { costPpm: 25 }))
    await f.repos.ibRunRepo.updateSettings(id, {
      splits: 20, poolCents: 3_000_000, volatilityPpm: 90_000, compounding: true, takeProfitPpm: 200_000, takeProfitType: 'loc',
      acceptancePpm: 310_000, firstBigPpm: 110_000, midBigPpm: 160_000, ladderCoverPpm: 320_000, ladderMaxRows: 12,
    }, 40)
    expect(await f.repos.ibRunRepo.get(id)).toMatchObject({
      costPpm: 40, splits: 20, poolCents: 3_000_000, volatilityPpm: 90_000, compounding: true, takeProfitPpm: 200_000, takeProfitType: 'loc',
      acceptancePpm: 310_000, firstBigPpm: 110_000, midBigPpm: 160_000, ladderCoverPpm: 320_000, ladderMaxRows: 12,
    })
    expect((await f.repos.ibCycleRepo.listForRun(id)).map((c) => [c.seq, c.costPpm])).toEqual([[1, 25], [2, 40]])
  })
})

describe('fake ibCycleRepo', () => {
  test('open rejects a duplicate (runId, seq); reads order by seq; deleteById is run-scoped', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibRunRepo.create(newRun())
    const third = await f.repos.ibCycleRepo.open(newCycle(id, 3, { openFillId: 9 }))
    await f.repos.ibCycleRepo.open(newCycle(id, 2))
    await expect(f.repos.ibCycleRepo.open(newCycle(id, 2))).rejects.toThrow()
    expect((await f.repos.ibCycleRepo.listForRun(id)).map((c) => c.seq)).toEqual([1, 2, 3])
    expect(await f.repos.ibCycleRepo.latest(id)).toMatchObject({ id: third, seq: 3, openFillId: 9 })
    await f.repos.ibCycleRepo.deleteById(id + 1, third)
    expect(f.cycles).toHaveLength(3)
    await f.repos.ibCycleRepo.deleteById(id, third)
    expect((await f.repos.ibCycleRepo.latest(id))!.seq).toBe(2)
  })
})

describe('fake fills, corrections and holds', () => {
  const fill = (runId: number, filledOn: string, shares: number) =>
    ({ runId, side: 'buy' as const, shares, price: 500_000n, fee: 3, filledOn, source: 'manual' as const, orderKind: null, orderPrice: null })

  test('fills are run-scoped and listed by date, then id', async () => {
    const f = makeIbFakes()
    const late = await f.repos.ibFillRepo.insert(fill(1, '2026-11-09', 1))
    const e1 = await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 2))
    const e2 = await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 3))
    expect((await f.repos.ibFillRepo.listForRun(1)).map((x) => x.id)).toEqual([e1, e2, late])
    expect(await f.repos.ibFillRepo.get(2, late)).toBeNull()
    const before = await f.repos.ibFillRepo.listForRun(1)
    await f.repos.ibFillRepo.update(2, e1, { side: 'sell', shares: 9, price: 1n, fee: 1, filledOn: '2026-12-01', orderKind: 'loc' })
    await f.repos.ibFillRepo.deleteById(2, e1)
    expect(await f.repos.ibFillRepo.listForRun(1)).toEqual(before)
    await f.repos.ibFillRepo.update(1, e1, { side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', orderKind: 'loc' })
    expect(await f.repos.ibFillRepo.get(1, e1)).toMatchObject({ side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', source: 'manual', orderKind: 'loc' })
    await f.repos.ibFillRepo.deleteById(1, e2)
    expect((await f.repos.ibFillRepo.listForRun(1)).map((x) => x.id)).toEqual([late, e1])
  })

  test('a fill keeps its source and order price, and an edit changes the source of an assumed fill to manual and the order price never', async () => {
    const f = makeIbFakes()
    const assumed = await f.repos.ibFillRepo.insert({ ...fill(1, '2026-11-03', 2), source: 'assumed', orderKind: 'loc', orderPrice: 512_300n })
    const typed = await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 3))
    expect(await f.repos.ibFillRepo.get(1, assumed)).toMatchObject({ source: 'assumed', orderKind: 'loc', orderPrice: 512_300n })
    expect(await f.repos.ibFillRepo.get(1, typed)).toMatchObject({ source: 'manual', orderPrice: null })
    await f.repos.ibFillRepo.update(1, assumed, { side: 'sell', shares: 4, price: 600_000n, fee: 5, filledOn: '2026-11-10', orderKind: 'limit' })
    expect(await f.repos.ibFillRepo.get(1, assumed)).toMatchObject({ side: 'sell', shares: 4, price: 600_000n, source: 'manual', orderKind: 'limit', orderPrice: 512_300n })
    expect((await f.repos.ibFillRepo.listForRun(1)).map((x) => [x.id, x.source, x.orderPrice])).toEqual([[typed, 'manual', null], [assumed, 'manual', 512_300n]])
  })

  test('corrections are listed by effective date, then id', async () => {
    const f = makeIbFakes()
    const base = { runId: 1, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null }
    const late = await f.repos.ibCorrectionRepo.insert({ ...base, kind: 'cash', effectiveOn: '2026-11-20', amountCents: 5 })
    const e1 = await f.repos.ibCorrectionRepo.insert({ ...base, kind: 'split', effectiveOn: '2026-11-05', ratioNum: 2, ratioDen: 1 })
    const e2 = await f.repos.ibCorrectionRepo.insert({ ...base, kind: 'none', effectiveOn: '2026-11-05' })
    const foreign = await f.repos.ibCorrectionRepo.insert({ ...base, runId: 2, kind: 'none', effectiveOn: '2026-11-01' })
    expect((await f.repos.ibCorrectionRepo.listForRun(1)).map((c) => c.id)).toEqual([e1, e2, late])
    await f.repos.ibCorrectionRepo.deleteById(2, e1)
    await f.repos.ibCorrectionRepo.deleteById(1, foreign)
    expect((await f.repos.ibCorrectionRepo.listForRun(1)).map((c) => c.id)).toEqual([e1, e2, late])
    await f.repos.ibCorrectionRepo.deleteById(1, e1)
    expect((await f.repos.ibCorrectionRepo.listForRun(1)).map((c) => c.id)).toEqual([e2, late])
    expect((await f.repos.ibCorrectionRepo.listForRun(2)).map((c) => c.id)).toEqual([foreign])
  })

  test('holds: closeOpen closes only open rows of the run and counts them', async () => {
    const f = makeIbFakes()
    const closed = await f.repos.ibHoldRepo.insert({ runId: 1, fromDate: '2026-11-02', toDate: '2026-11-04', reason: 'owner' })
    const late = await f.repos.ibHoldRepo.insert({ runId: 1, fromDate: '2026-11-20', toDate: null, reason: 'split-suspected' })
    const early = await f.repos.ibHoldRepo.insert({ runId: 1, fromDate: '2026-11-10', toDate: null, reason: 'no-data' })
    await f.repos.ibHoldRepo.insert({ runId: 2, fromDate: '2026-11-10', toDate: null, reason: 'owner' })
    expect((await f.repos.ibHoldRepo.listForRun(1)).map((h) => h.id)).toEqual([closed, early, late])
    expect(await f.repos.ibHoldRepo.closeOpen(1, '2026-11-25')).toBe(2)
    expect(await f.repos.ibHoldRepo.closeOpen(1, '2026-11-26')).toBe(0)
    expect((await f.repos.ibHoldRepo.listForRun(1)).map((h) => h.toDate)).toEqual(['2026-11-04', '2026-11-25', '2026-11-25'])
    expect((await f.repos.ibHoldRepo.listForRun(2))[0]!.toDate).toBeNull()
  })
})

describe('fake ibRefPriceRepo', () => {
  test('insertIfAbsent keeps the first row, returns it both times and upper-cases the ticker', async () => {
    const f = makeIbFakes()
    const first = await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'tqqq', tradeDate: '2026-11-10', price: 451_500n, source: 'premarket' })
    const second = await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-11-10', price: 1n, source: 'last-close' })
    const want = { ticker: 'TQQQ', tradeDate: '2026-11-10', price: 451_500n, source: 'premarket' as const }
    expect(first).toEqual(want)
    expect(second).toEqual(want)
    expect(f.refs).toHaveLength(1)
    expect(await f.repos.ibRefPriceRepo.get(' tqqq ', '2026-11-10')).toEqual(want)
    expect(await f.repos.ibRefPriceRepo.get('TQQQ', '2026-11-11')).toBeNull()
  })

  test('two inserts started together keep one row', async () => {
    const f = makeIbFakes()
    const [a, b] = await Promise.all([
      f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-11-10', price: 1n, source: 'premarket' }),
      f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-11-10', price: 2n, source: 'last-close' }),
    ])
    expect(a).toEqual(b)
    expect(f.refs).toHaveLength(1)
  })
})

describe('fake ibDayLogRepo', () => {
  const log = (f: ReturnType<typeof makeIbFakes>, runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused') =>
    f.repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })

  test('pages newest first, honours kinds and is run-scoped', async () => {
    const f = makeIbFakes()
    const l1 = await log(f, 1, '2026-11-02', 'morning')
    const l2 = await log(f, 1, '2026-11-03', 'provisional')
    const l3 = await log(f, 1, '2026-11-03', 'morning')
    const l4 = await log(f, 1, '2026-11-03', 'resend')
    const l5 = await log(f, 1, '2026-11-04', 'skipped')
    const foreign = await log(f, 2, '2026-11-03', 'morning')
    const page1 = await f.repos.ibDayLogRepo.listBefore(1, null, 2)
    expect(page1.map((r) => r.id)).toEqual([l5, l4])
    const page2 = await f.repos.ibDayLogRepo.listBefore(1, page1[1]!.id, 2)
    expect(page2.map((r) => r.id)).toEqual([l3, l2])
    expect((await f.repos.ibDayLogRepo.listBefore(1, page2[1]!.id, 2)).map((r) => r.id)).toEqual([l1])
    expect((await f.repos.ibDayLogRepo.latestForDate(1, '2026-11-03', ['morning', 'resend']))!.id).toBe(l4)
    expect((await f.repos.ibDayLogRepo.latestForDate(1, '2026-11-03', ['morning']))!.id).toBe(l3)
    expect(await f.repos.ibDayLogRepo.latestForDate(1, '2026-11-03', ['paused'])).toBeNull()
    expect(await f.repos.ibDayLogRepo.latestForDate(1, '2026-11-03', [])).toBeNull()
    expect((await f.repos.ibDayLogRepo.get(1, l3))!.id).toBe(l3)
    expect(await f.repos.ibDayLogRepo.get(1, foreign)).toBeNull()
  })

  test('listSent answers morning and resend rows from the day on, oldest first, and no provisional, skipped or paused row', async () => {
    const f = makeIbFakes()
    await log(f, 1, '2026-11-02', 'morning')
    const m3 = await log(f, 1, '2026-11-03', 'morning')
    await log(f, 1, '2026-11-04', 'provisional')
    const m5 = await log(f, 1, '2026-11-05', 'morning')
    await log(f, 1, '2026-11-06', 'skipped')
    await log(f, 1, '2026-11-09', 'paused')
    const r3 = await log(f, 1, '2026-11-03', 'resend')
    await log(f, 2, '2026-11-03', 'morning')
    const rows = await f.repos.ibDayLogRepo.listSent(1, '2026-11-03')
    expect(rows.map((r) => [r.id, r.tradeDate])).toEqual([[m3, '2026-11-03'], [m5, '2026-11-05'], [r3, '2026-11-03']])
    expect(await f.repos.ibDayLogRepo.listSent(1, '2026-11-06')).toEqual([])
  })

  test('a sent row\'s moment is its createdAt as epoch seconds, and a createdAt of another form throws instead of reading as NaN', async () => {
    const f = makeIbFakes()
    const id = await log(f, 1, '2026-11-03', 'morning')
    f.logs.find((r) => r.id === id)!.createdAt = '2026-11-03 14:30:15'
    expect((await f.repos.ibDayLogRepo.sentForDates(1, ['2026-11-03']))[0]!.sentAt).toBe(Date.UTC(2026, 10, 3, 14, 30, 15) / 1000)
    for (const bad of ['2026-11-03T14:30:15Z', '2026-11-03', 'now', '']) {
      f.logs.find((r) => r.id === id)!.createdAt = bad
      await expect(f.repos.ibDayLogRepo.sentForDates(1, ['2026-11-03'])).rejects.toThrow(`createdAt '${bad}'`)
      await expect(f.repos.ibDayLogRepo.listSent(1, '2026-11-03')).rejects.toThrow('is not')
    }
  })

  test('ordersForDates answers the orders of the row latestForDate gives, ascending by day, and nothing for a day with no row of the kinds', async () => {
    const f = makeIbFakes()
    const put = (runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped', ordersJson: string) =>
      f.repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{}', ordersJson, explainJson: '[]', engineVersion: 1 })
    await put(1, '2026-11-03', 'morning', '["morning 03"]')
    await put(1, '2026-11-03', 'resend', '["resend 03"]')
    await put(1, '2026-11-04', 'provisional', '["provisional 04"]')
    await put(1, '2026-11-05', 'morning', '["morning 05"]')
    await put(1, '2026-11-05', 'skipped', '["skipped 05"]')
    await put(2, '2026-11-09', 'morning', '["other 09"]')
    const days = ['2026-11-09', '2026-11-05', '2026-11-04', '2026-11-03', '2026-11-06']
    const kinds = ['morning', 'resend'] as const
    const rows = await f.repos.ibDayLogRepo.ordersForDates(1, days, kinds)
    expect(rows).toEqual([{ tradeDate: '2026-11-03', ordersJson: '["resend 03"]' }, { tradeDate: '2026-11-05', ordersJson: '["morning 05"]' }])
    for (const d of days) expect(rows.find((r) => r.tradeDate === d)?.ordersJson ?? null).toBe((await f.repos.ibDayLogRepo.latestForDate(1, d, kinds))?.ordersJson ?? null)
    expect(await f.repos.ibDayLogRepo.ordersForDates(1, days, ['provisional'])).toEqual([{ tradeDate: '2026-11-04', ordersJson: '["provisional 04"]' }])
    expect(await f.repos.ibDayLogRepo.ordersForDates(1, [], ['morning'])).toEqual([])
    expect(await f.repos.ibDayLogRepo.ordersForDates(1, days, [])).toEqual([])
  })
})

describe('fake ids are never reused after a delete', () => {
  test('a fill inserted after the newest one was deleted gets a higher id', async () => {
    const f = makeIbFakes()
    const fill = { runId: 1, side: 'buy' as const, shares: 1, price: 500_000n, fee: 0, filledOn: '2026-11-03', source: 'manual' as const, orderKind: null, orderPrice: null }
    await f.repos.ibFillRepo.insert(fill)
    const newest = await f.repos.ibFillRepo.insert(fill)
    await f.repos.ibFillRepo.deleteById(1, newest)
    expect(await f.repos.ibFillRepo.insert(fill)).toBeGreaterThan(newest)
  })

  test('a cycle opened after the newest one was removed gets a higher id', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibRunRepo.create(newRun())
    const second = await f.repos.ibCycleRepo.open(newCycle(id, 2))
    await f.repos.ibCycleRepo.deleteById(id, second)
    expect(await f.repos.ibCycleRepo.open(newCycle(id, 2))).toBeGreaterThan(second)
  })

  test('a row a test pushes by hand with a higher id is still respected', async () => {
    const f = makeIbFakes()
    const id = await f.repos.ibFillRepo.insert({ runId: 1, side: 'buy', shares: 1, price: 1n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
    f.fills.push({ ...f.fills[0]!, id: 50 })
    expect(await f.repos.ibFillRepo.insert({ runId: 1, side: 'buy', shares: 1, price: 1n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })).toBe(51)
    expect(id).toBe(1)
  })
})
