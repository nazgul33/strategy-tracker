import { Hono } from 'hono'
import { DomainError, emptyState, isIsoDate, seededPoolCents } from '@st/core'
import { parseUsd } from '@st/core/money'
import { ageState, progressView } from '@st/strategies'
import { seedRun, manualFill } from '../../domain/booking'
import { setRunPool } from '../../domain/pool-edit'
import { RUN_TRANSITIONS } from '../../domain/run-transitions'
import { cancelOpenOrders } from '../../domain/order-ops'
import { withRunLock, withRunLocks } from '../../domain/run-lock'
import { withSplitHold } from '../../domain/run-split-badge'
import type { RawFill } from '@st/ingest'
import type { OHLCBar } from '@st/market-data'
import { jsonBig, type HttpDeps } from '../app'
import { announceClosedRun } from '../close-notice'
import { fillBookingDeps } from '../booking-deps'
import { MrNameTakenError, type RunStatus } from '../../domain/repo-types'
import { parseId } from '../params'
import { refusalStatus } from '../split-conflict'
import { closesInRunTerms } from '../price-history-terms'
import { MAX_PPM, isValidPpm, isValidCutLossPpm, isValidCostPpm } from '../../domain/ppm'
import { prevTradingDay, type ISODate } from '@st/calendar'

export const RUN_STATUSES_SERVER = ['active', 'paused', 'closed'] as const satisfies readonly RunStatus[]
const isRunStatus = (x: unknown): x is RunStatus => (RUN_STATUSES_SERVER as readonly unknown[]).includes(x)

// booking.seedRun overwrites state.cashCents unconditionally, so a seed
// missing (or with a fractional/negative) cashCents bricks the run server-side.
function validSeed(seed: any, bucketCount: number): boolean {
  if (typeof seed !== 'object' || seed === null || Array.isArray(seed)) return false
  if (!Number.isInteger(seed.cashCents) || seed.cashCents < 0) return false
  if (!Array.isArray(seed.buckets) || seed.buckets.length > bucketCount) return false
  for (const b of seed.buckets) {
    if (typeof b !== 'object' || b === null) return false
    if (!Number.isInteger(b.shares) || b.shares <= 0) return false
    if (typeof b.buyPrice !== 'string') return false
    let price: bigint
    try {
      price = parseUsd(b.buyPrice)
    } catch {
      return false
    }
    if (price < 0n) return false
    if (!isIsoDate(b.filledOn)) return false
  }
  return true
}

export function runsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/runs', async (c) => {
    return c.json(await withSplitHold(deps.repos, await deps.repos.runRepo.list(), deps.today()))
  })
  r.post('/runs', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const name = body?.name
    const ticker = body?.ticker
    const costPpm = body?.costPpm === undefined ? deps.defaultSettings.defaultCostPpm : body.costPpm
    const poolCents = body?.poolCents
    if (typeof name !== 'string' || name.trim() === '') return c.json({ error: 'invalid name' }, 400)
    if (typeof ticker !== 'string' || ticker.trim() === '') return c.json({ error: 'invalid ticker' }, 400)
    if (!isValidCostPpm(costPpm)) return c.json({ error: 'invalid costPpm' }, 400)
    if (!Number.isInteger(poolCents) || poolCents <= 0) return c.json({ error: 'invalid poolCents' }, 400)
    const buyGapPpm = body?.buyGapPpm ?? 0
    const sellGapPpm = body?.sellGapPpm ?? 0
    if (!isValidPpm(buyGapPpm)) return c.json({ error: 'invalid buyGapPpm' }, 400)
    if (!isValidPpm(sellGapPpm)) return c.json({ error: 'invalid sellGapPpm' }, 400)
    const cutLossPpm = body?.cutLossPpm ?? 0
    if (!isValidCutLossPpm(cutLossPpm)) return c.json({ error: 'invalid cutLossPpm' }, 400)
    const params = body?.params
    let bucketCount = 10
    if (params != null) {
      if (typeof params !== 'object' || Array.isArray(params)) return c.json({ error: 'invalid params' }, 400)
      const keys = Object.keys(params)
      for (const k of keys) {
        if (k !== 'bucketCount') return c.json({ error: 'unsupported param' }, 400)
      }
      if (params.bucketCount != null) {
        if (!Number.isInteger(params.bucketCount) || params.bucketCount <= 0) return c.json({ error: 'invalid bucketCount' }, 400)
        bucketCount = params.bucketCount
      }
    }
    const seed = body?.seed
    if (seed && !validSeed(seed, bucketCount)) return c.json({ error: 'invalid seed' }, 400)
    // A seeded run's pool is its typed cash plus its holdings at cost, so the cash its history derives equals the cash the seed stores.
    const runPoolCents = seed ? seededPoolCents(seed).poolCents : poolCents
    if (runPoolCents <= 0) return c.json({ error: 'invalid seed' }, 400)
    if (seed && seed.buckets.some((b: { filledOn: string }) => b.filledOn > deps.today())) return c.json({ error: 'fill-date-in-future' }, 422)
    const state = emptyState(bucketCount)
    state.cashCents = runPoolCents
    let id: number
    try {
      id = await deps.repos.runRepo.create({
        strategyKey: 'mean-reversion', ticker, name, poolCents: runPoolCents, costPpm, buyGapPpm, sellGapPpm, cutLossPpm, initialRunState: state,
      })
    } catch (e) {
      if (e instanceof MrNameTakenError) return c.json({ error: 'name-taken' }, 409)
      throw e
    }
    if (seed) {
      await seedRun(id, seed, { repos: deps.repos, today: deps.today() })
    }
    return c.json({ id, poolCents: runPoolCents }, 201)
  })
  r.post('/runs/bulk-status', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const ids = body?.ids
    const status = body?.status
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500
      || !ids.every((x: unknown) => Number.isInteger(x) && (x as number) > 0)) {
      return c.json({ error: 'invalid ids' }, 400)
    }
    if (!isRunStatus(status)) return c.json({ error: 'invalid status' }, 400)
    // eligible sources = every status whose transition table allows -> status;
    // one batched UPDATE applies the same guard in SQL (see runRepo.updateStatusMany)
    const from = RUN_STATUSES_SERVER.filter((f) => RUN_TRANSITIONS[f].includes(status))
    // under the runs' locks (taken in ascending id), so a close waits for a fill edit already running on a run;
    // a close cancels the open orders of each run it is about to close (the same guard as the SQL), before the status write
    const { updated, closed } = await withRunLocks(ids, async () => {
      const closing: { id: number; ticker: string; cancelled: number }[] = []
      if (status === 'closed') {
        // one read of the requested runs (mean reversion only: another strategy's id is not among them), ascending id
        const runs = (await deps.repos.runRepo.getMany(ids)).sort((a, b) => a.id - b.id)
        for (const run of runs) {
          if (from.includes(run.status)) closing.push({ id: run.id, ticker: run.ticker, cancelled: await cancelOpenOrders(deps.repos, run.id) })
        }
      }
      return { updated: await deps.repos.runRepo.updateStatusMany(ids, from, status), closed: closing }
    })
    for (const run of closed) await announceClosedRun(deps, run, run.cancelled)
    if (status !== 'closed') return c.json({ updated })
    return c.json({ updated, cancelledOrders: closed.reduce((n, run) => n + run.cancelled, 0) })
  })
  r.get('/runs/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (id === null || !run) return c.json({ error: 'not found' }, 404)
    // The stored ages are those of the last booking, rebuild or plan; a paused run's are days old. The detail reads them as of today.
    const stored = await deps.repos.bucketRepo.loadState(id)
    const state = run.status === 'closed' ? stored : ageState(stored, deps.today())
    const pv = progressView(state)
    return c.json(jsonBig({ ...run, progressView: pv, state, today: deps.today() }))
  })
  r.patch('/runs/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    const status = body?.status
    if (!isRunStatus(status)) return c.json({ error: 'invalid status' }, 400)
    if (id === null) return c.json({ error: 'not found' }, 404)
    // the check and the write run under the run's lock, so a close waits for a fill edit already running on the run
    const done = await withRunLock(id, async () => {
      const run = await deps.repos.runRepo.get(id)
      if (!run) return { error: 'not found', code: 404 as const }
      // `?? []` guards legacy `done` rows until the enum migration lands
      if (!(RUN_TRANSITIONS[run.status] ?? []).includes(status)) return { error: 'invalid transition', code: 409 as const }
      // a close cancels the run's open orders first: should the status write then fail, the close can be retried (the other way round, a closed run keeps orders nothing can cancel)
      const cancelled = status === 'closed' ? await cancelOpenOrders(deps.repos, id) : null
      await deps.repos.runRepo.updateStatus(id, status)
      return { ticker: run.ticker, cancelled }
    })
    if ('error' in done) return c.json({ error: done.error }, done.code)
    if (done.cancelled === null) return c.json({ ok: true })
    await announceClosedRun(deps, { id, ticker: done.ticker }, done.cancelled)
    return c.json({ ok: true, cancelledOrders: done.cancelled })
  })
  r.post('/runs/:id/pool', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    const amountCents = body?.amountCents
    if (!Number.isInteger(amountCents) || amountCents <= 0) return c.json({ error: 'invalid amountCents' }, 400)
    let done: { deltaCents: number } | null
    try {
      done = id === null ? null : await setRunPool(id, amountCents, { repos: deps.repos, today: deps.today() })
    } catch (e) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      throw e
    }
    if (done === null) return c.json({ error: 'not found' }, 404)
    return c.json({ ok: true })
  })
  // order shaping (gaps + cut-loss) is editable in any run status (operator ruling): pure price-config edit.
  // cutLossPpm is optional here: absent keeps the stored value, present (even 0 = off) must validate.
  r.post('/runs/:id/gaps', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    if (!isValidPpm(body?.buyGapPpm) || !isValidPpm(body?.sellGapPpm)) return c.json({ error: 'invalid gaps' }, 400)
    if (body.cutLossPpm !== undefined && !isValidCutLossPpm(body.cutLossPpm)) return c.json({ error: 'invalid cutLossPpm' }, 400)
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (id === null || !run) return c.json({ error: 'not found' }, 404)
    await deps.repos.runRepo.updateOrderShaping(id, { buyGapPpm: body.buyGapPpm, sellGapPpm: body.sellGapPpm, cutLossPpm: body.cutLossPpm ?? run.cutLossPpm })
    return c.body(null, 204)
  })
  // daily closes for the run's ticker, for the price-history chart.
  // The pipeline only collects from the first morning run on, so the caller
  // can ask to backfill a start date (the day before the first buy); collected
  // days are served from the DB and never refetched — settled closes are final.
  // Persistence belongs to the cached bar reader; this route does not write.
  // `to` caps the answer (the chart sends the previous trading day, so a close the
  // evening job stored for today is left out); the closes are read in the run's
  // terms, through its split answers.
  r.get('/runs/:id/price-history', async (c) => {
    const id = parseId(c.req.param('id'))
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (!run) return c.json({ error: 'not found' }, 404)

    const wantRaw = c.req.query('start')
    // a start that is not a calendar date is ignored
    const want = isIsoDate(wantRaw) ? wantRaw : undefined
    // an optional inclusive upper bound; the chart sends the previous trading day
    const upTo = c.req.query('to')
    if (upTo !== undefined && !isIsoDate(upTo)) return c.json({ error: 'invalid to' }, 400)
    const rows: { tradeDate: string; close: bigint }[] = await deps.repos.priceHistoryRepo.listForTicker(run.ticker)
    let start = rows.length > 0 ? rows[0].tradeDate : null

    const today = deps.today()
    const needBackfill =
      want !== undefined && want < today && (start === null || want < start)
    if (needBackfill) {
      // backfill only ever fills gaps before the collected range (or seeds it)
      const fetched = await backfillPriceHistory(deps, run.ticker, want, today)
      if (fetched.length > 0) {
        const have = new Map(rows.map((r) => [r.tradeDate, r.close]))
        for (const b of fetched) have.set(b.tradeDate, b.close)
        rows.length = 0
        for (const [tradeDate, close] of [...have].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
          rows.push({ tradeDate, close })
        }
        start = rows[0].tradeDate
      }
    }

    let out = rows
    if (start !== null && want !== undefined) out = rows.filter((r) => r.tradeDate >= want)
    if (upTo !== undefined) out = out.filter((r) => r.tradeDate <= upTo)
    return c.json(jsonBig({ start, bars: await closesInRunTerms(deps.repos, run, out, today) }))
  })

  // one ranged read through the injected (cached) bar reader over
  // [start, prevTradingDay(today)]; the reader fetches only what it has never
  // fetched before. The cached reader also persists the full OHLC rows, so the
  // route only reads closes from the result and never writes them itself.
  async function backfillPriceHistory(
    deps: HttpDeps,
    ticker: string,
    start: string,
    today: ISODate,
  ): Promise<{ tradeDate: ISODate; close: bigint }[]> {
    if (!deps.fetchDailyBars) return []
    const to = prevTradingDay(today)
    let bars: OHLCBar[]
    try {
      bars = await deps.fetchDailyBars(ticker, start, to)
    } catch (e) {
      console.error('daily bars fetch failed:', ticker, String(e))
      return []
    }
    const byDate = new Map<string, bigint>()
    for (const b of bars) {
      const tradeDate: string = b.date
      if (tradeDate >= start && tradeDate <= to && !byDate.has(tradeDate)) byDate.set(tradeDate, b.close)
    }
    return [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([tradeDate, close]) => ({ tradeDate, close }))
  }

  r.get('/runs/:id/orders', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const date = c.req.query('date')
    const rows = await deps.repos.orderRepo.listForRun(id, date)
    return c.json(jsonBig(rows))
  })
  r.get('/runs/:id/fills', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const rows = await deps.repos.fillRepo.listForRun(id)
    return c.json(jsonBig(rows))
  })
  r.get('/runs/:id/notifications', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const rows = await deps.repos.notificationRepo.listForRun(id)
    return c.json(rows)
  })
  r.post('/runs/:id/fills', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    if (id === null || !(await deps.repos.runRepo.get(id))) return c.json({ error: 'not found' }, 404)
    // Type-level cast only: a legacy client's `ticker` key survives at runtime on purpose so old web bundles keep working;
    // manualFill ignores it and stamps the run's ticker (pinned by booking.test.ts and http.test.ts).
    const fill = body as Omit<RawFill, 'ticker'> & { filledOn: string }
    try {
      await manualFill(id, fill, fillBookingDeps(deps))
    } catch (e: any) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    return c.json({ ok: true })
  })

  return r
}