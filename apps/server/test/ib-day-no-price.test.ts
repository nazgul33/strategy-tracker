import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, priceOfToday, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const NO_PRICE = () => t('ib-skipped-no-price', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })
const holds = async (s: Awaited<ReturnType<typeof ibDaySetup>>, runId: number) =>
  (await s.f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate])

/** The holding day on TQQQ with a provider that answers `price.value` as the pre-market price of today. */
async function holding() {
  const price: { value: bigint | null } = { value: null }
  const s = await ibDaySetup({ fetchPriceOfToday: async (_t, d) => (price.value === null ? null : priceOfToday(price.value, d)) }, { premarket: 'absent' })
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n], [IB_PREV, 100_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  return { ...s, price }
}

describe('no price of today, no plan', () => {
  test('one message, a held day, no orders; the pass that finds a price sends them', async () => {
    const s = await holding()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ skipped: 1, sent: 0 })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(NO_PRICE())
    expect(await holds(s, s.runId)).toEqual([['no-data', IB_TODAY]])
    expect(s.f.ib.logs.map((l) => [l.kind, l.ordersJson])).toEqual([['skipped', '[]']])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ waiting: 1 })
    expect(s.sent).toHaveLength(1)
    s.price.value = 101_000n
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect(await holds(s, s.runId)).toEqual([])
  })

  test('a price found at 11:00, in the regular session, sends the orders and names its source', async () => {
    let found = false
    const s = await ibDaySetup(
      { fetchPriceOfToday: async (_t, d) => (found ? { price: 99_000n, at: nyInstant(d, '11:00'), session: 'regular' } : null) }, { premarket: 'absent' },
    )
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
    found = true
    s.deps.now = () => new Date(nyInstant(IB_TODAY, '11:00') * 1000)
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect(s.sent.at(-1)).toContain('(price of the regular session)')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 99_000n, source: 'regular', pricedAt: nyInstant(IB_TODAY, '11:00') }])
  })

  test('a run settled after an `unsettled` skip that then has no price is held and told', async () => {
    const s = await ibDaySetup({}, { premarket: null, runs: 0 })
    // The sale sent for IB_PREV fills at its close assumed, so the cycle looks ended and the run waits to be settled.
    const runId = await addIbRun(s.f, 'UPRO', 'Up', '2026-12-02')
    await ibFill(s.f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await assumedKit(s.f, runId, 'UPRO').sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
    await seedCloses(s.f, 'UPRO', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])

    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
    expect(await holds(s, runId)).toEqual([])
    await settleAsAssumed((await s.f.repos.ibRunRepo.get(runId))!, IB_PREV, { repos: s.f.repos, now: nyNow(IB_TODAY, '08:00') }, { acceptCycleEnd: true })
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
    expect(s.sent.at(-1)).toContain('there is no price of today')
    expect(await holds(s, runId)).toEqual([['no-data', IB_TODAY]])
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ waiting: 1 })
    expect(s.sent).toHaveLength(2)
    await runIbMorning(s.deps, { kind: 'final' })
    expect(s.sent).toHaveLength(3) // `ib-unsent-final`
  })
})
