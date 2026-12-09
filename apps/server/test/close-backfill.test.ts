import { describe, expect, it, spyOn } from 'bun:test'
import type { CloseBar, SplitEvent } from '@st/market-data'
import { fetchCloseOutcome } from '../src/pipeline/close'
import type { DayDeps } from '../src/pipeline/day'
import { setup } from './vr-day-fixture'

const TODAY = '2026-11-24'
const EXPECTED = '2026-11-23'
const bar = (date: string, close: bigint, high: bigint | null = null): CloseBar => ({ date, close, high })
const BARS = [bar('2026-11-18', 1_000_000n), bar('2026-11-19', 1_010_000n), bar('2026-11-20', 1_020_000n), bar('2026-11-23', 1_030_000n, 1_040_000n), bar('2026-11-24', 1_050_000n)]

// The fixture's `fetchLastClose` is replaced by `answer`; `handed` lists what persistMissingCloses was called with.
async function run(answer: Awaited<ReturnType<DayDeps['fetchLastClose']>> | (() => Promise<never>), over: Partial<DayDeps> = {}, today = TODAY, expected = EXPECTED) {
  const handed: [string, CloseBar[]][] = []
  const s = await setup({
    fetchLastClose: typeof answer === 'function' ? answer : async () => answer,
    persistMissingCloses: async (ticker, rows) => { handed.push([ticker, rows]); return rows.map((r) => r.date) },
    ...over,
  }, { vr: null })
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const outcome = await fetchCloseOutcome(s.deps, 'X', today, expected)
    return { ...s, handed, outcome, errors: quiet.mock.calls }
  } finally { quiet.mockRestore() }
}

describe('fetchCloseOutcome backfills the answer\'s missing days', () => {
  it('the bars dated before expected go to persistMissingCloses once; the expected day goes to persistClose as today; a bar after expected is ignored', async () => {
    const r = await run({ date: EXPECTED, close: 1_030_000n, high: 1_040_000n, bars: BARS })
    expect(r.handed).toEqual([['X', BARS.slice(0, 3)]])
    expect(r.persisted).toEqual([['X', EXPECTED, 1_030_000n]])
    expect(r.outcome).toEqual({ checked: { close: 1_030_000n, closeDate: EXPECTED }, splitsPending: false })
  })

  it('a stored older day keeps its value even when the answer differs', async () => {
    const s = await setup({ fetchLastClose: async () => ({ date: EXPECTED, close: 1_030_000n, bars: [bar('2026-11-19', 510_000n), bar('2026-11-20', 1_020_000n), bar('2026-11-23', 1_030_000n)] }) }, { vr: null })
    s.f.priceHistory.push({ ticker: 'X', tradeDate: '2026-11-19', close: 500_000n })
    s.deps.persistMissingCloses = (ticker, rows) => s.f.repos.priceHistoryRepo.insertMissingCloses(ticker, rows)
    await fetchCloseOutcome(s.deps, 'X', TODAY, EXPECTED)
    expect(s.f.priceHistory.map((p) => [p.tradeDate, p.close])).toEqual([['2026-11-19', 500_000n], ['2026-11-20', 1_020_000n]])
  })

  it('a newest close not dated expected still backfills, and the close counts as missing', async () => {
    const r = await run({ date: '2026-11-20', close: 1_020_000n, bars: BARS.slice(0, 3) })
    expect(r.outcome).toEqual({ checked: null, splitsPending: false })
    expect(r.handed).toEqual([['X', BARS.slice(0, 3)]])
    expect(r.persisted).toEqual([])
  })

  it('nothing is backfilled on a failed fetch or while a reported split is pending', async () => {
    const failed = await run(async () => { throw new Error('down') })
    expect(failed.outcome).toEqual({ checked: null, splitsPending: false })
    expect(failed.handed).toEqual([])

    const split: SplitEvent = { date: EXPECTED, numerator: 2, denominator: 1 }
    const pending = await run({ date: EXPECTED, close: 1_030_000n, bars: BARS, splits: [split] }, { recordSplits: async () => ({ recorded: 0, pending: 1 }) })
    expect(pending.outcome).toEqual({ checked: null, splitsPending: true })
    expect(pending.handed).toEqual([])
  })

  it('a throwing persistMissingCloses is logged and the close is still answered', async () => {
    const r = await run({ date: EXPECTED, close: 1_030_000n, bars: BARS }, { persistMissingCloses: async () => { throw new Error('db down') } })
    expect(r.errors).toEqual([['close backfill failed:', 'X', 'Error: db down']])
    expect(r.outcome.checked).toEqual({ close: 1_030_000n, closeDate: EXPECTED })
    expect(r.persisted).toEqual([['X', EXPECTED, 1_030_000n]])
  })

  it('a bar dated on a holiday or a weekend is not backfilled', async () => {
    const r = await run({
      date: '2026-11-30',
      close: 1_030_000n,
      bars: [bar('2026-11-25', 1_000_000n), bar('2026-11-26', 1_010_000n), bar('2026-11-28', 1_020_000n), bar('2026-11-30', 1_030_000n)],
    }, {}, '2026-12-01', '2026-11-30')
    expect(r.handed).toEqual([['X', [bar('2026-11-25', 1_000_000n)]]])
  })

  it('an answer without bars backfills nothing', async () => {
    const r = await run({ date: EXPECTED, close: 1_030_000n })
    expect(r.handed).toEqual([])
    expect(r.outcome.checked).not.toBeNull()
  })
})
