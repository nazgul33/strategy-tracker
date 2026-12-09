import { describe, it, expect, spyOn } from 'bun:test'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import type { SplitEvent } from '@st/market-data'
import { makeSplitRecorder } from '../src/market/splits'
import { fetchClose, fetchCloseOutcome } from '../src/pipeline/close'
import type { DayDeps } from '../src/pipeline/day'
import { makeFakes } from './http-fakes'

const TODAY = '2026-12-16'
const PREV = '2026-12-15'
const SPLIT: SplitEvent = { date: '2026-12-15', numerator: 2, denominator: 1 }

// The last close answered is PREV at 100.00 with `splits` reported; `order` lists what fetchClose called, in order.
function setup(splits: SplitEvent[] | undefined, over: Partial<DayDeps> = {}) {
  const f = makeFakes()
  const order: string[] = []
  const reported: [string, readonly SplitEvent[]][] = []
  const deps: DayDeps = {
    today: () => TODAY,
    fetchLastClose: async () => (splits === undefined ? { date: PREV, close: 1_000_000n } : { date: PREV, close: 1_000_000n, splits }),
    crossCheck: async () => ({ agree: true }),
    send: async () => {},
    allowedChatIds: [],
    repos: f.repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
    persistClose: async (ticker, tradeDate, close) => {
      order.push('persistClose')
      await f.repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }])
    },
    recordSplits: async (ticker, events) => {
      order.push('recordSplits')
      reported.push([ticker, events])
      return { recorded: events.length, pending: 0 }
    },
    ...over,
  }
  return { f, deps, order, reported }
}

// fetchClose logs why a close counts as missing; the lines are expected here and kept off the test output.
async function quietly<T>(run: () => Promise<T>): Promise<{ out: T; logged: number }> {
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const out = await run()
    return { out, logged: error.mock.calls.length }
  } finally { error.mockRestore() }
}

describe('fetchClose and reported splits', () => {
  it('hands the reported splits to the recorder before storing the close', async () => {
    const s = setup([SPLIT])

    expect(await fetchClose(s.deps, 'AAA', TODAY)).toEqual({ close: 1_000_000n, closeDate: PREV })

    expect(s.order).toEqual(['recordSplits', 'persistClose'])
    expect(s.reported).toEqual([['AAA', [SPLIT]]])
    expect(s.f.priceHistory).toMatchObject([{ ticker: 'AAA', tradeDate: PREV, close: 1_000_000n }])
  })

  it('answers null and stores nothing while a reported split is pending', async () => {
    const s = setup([SPLIT], { recordSplits: async () => ({ recorded: 0, pending: 1 }) })

    const res = await quietly(() => fetchClose(s.deps, 'AAA', TODAY))

    expect(res.out).toBeNull()
    expect(res.logged).toBe(1)
    expect(s.order).toEqual([])
    expect(s.f.priceHistory).toEqual([])
  })

  it('a pending split of the ticker holds the close of an answer that reports none', async () => {
    const s = setup([], { recordSplits: async () => ({ recorded: 0, pending: 1 }) })

    const res = await quietly(() => fetchCloseOutcome(s.deps, 'AAA', TODAY))

    expect(res.out).toEqual({ checked: null, splitsPending: true })
    expect(res.logged).toBe(1)
    expect(s.order).toEqual([])
    expect(s.f.priceHistory).toEqual([])
  })

  it('a throwing recorder counts as pending', async () => {
    const s = setup([SPLIT], { recordSplits: async () => { throw new Error('recorder broke') } })

    const res = await quietly(() => fetchClose(s.deps, 'AAA', TODAY))

    expect(res.out).toBeNull()
    expect(res.logged).toBe(1)
    expect(s.order).toEqual([])
    expect(s.f.priceHistory).toEqual([])
  })

  it('an answer with no split still goes to the recorder, then the close is stored; without a recorder as before', async () => {
    const none = setup(undefined)
    expect(await fetchClose(none.deps, 'AAA', TODAY)).toEqual({ close: 1_000_000n, closeDate: PREV })
    expect(none.order).toEqual(['recordSplits', 'persistClose'])

    const empty = setup([])
    expect(await fetchClose(empty.deps, 'AAA', TODAY)).toEqual({ close: 1_000_000n, closeDate: PREV })
    expect(empty.order).toEqual(['recordSplits', 'persistClose'])

    const noRecorder = setup([SPLIT], { recordSplits: undefined })
    expect(await fetchClose(noRecorder.deps, 'AAA', TODAY)).toEqual({ close: 1_000_000n, closeDate: PREV })
    expect(noRecorder.order).toEqual(['persistClose'])
    expect(noRecorder.f.priceHistory).toMatchObject([{ ticker: 'AAA', tradeDate: PREV, close: 1_000_000n }])
  })

  it('a close dated other than expected still hands its splits to the recorder and stores nothing', async () => {
    const s = setup([SPLIT])

    expect(await fetchClose(s.deps, 'AAA', TODAY, TODAY)).toBeNull()

    expect(s.order).toEqual(['recordSplits'])
    expect(s.f.priceHistory).toEqual([])
  })

  it('the provider fails right after it reported a split: no price is stored, the close is missing, the next request records it', async () => {
    const provider = { fail: true }
    const s = setup([SPLIT])
    await s.f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'AAA', tradeDate: '2026-12-11', close: 2_040_000n },
      { ticker: 'AAA', tradeDate: '2026-12-14', close: 2_020_000n },
    ])
    s.deps.recordSplits = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: async () => {
        if (provider.fail) throw new Error('provider down')
        const flat = (date: string, close: bigint) => ({ date, open: close, high: close, low: close, close })
        return { bars: [flat('2026-12-11', 1_020_000n), flat('2026-12-14', 1_010_000n), flat(PREV, 1_000_000n)], splits: [] }
      },
      repos: s.f.repos,
      today: () => TODAY,
    })
    const closes = async () => (await s.f.repos.priceHistoryRepo.listForTicker('AAA')).map((r) => [r.tradeDate, r.close])

    const failed = await quietly(() => fetchClose(s.deps, 'AAA', TODAY))

    expect(failed.out).toBeNull()
    expect(s.f.priceSplits).toEqual([])
    expect(await closes()).toEqual([['2026-12-11', 2_040_000n], ['2026-12-14', 2_020_000n]])

    provider.fail = false
    expect(await fetchClose(s.deps, 'AAA', TODAY)).toEqual({ close: 1_000_000n, closeDate: PREV })

    expect(s.f.priceSplits).toMatchObject([{ ticker: 'AAA', effectiveOn: PREV, numerator: 2, denominator: 1, source: 'provider' }])
    expect(await closes()).toEqual([['2026-12-11', 1_020_000n], ['2026-12-14', 1_010_000n], [PREV, 1_000_000n]])
  })
})

describe('fetchCloseOutcome', () => {
  it('a stored close comes with no split pending', async () => {
    const s = setup([SPLIT])

    expect(await fetchCloseOutcome(s.deps, 'AAA', TODAY)).toEqual({ checked: { close: 1_000_000n, closeDate: PREV }, splitsPending: false })

    expect(s.order).toEqual(['recordSplits', 'persistClose'])
  })

  it('a reported split that could not be recorded is pending, whether the recorder says so or throws', async () => {
    const recorders: DayDeps['recordSplits'][] = [async () => ({ recorded: 0, pending: 1 }), async () => { throw new Error('recorder broke') }]
    for (const recordSplits of recorders) {
      const s = setup([SPLIT], { recordSplits })

      const res = await quietly(() => fetchCloseOutcome(s.deps, 'AAA', TODAY))

      expect(res.out).toEqual({ checked: null, splitsPending: true })
      expect(s.f.priceHistory).toEqual([])
    }
  })

  it('a failed fetch is not a pending split', async () => {
    const s = setup([SPLIT], { fetchLastClose: async () => { throw new Error('provider down') } })

    const res = await quietly(() => fetchCloseOutcome(s.deps, 'AAA', TODAY))

    expect(res.out).toEqual({ checked: null, splitsPending: false })
    expect(s.order).toEqual([])
  })

  it('a close dated other than expected is not a pending split', async () => {
    const s = setup([SPLIT])

    expect(await fetchCloseOutcome(s.deps, 'AAA', TODAY, TODAY)).toEqual({ checked: null, splitsPending: false })

    expect(s.order).toEqual(['recordSplits'])
  })
})

describe('fetchCloseOutcome and the high of the day', () => {
  // What persistClose was called with, for one answer of the provider.
  async function handed(answer: Awaited<ReturnType<DayDeps['fetchLastClose']>>) {
    const calls: unknown[][] = []
    const s = setup([], { fetchLastClose: async () => answer, persistClose: async (...args) => { calls.push(args) } })
    expect(await fetchCloseOutcome(s.deps, 'AAA', TODAY)).toEqual({ checked: { close: 1_000_000n, closeDate: PREV }, splitsPending: false })
    return calls
  }

  it("the answer's high is handed to persistClose", async () => {
    expect(await handed({ date: PREV, close: 1_000_000n, high: 1_050_000n, splits: [SPLIT] })).toEqual([['AAA', PREV, 1_000_000n, 1_050_000n]])
  })

  it('an answer without a high hands none', async () => {
    expect(await handed({ date: PREV, close: 1_000_000n })).toEqual([['AAA', PREV, 1_000_000n, undefined]])
    expect(await handed({ date: PREV, close: 1_000_000n, high: null })).toEqual([['AAA', PREV, 1_000_000n, null]])
  })
})
