import { describe, test, expect, spyOn } from 'bun:test'
import { emptyState } from '@st/core'
import { t } from '@st/telegram/i18n'
import { runEveningCloses } from '../src/pipeline/evening-closes'
import { setup } from './vr-day-fixture'

type S = Awaited<ReturnType<typeof setup>>

// New York is UTC-4 in May: 17:00 = 21:00Z, 18:00 = 22:00Z, 19:00 = 23:00Z.
const AT = { 17: 'T21:00:00Z', 18: 'T22:00:00Z', 19: 'T23:00:00Z', '19:30': 'T23:30:00Z' } as const

async function pausedRun(s: S, ticker: string, closes: string[]) {
  const id = await s.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: ticker, poolCents: 1_000_000, costPpm: 30, initialRunState: emptyState(10) })
  await s.f.repos.runRepo.updateStatus(id, 'paused')
  await s.f.repos.priceHistoryRepo.upsertMany(closes.map((tradeDate) => ({ ticker, tradeDate, close: 500_000n })))
}

// Paused runs on CLHT (provider failing) and the other tickers (provider answering the expected day), closes stored through 2027-05-04.
async function kit(tickers: string[] = ['CLHT'], failing: string[] = ['CLHT']) {
  const s = await setup({}, { vr: null })
  for (const tk of tickers) await pausedRun(s, tk, ['2027-05-03', '2027-05-04'])
  s.deps.persistClose = async (tk, d, c) => {
    s.persisted.push([tk, d, c])
    await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: tk, tradeDate: d, close: c }])
  }
  s.deps.latestStoredCloseDate = async (tk) => (await s.f.repos.priceHistoryRepo.listForTicker(tk)).at(-1)?.tradeDate ?? null
  let today = '2027-05-05'
  s.deps.today = () => today
  const fail = new Set(failing)
  s.deps.fetchLastClose = async (tk) => {
    s.fetched.push(tk)
    if (fail.has(tk)) throw new Error('down')
    return { date: today, close: 520_000n }
  }
  const run = (day: string, at: string) => {
    today = day
    s.deps.now = () => new Date(`${day}${at}`)
    return runEveningCloses(s.deps)
  }
  const evening = async (day: string) => { for (const at of [AT[17], AT[18], AT[19]]) await run(day, at) }
  return { s, run, evening, fail, count: (tk: string) => s.fetched.filter((x) => x === tk).length }
}

const line = (date: string, tickers: string) => t('closes-missing-evening', 'en', { date, tickers })
const quiet = () => spyOn(console, 'error').mockImplementation(() => {})

describe('the 19:00 line', () => {
  test('a ticker failing at 17:00, 18:00 and 19:00 gives one line, at 19:00, naming it and today; a 19:30 run sends nothing', async () => {
    const err = quiet()
    try {
      const { s, run } = await kit()
      await run('2027-05-05', AT[17])
      await run('2027-05-05', AT[18])
      expect(s.sent).toEqual([])
      expect(await run('2027-05-05', AT[19])).toEqual({ stored: 0, behind: 1 })
      expect(s.sent).toEqual([line('2027-05-05', 'CLHT')])
      await run('2027-05-05', AT['19:30'])
      expect(s.sent).toEqual([line('2027-05-05', 'CLHT')])
    } finally {
      err.mockRestore()
    }
  })

  test('the tickers are named in the job\'s order and a ticker that was stored is left out', async () => {
    const err = quiet()
    try {
      const { s, run } = await kit(['CLPA', 'CLHT', 'CLGA'], ['CLPA', 'CLGA'])
      await run('2027-05-05', AT[19])
      expect(s.sent).toEqual([line('2027-05-05', 'CLPA, CLGA')])
    } finally {
      err.mockRestore()
    }
  })

  test('nothing behind, a closed day or too early: no line', async () => {
    const err = quiet()
    try {
      const ok = await kit(['CLHT'], [])
      expect(await ok.run('2027-05-05', AT[19])).toEqual({ stored: 1, behind: 0 })
      expect(ok.s.sent).toEqual([])
      const closed = await kit()
      expect(await closed.run('2027-05-31', AT[19])).toBe('closed')
      expect(closed.s.sent).toEqual([])
      const early = await kit()
      expect(await early.run('2027-05-05', 'T20:00:00Z')).toBe('too-early')
      expect(early.s.sent).toEqual([])
    } finally {
      err.mockRestore()
    }
  })

  test('a ticker failing for good is named on the first five evenings of its run and on none after, still fetched at 17:00, 18:00 and 19:00', async () => {
    const err = quiet()
    try {
      const { s, evening, count } = await kit()
      const days = ['2027-05-05', '2027-05-06', '2027-05-07', '2027-05-10', '2027-05-11', '2027-05-12', '2027-05-13']
      for (const [i, day] of days.entries()) {
        const before = s.sent.length
        await evening(day)
        expect(count('CLHT')).toBe(3 * (i + 1))
        expect(s.sent.slice(before)).toEqual(i < 5 ? [line(day, 'CLHT')] : [])
      }
      expect(s.sent).toHaveLength(5)
    } finally {
      err.mockRestore()
    }
  })

  test('a close that then arrives, and a later failing evening, name it again', async () => {
    const err = quiet()
    try {
      const { s, evening, fail } = await kit()
      await evening('2027-05-05')
      expect(s.sent).toEqual([line('2027-05-05', 'CLHT')])
      fail.clear()
      await evening('2027-05-06')
      expect(s.sent).toHaveLength(1)
      expect(s.persisted).toEqual([['CLHT', '2027-05-06', 520_000n]])
      fail.add('CLHT')
      await evening('2027-05-07')
      expect(s.sent).toEqual([line('2027-05-05', 'CLHT'), line('2027-05-07', 'CLHT')])
    } finally {
      err.mockRestore()
    }
  })

  test('the 19:00 run while the stored-date read throws names every ticker behind', async () => {
    const err = quiet()
    try {
      const { s, run } = await kit(['CLHT', 'CLPA'], [])
      s.deps.latestStoredCloseDate = async () => { throw new Error('db') }
      expect(await run('2027-05-05', AT[19])).toEqual({ stored: 0, behind: 2 })
      expect(s.sent).toEqual([line('2027-05-05', 'CLHT, CLPA')])
      expect(err.mock.calls).toEqual([['evening closes failed:', 'CLHT', 'Error: db'], ['evening closes failed:', 'CLPA', 'Error: db']])
    } finally {
      err.mockRestore()
    }
  })
})
