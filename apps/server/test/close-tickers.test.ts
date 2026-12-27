import { describe, test, expect, spyOn } from 'bun:test'
import { closeDayOf, coveredTickers, missingDays, missingRun, type CoveredTicker, type Listed } from '../src/pipeline/close-tickers'
import { liveTickers } from '../src/pipeline/close-catchup'

const repos = (mr: Listed[], vr: Listed[], ib: Listed[]) => ({
  runRepo: { list: async () => mr },
  vrRunRepo: { list: async () => vr },
  ibRunRepo: { list: async () => ib },
})

const row = (ticker: string, status: string, createdAt: string, closedOn?: string | null): Listed => ({ ticker, status, createdAt, closedOn })

const lists = () => repos(
  [row('AAA', 'active', '2026-11-15 00:00:00'), row('bbb', 'paused', '2026-11-20 15:00:00')],
  [row('BBB', 'active', '2026-11-18 03:00:00')],
  [row('CCC', 'closed', '2026-11-10 00:00:00', '2026-11-23'), row('AAA', 'closed', '2026-11-10 00:00:00', '2026-11-21'), row('DDD', 'closed', '2026-11-10 00:00:00', null)],
)

const covered = (over: Partial<CoveredTicker>): CoveredTicker => ({ ticker: 'X', active: true, live: true, closeDays: [], since: null, ...over })

const from = (a: string, b: string) => {
  const out: string[] = []
  for (let d = new Date(`${a}T12:00:00Z`); d <= new Date(`${b}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}

describe('coveredTickers', () => {
  test('the three lists merged: active, live, close days and since per ticker, mean reversion first', async () => {
    expect(await coveredTickers({ repos: lists() }, 'x')).toEqual([
      { ticker: 'AAA', active: true, live: true, closeDays: ['2026-11-20'], since: '2026-11-14' },
      { ticker: 'BBB', active: true, live: true, closeDays: [], since: '2026-11-17' },
      { ticker: 'CCC', active: false, live: false, closeDays: ['2026-11-23'], since: null },
    ])
  })

  test('a closed MR or VR run gives no close day and is not covered', async () => {
    const r = repos([row('MRC', 'closed', '2026-11-10 00:00:00', '2026-11-23')], [row('VRC', 'closed', '2026-11-10 00:00:00', '2026-11-23')], [])
    expect(await coveredTickers({ repos: r }, 'x')).toEqual([])
  })

  test('closeDayOf: a trading day is itself; Saturday 2026-11-21 gives 2026-11-20; Thanksgiving 2026-11-26 gives 2026-11-25', () => {
    expect(closeDayOf('2026-11-24')).toBe('2026-11-24')
    expect(closeDayOf('2026-11-21')).toBe('2026-11-20')
    expect(closeDayOf('2026-11-26')).toBe('2026-11-25')
  })

  test('a failing list is logged under the label and counts as empty', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const r = lists()
      r.vrRunRepo.list = async () => { throw new Error('vr down') }
      const got = await coveredTickers({ repos: r }, 'close catch-up')
      expect(got.map((c) => c.ticker)).toEqual(['AAA', 'BBB', 'CCC'])
      expect(err).toHaveBeenCalledWith('close catch-up: run list failed:', 'VR', 'Error: vr down')
    } finally {
      err.mockRestore()
    }
  })

  test('tickers that differ in case are one covered ticker', async () => {
    const r = repos([row('tqqq', 'paused', '2026-11-20 15:00:00')], [row('TQQQ', 'active', '2026-11-18 03:00:00')], [])
    expect(await coveredTickers({ repos: r }, 'x')).toEqual([{ ticker: 'TQQQ', active: true, live: true, closeDays: [], since: '2026-11-17' }])
  })

  test('a run without a readable createdAt gives no since', async () => {
    const r = repos([{ ticker: 'AAA', status: 'active' }, row('BBB', 'active', 'not a date')], [], [])
    expect((await coveredTickers({ repos: r }, 'x')).map((c) => c.since)).toEqual([null, null])
  })
})

describe('missingDays', () => {
  const PREV = '2026-11-23'
  const trading = (a: string, b: string) => from(a, b).filter((d) => !['2026-11-14', '2026-11-15', '2026-11-21', '2026-11-22'].includes(d))

  test('of a live ticker: a hole in the window; only prev when nothing is stored; no hole before the first close', () => {
    expect(missingDays(covered({}), PREV, trading('2026-11-10', '2026-11-23').filter((d) => d !== '2026-11-18'))).toEqual(['2026-11-18'])
    expect(missingDays(covered({}), PREV, [])).toEqual([PREV])
    expect(missingDays(covered({}), PREV, ['2026-11-19'])).toEqual(['2026-11-20', PREV])
  })

  test('of a closed-only ticker: its close day while in the window and not stored', () => {
    const closed = (days: string[]) => covered({ active: false, live: false, closeDays: days })
    expect(missingDays(closed(['2026-11-19']), PREV, ['2026-11-18'])).toEqual(['2026-11-19'])
    expect(missingDays(closed(['2026-11-19']), PREV, ['2026-11-19'])).toEqual([])
    expect(missingDays(closed(['2026-11-13']), PREV, [])).toEqual([])
  })
})

describe('liveTickers', () => {
  test('answers the active and paused tickers only, in the same order', async () => {
    expect(await liveTickers({ repos: lists() }, 'x')).toEqual(['AAA', 'BBB'])
  })
})

describe('missingRun', () => {
  test('0 when expected is stored; across a weekend; across Thanksgiving; six; capped at 7', () => {
    expect(missingRun('2026-11-23', null, '2026-11-23')).toBe(0)
    expect(missingRun('2026-11-24', null, '2026-11-23')).toBe(0)
    expect(missingRun('2026-11-20', null, '2026-11-23')).toBe(1)
    expect(missingRun('2026-11-25', null, '2026-11-30')).toBe(2)
    expect(missingRun('2027-05-04', null, '2027-05-12')).toBe(6)
    expect(missingRun('2026-01-05', null, '2026-11-23')).toBe(7)
  })

  test('with no stored close it counts from since; with neither it is 1', () => {
    expect(missingRun(null, '2026-11-14', '2026-11-23')).toBe(6)
    expect(missingRun(null, '2026-11-23', '2026-11-23')).toBe(1)
    expect(missingRun(null, '2026-11-24', '2026-11-23')).toBe(0)
    expect(missingRun(null, null, '2026-11-23')).toBe(1)
  })
})
