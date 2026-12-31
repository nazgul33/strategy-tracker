import { describe, expect, it } from 'bun:test'
import { assumedDayViews, assumedExplain } from '../src/domain/ib/assumed-views'
import { ensureCycle } from '../src/domain/ib/cycles'
import type { NyNow } from '../src/domain/ib/order-day'
import { loadIbDetail, loadIbSummaries } from '../src/domain/ib/runs'
import { planView } from '../src/domain/ib/view'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, NO_ASSUMED, assumedOf, assumedSetup, order } from './ib-assumed-fixture'
import { nyNow } from './ny-now-fixture'
import { seedRef } from './ib-day-fixture'
import { fixSent } from './ib-plan-fixture'

type Setup = Awaited<ReturnType<typeof assumedSetup>>

const TUE_AM: NyNow = nyNow(A_NEXT, '10:00')
const BUY = order('buy', 'loc', 'main', 314_000n, 12)

const runOf = async (s: Setup) => (await s.f.repos.ibRunRepo.get(s.runId))!
const detailOf = async (s: Setup, now: NyNow = TUE_AM) => loadIbDetail(await runOf(s), { repos: s.f.repos, now })
/** The views a reader of Tuesday is shown, worked out from the stored rows. */
const viewsOf = async (s: Setup) => assumedDayViews(assumedOf(await s.partsAt(A_NEXT)), A_NEXT)

/** Monday is assumed: its close of $31.02 fills the main buy of 12 and leaves the take-profit sell uncertain. */
async function monday() {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  return s
}

describe('the plan with assumed days', () => {
  it('the plan carries the assumed days and puts their steps first, also when blocked', async () => {
    const s = await monday()
    const views = await viewsOf(s)
    const steps = assumedExplain(views)
    expect(views.map((d) => [d.date, d.open, d.rows.length])).toEqual([[A_DAY, true, 4]])
    expect(steps.map((x) => x.code)).toEqual(['assumed-day', 'assumed-fill', 'assumed-uncertain'])
    await seedRef(s.f, A_NEXT, 310_200n)

    const { plan } = await detailOf(s)
    expect(plan).toMatchObject({ blocked: null, date: A_NEXT, shares: 112, assumedDays: views, notCountedYet: null })
    expect(plan.explain.slice(0, steps.length)).toEqual(steps)
    // The plan's own steps follow, as the engine writes them.
    const own = plan.explain.slice(steps.length)
    expect(own[0]).toEqual({ code: 'mode', params: { kind: plan.kind } })
    expect(own.some((x) => x.code.startsWith('assumed-'))).toBe(false)

    // Paused: no orders, and the assumed days are still said.
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect((await detailOf(s)).plan).toMatchObject({ blocked: 'paused', orders: [], assumedDays: views, notCountedYet: null, explain: steps })
  })

  it('a plan blocked for its close, for funds or as unsettled carries them too', async () => {
    // Friday is assumed and Monday's close is not in: Tuesday has no last close.
    const late = await assumedSetup()
    await late.sent('2026-12-04', [BUY])
    await late.close('2026-12-04', 310_200n)
    await late.sent(A_DAY, [BUY])
    const friday = assumedDayViews(assumedOf(await late.partsAt(A_NEXT)), A_NEXT)
    expect(friday.map((d) => d.date)).toEqual(['2026-12-04'])
    expect((await detailOf(late)).plan).toMatchObject({ blocked: 'no-close', assumedDays: friday, notCountedYet: A_DAY, explain: assumedExplain(friday) })

    // Monday's close sells every share held: the cycle looks ended on an assumption.
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 100)])
    await s.close(A_DAY, 310_200n)
    const views = await viewsOf(s)
    const steps = assumedExplain(views)
    expect((await detailOf(s)).plan).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', assumedDays: views, explain: steps })
    // The same morning read as short of funds.
    const read = await ensureCycle(await runOf(s), s.f.repos, A_NEXT)
    const input = { run: read.parts.run, cycle: read.cycle, morning: read.morning, storedRef: null, ...NO_ASSUMED, assumedDays: views, notCountedYet: A_DAY }
    expect(planView({ ...input, waiting: false })).toMatchObject({ blocked: 'no-funds', assumedDays: views, notCountedYet: A_DAY, explain: steps })
    // A caller that has none passes none; one that leaves them out does not compile.
    const base = { run: read.parts.run, cycle: read.cycle, morning: read.morning, storedRef: null }
    expect(planView({ ...base, ...NO_ASSUMED })).toMatchObject({ assumedDays: [], notCountedYet: null, explain: [] })
    // @ts-expect-error assumedSplits, assumedDays and notCountedYet are required
    const leftOut = () => planView(base)
    expect(leftOut).toBeInstanceOf(Function)
  })
})

describe('the run detail and summary with assumed days', () => {
  it('pendingCount counts the open days', async () => {
    const s = await assumedSetup()
    // A row that cannot be read is open; a day with nothing assumed filled is not; Monday fills its buy.
    await s.sent('2026-12-03', 'not json')
    await s.close('2026-12-03', 312_000n)
    await s.sent('2026-12-04', DAY_ORDERS)
    await s.close('2026-12-04', 320_000n, 330_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days.map((d) => [d.date, d.open])).toEqual([['2026-12-03', true], ['2026-12-04', false], [A_DAY, true]])
    expect((await detailOf(s)).pendingCount).toBe(2)
    const summaries = () => loadIbSummaries({ repos: s.f.repos, now: TUE_AM })
    expect(await summaries()).toMatchObject([{ id: s.runId, pendingCount: 2, shares: 12 }])
    // Settled by hand, Monday is not counted any more.
    await s.mark(A_DAY)
    expect((await detailOf(s)).pendingCount).toBe(1)
    expect(await summaries()).toMatchObject([{ pendingCount: 1, shares: 0 }])
    // A run that assumes nothing has none.
    s.f.ib.runs[0]!.assumeFrom = null
    expect(await detailOf(s)).toMatchObject({ pendingCount: 0, warnDays: [], plan: { assumedDays: [], notCountedYet: null } })
    expect(await summaries()).toMatchObject([{ pendingCount: 0 }])
  })

  /** Tuesday's reference price is stored, so the plan is final and its orders can be sent. */
  async function tuesdaySent() {
    const s = await monday()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 311_000n, source: 'premarket' })
    expect(await detailOf(s)).toMatchObject({ sent: 'none', plan: { blocked: null, provisional: false } })
    await fixSent(s.f.repos, s.runId, A_NEXT, '10:00')
    expect(s.f.ib.logs.at(-1)).toMatchObject({ tradeDate: A_NEXT, kind: 'morning' })
    return s
  }

  it('sent is none before the orders went out, same right after the send and differs after a fill changed today\'s orders', async () => {
    const s = await tuesdaySent()
    const sent = await detailOf(s)
    expect(sent.sent).toBe('same')
    // Monday is settled with 5 shares, not the 12 assumed: Tuesday's orders are not the ones sent.
    await s.fill('buy', 5, 310_000n, A_DAY, 'main')
    const after = await detailOf(s)
    expect(after.plan.orders).not.toEqual(sent.plan.orders)
    expect(after.sent).toBe('differs')
  })

  it('a paused run whose orders went out that morning: its blocked plan has no orders, so what was sent differs', async () => {
    const s = await tuesdaySent()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    const d = await detailOf(s)
    expect(d).toMatchObject({ sent: 'differs', plan: { blocked: 'paused', orders: [] } })
    expect(JSON.parse(s.f.ib.logs.at(-1)!.ordersJson).length).toBeGreaterThan(0)
  })

  it('a blocked plan with nothing sent for its day is none', async () => {
    const s = await monday()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await detailOf(s)).toMatchObject({ sent: 'none', plan: { blocked: 'paused' } })
  })

  it('stored orders for today that cannot be read count as differing', async () => {
    const s = await monday()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 311_000n, source: 'premarket' })
    await s.sent(A_NEXT, 'not json')
    expect((await detailOf(s)).sent).toBe('differs')
  })

  it('warnDays names the unsettled days a typed fill would settle, today included once its orders are out', async () => {
    const s = await monday()
    expect((await detailOf(s)).warnDays).toEqual([{ date: A_DAY, assumedFills: 1 }])
    await s.sent(A_NEXT, [BUY])
    expect((await detailOf(s)).warnDays).toEqual([{ date: A_DAY, assumedFills: 1 }, { date: A_NEXT, assumedFills: null }])
    // After the session Tuesday is the newest finished day, still without its close.
    const evening = await detailOf(s, nyNow(A_NEXT, '17:00'))
    expect(evening).toMatchObject({ warnDays: [{ date: A_DAY, assumedFills: 1 }, { date: A_NEXT, assumedFills: null }], plan: { notCountedYet: A_NEXT } })
  })
})
