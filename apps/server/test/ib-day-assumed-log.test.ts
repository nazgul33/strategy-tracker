import { describe, expect, test } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, silence, type Fakes } from './ib-day-fixture'

const FRI = '2026-12-04'
const BUY = order('buy', 'loc', 'main', 110_000n, 9)
const stateOf = (f: Fakes) => JSON.parse(f.ib.logs.at(-1)!.stateJson)
const explainOf = (f: Fakes) => JSON.parse(f.ib.logs.at(-1)!.explainJson)

// The buy of 9 at $11.00 or less, filled by a close of $10.50, as a log row carries it.
const filledDay = (date: string) => ({
  date, close: '105000', high: null, flag: null, open: true,
  rows: [{ side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 9, remarks: [], outcome: 'filled', fillPrice: '105000', feeCents: 0, place: 'close', seen: null, highReached: false }],
})
const daySteps = (date: string) => [
  { code: 'assumed-day', params: { date, close: '10.50', high: '', filled: 1, notFilled: 0, uncertain: 0, notPlaced: 0, flag: '' } },
  { code: 'assumed-fill', params: { date, side: 'buy', type: 'loc', kind: 'main', shares: 9, price: '11.00', fillPrice: '10.50', place: 'close', seen: '', at: '', session: '' } },
]

describe('the IB 04:30 job logs the assumed days', () => {
  test('a morning row keeps the assumed day its orders were computed on', async () => {
    const { f, deps, runId } = await ibDaySetup()
    const kit = assumedKit(f, runId)
    await kit.sent(IB_PREV, [BUY])
    await kit.close(IB_PREV, 105_000n)
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    expect(f.ib.logs.at(-1)).toMatchObject({ tradeDate: IB_TODAY, kind: 'morning' })
    expect(stateOf(f)).toMatchObject({ blocked: null, shares: 9, assumedDays: [filledDay(IB_PREV)], notCountedYet: null })
    expect(stateOf(f).assumedDays).toEqual([filledDay(IB_PREV)])
    expect(explainOf(f).slice(0, 3)).toEqual([...daySteps(IB_PREV), { code: 'mode', params: { kind: 'first-half' } }])
  })

  test('a run with nothing assumed logs an empty list', async () => {
    const { f, deps } = await ibDaySetup()
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    expect(stateOf(f)).toMatchObject({ assumedDays: [], notCountedYet: null })
    expect(explainOf(f)[0].code).toBe('mode')
  })

  test('a paused row keeps them, with their steps and no other', async () => {
    const { f, deps, runId } = await ibDaySetup()
    const kit = assumedKit(f, runId)
    await kit.sent(IB_PREV, [BUY])
    await kit.close(IB_PREV, 105_000n)
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: null, reason: 'owner' })
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ paused: 1 })
    expect(f.ib.logs.at(-1)).toMatchObject({ tradeDate: IB_TODAY, kind: 'paused' })
    expect(stateOf(f)).toMatchObject({ blocked: 'paused', notCountedYet: null })
    expect(stateOf(f).assumedDays).toEqual([filledDay(IB_PREV)])
    expect(explainOf(f)).toEqual(daySteps(IB_PREV))
  })

  test('a skipped row keeps them and names the day whose close is not in', async () => {
    // Friday is assumed. Monday's orders went out, and on Tuesday its close cannot be fetched.
    const { f, deps } = await ibDaySetup({}, { runs: 0, close: 'throw' })
    const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-02')
    const kit = assumedKit(f, runId)
    await kit.sent(FRI, [BUY])
    await kit.close(FRI, 105_000n)
    await kit.sent(IB_PREV, [BUY])
    const restore = silence()
    try {
      expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
    } finally {
      restore()
    }
    expect(f.ib.logs.at(-1)).toMatchObject({ tradeDate: IB_TODAY, kind: 'skipped' })
    expect(stateOf(f)).toMatchObject({ blocked: 'no-close', notCountedYet: IB_PREV })
    expect(stateOf(f).assumedDays).toEqual([filledDay(FRI)])
    expect(explainOf(f)).toEqual(daySteps(FRI))
  })

  test('twenty open days of thirty-four sent orders make a state longer than a TEXT column holds', async () => {
    // Each day: the main buy, filled by the close of $10.50, and a ladder of 33 buys below it. Nothing was booked for four weeks.
    const orders = [BUY, ...Array.from({ length: 33 }, (_, n) => order('buy', 'loc', 'ladder', 104_000n - BigInt(n) * 1_000n, 1))]
    const days: string[] = []
    for (let d = IB_PREV; days.length < 20; d = prevTradingDay(d)) days.unshift(d)
    const { f, deps } = await ibDaySetup({}, { runs: 0 })
    const runId = await addIbRun(f, 'TQQQ', 'Tq', days[0]!)
    const kit = assumedKit(f, runId)
    for (const day of days) {
      await kit.sent(day, orders)
      await kit.close(day, 105_000n)
    }
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    const row = f.ib.logs.at(-1)!
    expect(row).toMatchObject({ tradeDate: IB_TODAY, kind: 'morning' })
    const assumedDays: { date: string; open: boolean; rows: unknown[] }[] = stateOf(f).assumedDays
    expect(assumedDays.map((d) => d.date)).toEqual(days)
    expect(assumedDays.every((d) => d.open && d.rows.length === 34)).toBe(true)
    // `ib_day_logs.state_json` is MEDIUMTEXT for this (migration 0024): TEXT ends at 65,535 bytes.
    expect(Buffer.byteLength(row.stateJson)).toBeGreaterThan(65_535)
  })
})
