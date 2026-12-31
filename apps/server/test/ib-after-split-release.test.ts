import { describe, expect, test } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { explainsHold } from '../src/domain/ib/split-hold'
import type { IbHoldEvidence, IbSplitTrigger } from '../src/domain/ib/repo-types'
import { makeSplitRecorder } from '../src/market/splits'
import { makeIbAfterSplit, releaseExplainedHolds } from '../src/wire/ib-after-split'
import type { IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, priceOfToday, seedCloses, silence } from './ib-day-fixture'

const FRI = '2026-12-04'
const THU = '2026-12-03'
const AT_09_40 = () => new Date(`${IB_TODAY}T14:40:00Z`) // winter: New York is UTC-5
const AT_16_30 = () => new Date(`${IB_TODAY}T21:30:00Z`)
const REPLACE = 'These replace the orders sent earlier today.'
const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

/** A run holding 10 shares since FRI that is held `split-suspected` since `from`, the closes stored on the old basis. */
async function held(trigger: IbSplitTrigger | null, from = IB_TODAY, over: { status?: 'paused' | 'active'; ticker?: string } = {}): Promise<Setup & { after: ReturnType<typeof makeIbAfterSplit>; fetchPriceOfToday: IbWaitingSendDeps['fetchPriceOfToday'] }> {
  const s = await ibDaySetup({}, { premarket: 'absent' })
  // The price of today is the newest stored close of the day before, on whatever basis it is stored by then.
  const fetchPriceOfToday = async (tk: string, d: string) => {
    const close = (await s.f.repos.priceHistoryRepo.listForTicker(tk)).find((r) => r.tradeDate === IB_PREV)!.close
    return priceOfToday(close, d)
  }
  s.f.ib.cycles[0]!.startDate = THU
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, THU)
  await seedCloses(s.f, 'TQQQ', [[THU, 1_000_000n], [FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  await s.f.repos.ibRunRepo.updateStatus(s.runId, over.status ?? 'paused', 'split-suspected')
  const evidence: Partial<IbHoldEvidence> = trigger === null ? {} : { splitTrigger: trigger, priceBefore: 1_000_000n, priceAfter: 500_000n }
  await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: from, toDate: null, reason: 'split-suspected', ...evidence })
  const after = makeIbAfterSplit({ repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: AT_09_40, fetchPriceOfToday })
  return { ...s, after, fetchPriceOfToday }
}
/** A `premarket` hold of today beside a `morning` row of today whose orders were sent at 04:30; `now` is the moment of the record. */
async function heldAndSent(now: () => Date = AT_09_40, ordersJson = '[]') {
  const s = await held('premarket')
  await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1,"provisional":true}', ordersJson, explainJson: '[]', engineVersion: 5 })
  return { ...s, after: makeIbAfterSplit({ ...deps(s), now }) }
}
const status = async (s: Setup) => (await s.f.repos.ibRunRepo.get(s.runId))!
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const deps = (s: Setup & { fetchPriceOfToday?: IbWaitingSendDeps['fetchPriceOfToday'] }) =>
  ({ repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en' as const, today: () => IB_TODAY, now: AT_09_40, fetchPriceOfToday: s.fetchPriceOfToday })

describe('a recorded split releases the IB split holds it explains', () => {
  test('a provider\'s split in the window of a closes hold raised today releases the run and sends the day\'s orders once (a resend row)', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      const split: SplitEvent = { date: IB_PREV, numerator: 2, denominator: 1 }
      const record = makeSplitRecorder({
        cycleStarts: async () => [],
        fetchBars: async () => ({ bars: [bar(THU, 500_000n), bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], splits: [] }),
        repos: s.f.repos, today: () => IB_TODAY, onRecorded: async (recorded) => s.after(recorded),
      })
      expect(await record('TQQQ', [split])).toEqual({ recorded: 1, pending: 0 })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds).toMatchObject([{ runId: s.runId, fromDate: IB_TODAY, toDate: IB_TODAY }])
      expect(kinds(s)).toEqual(['resend'])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)

      // a second record of the same ticker sends nothing: the run has a sent row today
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(kinds(s)).toEqual(['resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a hold raised on an earlier day is released and nothing is sent', async () => {
    const restore = silence()
    try {
      const s = await held('closes', IB_PREV)
      // raised on 12-07 from the closes of 12-03 and 12-04: the split of 12-04 explains it
      await s.after({ ticker: 'tqqq', effectiveOn: FRI })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds[0]).toMatchObject({ toDate: IB_TODAY })
      expect(kinds(s)).toEqual([])
      expect(s.sent).toHaveLength(0)
      expect(await releaseExplainedHolds(deps(s), { ticker: 'TQQQ', effectiveOn: FRI }, IB_TODAY)).toEqual([])
    } finally {
      restore()
    }
  })

  test('a premarket hold is released by a split dated its own day, not by one the day before', async () => {
    const restore = silence()
    try {
      const s = await held('premarket')
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(s.f.ib.holds[0]).toMatchObject({ toDate: null })
      expect(s.sent).toHaveLength(0)

      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds[0]).toMatchObject({ toDate: IB_TODAY })
      expect(kinds(s)).toEqual(['resend'])
    } finally {
      restore()
    }
  })

  test('a split outside the window leaves the hold; a run held for another reason (owner) is left; a call with no day releases nothing', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      // 12-04 is the day before the window (12-04, 12-07]; 12-08 is after it
      await s.after({ ticker: 'TQQQ', effectiveOn: FRI })
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      await s.after({ ticker: 'TQQQ' })
      await s.after({ ticker: 'SOXL', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(s.f.ib.holds[0]).toMatchObject({ toDate: null })

      // an owner's pause has no hold reason: the step does not read it as a split hold
      await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'paused', holdReason: null })
      expect(s.f.ib.holds[0]).toMatchObject({ toDate: null })
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a hold with no trigger (from before the migration) is read as closes', async () => {
    const restore = silence()
    try {
      const s = await held(null)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
    } finally {
      restore()
    }
  })

  test('a released run that has a sent row today is not sent again', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 5 })
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(s)).toEqual(['morning'])
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a failing read is logged and does not reject', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      s.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      expect(await releaseExplainedHolds(deps(s), { ticker: 'TQQQ', effectiveOn: IB_PREV }, IB_TODAY)).toEqual([])
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'paused' })
    } finally {
      restore()
    }
  })
})

/** A second run on the ticker holding 10 shares since THU, held `split-suspected` since `from`. */
async function secondHeld(s: Setup, trigger: IbSplitTrigger, from: string, status: 'paused' | 'closed' = 'paused'): Promise<number> {
  const id = await addIbRun(s.f, 'TQQQ', 'T2', THU)
  await ibFill(s.f, id, 'buy', 10, 1_000_000n, THU)
  await s.f.repos.ibRunRepo.updateStatus(id, status, 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: from, toDate: null, reason: 'split-suspected', splitTrigger: trigger, priceBefore: 1_000_000n, priceAfter: 500_000n })
  return id
}
const sentRows = (s: Setup, runId: number) => s.f.ib.logs.filter((l) => l.runId === runId && (l.kind === 'morning' || l.kind === 'resend'))

describe('a recorded split and the other runs on the ticker', () => {
  test('a closed run held split-suspected is left untouched: status, hold row and no message', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: 'absent', runs: 0 })
      const id = await secondHeld(s, 'closes', IB_TODAY, 'closed')
      const after = makeIbAfterSplit({ repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: AT_09_40 })
      await after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'closed', holdReason: 'split-suspected' })
      expect(s.f.ib.holds).toMatchObject([{ runId: id, toDate: null }])
      expect(s.f.ib.logs).toEqual([])
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a run the split explains is released and sent once; a run held from today that it does not explain stays held and is not sent', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      const other = await secondHeld(s, 'premarket', IB_TODAY)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(sentRows(s, s.runId).map((l) => l.kind)).toEqual(['resend'])
      expect(await s.f.repos.ibRunRepo.get(other)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(s.f.ib.holds.find((h) => h.runId === other)).toMatchObject({ toDate: null })
      expect(sentRows(s, other)).toEqual([])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a run the split explains is sent even when another released run has a sent row today: each run on its own', async () => {
    const restore = silence()
    try {
      const s = await held('closes')
      const other = await secondHeld(s, 'closes', IB_TODAY)
      await s.f.repos.ibDayLogRepo.insert({ runId: other, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 5 })
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(await s.f.repos.ibRunRepo.get(other)).toMatchObject({ status: 'active', holdReason: null })
      expect(sentRows(s, s.runId).map((l) => l.kind)).toEqual(['resend'])
      expect(sentRows(s, other).map((l) => l.kind)).toEqual(['morning'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a release logs one line naming the run and the split day', async () => {
    const restore = silence()
    try {
      const s = await held('closes', IB_PREV)
      const log = (console.log as unknown as { mock: { calls: unknown[][] } }).mock
      await s.after({ ticker: 'TQQQ', effectiveOn: FRI })
      const line = log.calls.find((c) => String(c[0]).startsWith('ib split hold released'))
      expect(line?.[1]).toEqual({ runId: s.runId, ticker: 'TQQQ', splitOn: FRI })
    } finally {
      restore()
    }
  })
})

describe('a recorded split releases a run held today whose orders were already sent', () => {
  test('a premarket hold raised today is sent the day\'s orders although a morning row exists, with the replace line; orders equal to the ones sent go once without it, and a second record sends nothing', async () => {
    const restore = silence()
    try {
      const changed = await heldAndSent()
      await changed.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(await status(changed)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(changed)).toEqual(['morning', 'resend'])
      expect(changed.sent).toHaveLength(1)
      expect(changed.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(changed.sent[0]!.split('\n')).toContain(REPLACE)

      const s = await heldAndSent(AT_09_40, changed.f.ib.logs[1]!.ordersJson)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(kinds(s)).toEqual(['morning', 'resend'])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[0]!.split('\n')).not.toContain(REPLACE)

      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(kinds(s)).toEqual(['morning', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a premarket hold released after 16:00 sends nothing: the order day is tomorrow', async () => {
    const restore = silence()
    try {
      const s = await heldAndSent(AT_16_30)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(await status(s)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(s)).toEqual(['morning'])
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })
})

describe('explainsHold', () => {
  test('closes, missing and no trigger: prev2 < day <= lastDate; premarket: the hold\'s own day', () => {
    // a hold raised 2026-12-08: lastDate 12-07, prev2 12-04
    for (const splitTrigger of ['closes', 'missing', null] as const) {
      const hold = { fromDate: IB_TODAY, splitTrigger }
      expect(explainsHold(hold, '2026-12-04')).toBe(false)
      expect(explainsHold(hold, '2026-12-05')).toBe(true)
      expect(explainsHold(hold, '2026-12-07')).toBe(true)
      expect(explainsHold(hold, IB_TODAY)).toBe(false)
    }
    const premarket = { fromDate: IB_TODAY, splitTrigger: 'premarket' as const }
    expect(explainsHold(premarket, IB_PREV)).toBe(false)
    expect(explainsHold(premarket, IB_TODAY)).toBe(true)
    expect(explainsHold(premarket, '2026-12-09')).toBe(false)
  })
})
