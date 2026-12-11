import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { logIbPlan, resendIfChanged } from '../src/domain/ib/resend'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendChangedOrders } from '../src/wire/ib-orders'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'

const FRI = '2026-12-04'
const OWNER_ON = '2026-12-03'
const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const rows = (s: Setup) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate])
type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const provider = (s: Setup, effectiveOn: string, numerator: number, denominator: number) =>
  s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn, numerator, denominator }, [])

/** A run since 12-01 holding 10 shares bought on 12-02, the closes of Friday and Monday at 100.0000 and a pre-market price of 101.0000. */
async function holding(): Promise<Setup> {
  const s = await ibDaySetup({}, { premarket: 1_010_000n })
  s.f.ib.cycles[0]!.startDate = '2026-12-01'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  return s
}

/** The owner's 2-for-1 of 12-03 and the provider's of 12-04: a pair that may be one split. */
async function paired(): Promise<Setup> {
  const s = await holding()
  await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
  await provider(s, FRI, 2, 1)
  return s
}

/** 10 shares, a provider's 1-for-10 on 12-03 and a booked sale of 8 on 12-04: with the split assumed the sale leaves the books below zero. */
async function broken(): Promise<Setup> {
  const s = await holding()
  await provider(s, OWNER_ON, 1, 10)
  await ibFill(s.f, s.runId, 'sell', 8, 1_000_000n, FRI)
  return s
}

/** The 04:30 pass writes the skip; the 05:00 and 06:00 passes find it written and count the run waiting. */
const passes = async (s: Setup) => {
  expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
  for (let pass = 0; pass < 2; pass++) expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, waiting: 1 })
}
const DAY_HOLD = (s: Setup) => [{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' as const }]
const told = (head: string) => `${head} ${t('ib-skipped-retry', 'en', { until: '15:00' })} ${t('ib-skipped-held', 'en')}`

describe('the IB 04:30 job: a pair of splits that touches the run', () => {
  test('the 04:30 pass writes one skipped row (blocked split-merge, the block in its state), the day hold, and sends ib-skipped-split-merge with its two lines; the 05:00 and 06:00 passes count it waiting', async () => {
    const restore = silence()
    try {
      const s = await paired()
      await passes(s)
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({
        blocked: 'split-merge', splitBlock: { kind: 'merge', ownerOn: OWNER_ON, providerOn: FRI, ratioNum: 2, ratioDen: 1 },
      })
      expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)).toEqual([])
      expect(s.f.ib.holds).toEqual(DAY_HOLD(s))
      expect(s.sent).toEqual([told(t('ib-skipped-split-merge', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, num: 2, den: 1, ownerOn: OWNER_ON, providerOn: FRI }))])
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a books block likewise, with ib-skipped-split-books', async () => {
    const restore = silence()
    try {
      const s = await broken()
      await passes(s)
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({
        blocked: 'split-books', splitBlock: { kind: 'books', effectiveOn: OWNER_ON, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' },
      })
      expect(s.f.ib.holds).toEqual(DAY_HOLD(s))
      expect(s.sent).toEqual([told(t('ib-skipped-split-books', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, num: 1, den: 10, effectiveOn: OWNER_ON }))])
    } finally {
      restore()
    }
  })

  test('a pair or a broken book with no last close writes split-merge or split-books, its hold and its own message, not no-data', async () => {
    const restore = silence()
    try {
      for (const [make, blocked, head] of [
        [paired, 'split-merge', () => t('ib-skipped-split-merge', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, num: 2, den: 1, ownerOn: OWNER_ON, providerOn: FRI })],
        [broken, 'split-books', () => t('ib-skipped-split-books', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, num: 1, den: 10, effectiveOn: OWNER_ON })],
      ] as const) {
        const s = await make()
        s.deps.fetchLastClose = async () => { throw new Error('close down') }
        s.f.priceHistory.splice(0, s.f.priceHistory.length)
        expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
        expect(rows(s)).toEqual([['skipped', IB_TODAY]])
        expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked })
        expect(s.f.ib.holds).toEqual(DAY_HOLD(s))
        expect(s.sent).toEqual([told(head())])
      }
    } finally {
      restore()
    }
  })

  test('answered between the plan and the skip (kept apart) the run is planned once more in the same pass', async () => {
    const restore = silence()
    try {
      const s = await paired()
      const latest = s.f.repos.ibDayLogRepo.latestForDate
      let done = false
      // the skipped day is the only caller that asks for a 'skipped' row, right before it reads its own plan again
      s.f.repos.ibDayLogRepo.latestForDate = async (runId, date, kinds) => {
        if (!done && kinds?.length === 1 && kinds[0] === 'skipped') {
          done = true
          await s.f.repos.priceSplitRepo.keepApart('TQQQ', OWNER_ON)
        }
        return latest(runId, date, kinds)
      }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, sent: 1 })
      expect(done).toBe(true)
      expect(rows(s)).toEqual([['morning', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('Infinite Buying orders')
    } finally {
      restore()
    }
  })

  test('answered before the 04:30 pass (kept apart), the run is planned as usual', async () => {
    const s = await paired()
    await s.f.repos.priceSplitRepo.keepApart('TQQQ', OWNER_ON)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1 })
  })
})

describe('the IB 04:30 job: a pre-market jump', () => {
  test('a reference stored while the run was paused, then resumed: the 04:30 loop holds it (premarket evidence) and sends the hold message', async () => {
    const restore = silence()
    try {
      const s = await holding()
      await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(s.f.ib.holds).toMatchObject([{ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 505_000n }])
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(rows(s)).toEqual([['paused', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.split('\n')).toEqual([
        t('ib-split-head-premarket', 'en', { name: 'Tq', ticker: 'TQQQ' }),
        t('ib-split-premarket', 'en', { lastDate: IB_PREV, lastClose: '$100.00', date: IB_TODAY, price: '$50.50' }),
        t('ib-split-answer', 'en'),
      ])
      expect(s.f.notifications).toHaveLength(1)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(s.sent).toHaveLength(1)
      expect(rows(s)).toEqual([['paused', IB_TODAY]])
    } finally {
      restore()
    }
  })

  test('a run with no shares is not held by a jump: its orders go out', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup()
      await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
      await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1 })
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })
})

describe('a blocked split plan sends nothing on any path', () => {
  const sendAll = async (s: Setup) => {
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const deps = { repos: s.f.repos, now: { today: IB_TODAY, time: '10:00', at: Date.parse(`${IB_TODAY}T15:00:00Z`) / 1000 } }
    expect(await logIbPlan(run, 'en', deps as never)).toBe('blocked')
    expect(await resendIfChanged(run, 'en', deps as never, { sendProvisional: true })).toBeNull()
    expect(await sendChangedOrders(run, 'en', { ...deps, notify: async () => { throw new Error('no message may be sent') } } as never, { sendProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
  }

  test.each([
    ['split-merge', paired],
    ['split-books', broken],
  ])('%s', async (_blocked, make) => {
    await sendAll(await make())
  })

  test('split-jump', async () => {
    const s = await holding()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
    await sendAll(s)
  })

  test.each(['merge', 'books', 'jump'] as const)('the Resend route answers 409 ib-nothing-to-send for a %s block, and the run page shows the block', async (kind) => {
    const s = await ibSetup('2026-12-08T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
    await seedClose(s, 'TQQQ', IB_PREV, 1_000_000n)
    const split = (day: string, n: number, d: number) => s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d }, [])
    if (kind === 'merge') {
      await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
      await split(FRI, 2, 1)
    } else if (kind === 'books') {
      await split(OWNER_ON, 1, 10)
      await seedIbFill(s, id, 'sell', 8, 1_000_000n, FRI)
    } else {
      await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
    }
    const detail = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(detail.plan).toMatchObject({ blocked: `split-${kind}`, orders: [], splitBlock: { kind } })
    if (kind === 'jump') expect(detail.plan.splitBlock).toMatchObject({ lastClose: '1000000', price: '505000' })
    expect(await s.req('POST', `/api/ib/runs/${id}/resend`)).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.ib.logs).toEqual([])
  })
})
