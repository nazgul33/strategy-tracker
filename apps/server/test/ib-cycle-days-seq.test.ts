import { describe, expect, test } from 'bun:test'
import { IB_ENGINE_VERSION, defaultIbSettings } from '@st/strategies/infinite-buying'
import { cycleDates } from '../src/domain/ib/cycle-days'
import { cycleDayDetail } from '../src/domain/ib/cycle-day-detail'
import { ensureCycle } from '../src/domain/ib/cycles'
import { cycleOfLog, logContextOf, logDto, logStanding } from '../src/domain/ib/day-log'
import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import { loggedSeq } from '../src/domain/ib/log-light'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import { nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'
import { cycleDaysOf, insertLogRow } from './ib-plan-fixture'

const D1 = '2026-12-07'
const D2 = '2026-12-08'
// The day cycle 2 starts: cycle 1 sold out on D2. Cycle 1 ends with 2009.00 in cash, cycle 2 starts with its pool of 2000.00; a replay shows which cycle read the row.
const M = '2026-12-09'
const D4 = '2026-12-10'

/** Cycle 1 from D1 (a buy on D1, the sell-out on D2), cycle 2 from M with a morning row of its own dated M. */
async function twoCycles() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ticker: 'TQQQ', name: 'ib', costPpm: 0, startDate: D1 })
  const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  const log = (day: string, kind: IbLogKind, stateJson: string) => insertLogRow(f.repos, {
    runId, tradeDate: day, kind, engineVersion: IB_ENGINE_VERSION, ordersJson: '[]', explainJson: '[]', stateJson, at: nyAt(day, '04:30'),
  })
  await fill('buy', 9, 110_000n, D1)
  await fill('sell', 9, 120_000n, D2)
  const first = await log(D1, 'morning', JSON.stringify({ kind: 'first-buy', t: '0.000', cycleSeq: 1 }))
  await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, M)
  const second = await log(M, 'morning', JSON.stringify({ kind: 'first-buy', t: '9.000', cycleSeq: 2 }))
  const parts = async () => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, D4)
  const lights = () => f.repos.ibDayLogRepo.listLight(runId)
  const rows = (date: string) => f.repos.ibDayLogRepo.listForDate(runId, date)
  const days = async (p: IbParts, at: number) => cycleDaysOf(f.repos, runId, p, p.cycles[at]!)
  const stored = async (date: string) => ({ parts: await f.repos.ibDayPlanRepo.forDates(runId, [date]), cancel: await f.repos.ibDayCancelRepo.get(runId, date) })
  const cancel = (date: string) => f.repos.ibDayCancelRepo.put(runId, date, { cause: 'pause' })
  return { runId, log, first, second, parts, lights, rows, days, stored, cancel }
}

describe('loggedSeq', () => {
  test('the integer cycleSeq of a state; null for anything else', () => {
    expect(loggedSeq('{"cycleSeq":2}')).toBe(2)
    expect(loggedSeq('{}')).toBeNull()
    expect(loggedSeq('{"cycleSeq":"2"}')).toBeNull()
    expect(loggedSeq('{"cycleSeq":1.5}')).toBeNull()
    expect(loggedSeq('not json')).toBeNull()
    expect(loggedSeq('null')).toBeNull()
  })
})

describe('a log row belongs to the cycle stored in it', () => {
  test('a skipped row of cycle 1 dated M lists under cycle 1 and is not checkable; cycle 2\'s rows of M stay with cycle 2', async () => {
    const s = await twoCycles()
    const skipped = await s.log(M, 'skipped', JSON.stringify({ kind: 'held', cycleSeq: 1 }))
    const parts = await s.parts()
    const lights = await s.lights()
    expect(parts.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, D1], [2, M]])
    expect(lights.find((l) => l.id === skipped)!.cycleSeq).toBe(1)
    expect(cycleDates(parts, lights, parts.cycles[0]!)).toEqual([D1, D2, M])
    const one = (await s.days(parts, 0)).find((d) => d.date === M)!
    expect(one).toMatchObject({ cycleSeq: 1, headKind: 'skipped' })
    const two = (await s.days(parts, 1)).find((d) => d.date === M)!
    expect(two).toMatchObject({ cycleSeq: 2, headKind: 'morning', t: '9.000' })
    // The parts of M are cycle 2's, and its cancel mark with them.
    expect([one.sent, two.sent.map((x) => x.part)]).toEqual([[], ['limit', 'close']])
    await s.cancel(M)
    expect((await s.days(parts, 0)).find((d) => d.date === M)).toMatchObject({ cancelled: false })
    expect((await s.days(parts, 1)).find((d) => d.date === M)).toMatchObject({ cancelled: true })
    const [row1, row2] = await s.rows(M)
    expect(row1!.id).toBe(s.second)
    expect(logStanding(row2!, logContextOf(parts))).toMatchObject({ checkable: false })
    expect(logStanding(row1!, logContextOf(parts))).toMatchObject({ checkable: true })
    expect(logDto(row2!, logContextOf(parts)).checkable).toBe(false)
    expect(checkLog(row2!, parts).now.cashCents).toBe(200_900)
    expect(checkLog(row1!, parts).now.cashCents).toBe(200_000)
  })

  test('the day detail of cycle 2 for M lists only cycle 2\'s rows; of cycle 1 only cycle 1\'s', async () => {
    const s = await twoCycles()
    const skipped = await s.log(M, 'skipped', JSON.stringify({ kind: 'held', cycleSeq: 1 }))
    const parts = await s.parts()
    const rows = await s.rows(M)
    await s.cancel(M)
    const stored = await s.stored(M)
    expect(cycleDayDetail(parts, rows, stored, parts.cycles[1]!, M)!.rows.map((r) => r.id)).toEqual([s.second])
    expect(cycleDayDetail(parts, rows, stored, parts.cycles[0]!, M)!.rows.map((r) => r.id)).toEqual([skipped])
    expect(cycleDayDetail(parts, rows, stored, parts.cycles[0]!, M)!.headId).toBe(skipped)
    expect(cycleDayDetail(parts, rows, stored, parts.cycles[0]!, M)!.fixed).toBeNull()
    expect(cycleDayDetail(parts, rows, stored, parts.cycles[1]!, M)!.fixed).toMatchObject({ date: M, cancelled: { cause: 'pause' } })
  })

  test('a row with no cycleSeq keeps the date rule', async () => {
    const s = await twoCycles()
    const bare = await s.log(M, 'provisional', '{}')
    const broken = await s.log(D2, 'skipped', 'not json')
    const parts = await s.parts()
    const lights = await s.lights()
    expect([bare, broken].map((id) => lights.find((l) => l.id === id)!.cycleSeq)).toEqual([null, null])
    expect(cycleOfLog(parts.cycles, { tradeDate: M, cycleSeq: null })!.seq).toBe(2)
    expect(cycleOfLog(parts.cycles, { tradeDate: D2, cycleSeq: null })!.seq).toBe(1)
    expect(cycleOfLog(parts.cycles, { tradeDate: '2026-12-01', cycleSeq: null })!.seq).toBe(1)
    expect((await s.days(parts, 1)).find((d) => d.date === M)!.sent).toHaveLength(2)
    expect((await s.days(parts, 1)).find((d) => d.date === M)!.headKind).toBe('morning')
    expect((await s.days(parts, 0)).find((d) => d.date === D2)!.headKind).toBe('skipped')
    const [, row] = await s.rows(M)
    expect(logStanding(row!, logContextOf(parts)).checkable).toBe(true)
    expect(checkLog(row!, parts).now.cashCents).toBe(200_000)
    expect(cycleDayDetail(parts, await s.rows(M), await s.stored(M), parts.cycles[0]!, M)).toBeNull()
  })

  test('a row whose cycleSeq names no cycle keeps the date rule', async () => {
    const s = await twoCycles()
    const odd = await s.log(M, 'skipped', JSON.stringify({ kind: 'held', cycleSeq: 9 }))
    const parts = await s.parts()
    const lights = await s.lights()
    expect(lights.find((l) => l.id === odd)!.cycleSeq).toBe(9)
    expect(cycleOfLog(parts.cycles, { tradeDate: M, cycleSeq: 9 })!.seq).toBe(2)
    expect(cycleOfLog(parts.cycles, { tradeDate: D2, cycleSeq: 9 })!.seq).toBe(1)
    expect((await s.days(parts, 0)).map((d) => d.date)).toEqual([D2, D1])
    const [, row] = await s.rows(M)
    expect(checkLog(row!, parts).now.cashCents).toBe(200_000)
    expect(cycleDayDetail(parts, await s.rows(M), await s.stored(M), parts.cycles[1]!, M)!.rows.map((r) => r.id)).toEqual([s.second, odd])
  })
})
