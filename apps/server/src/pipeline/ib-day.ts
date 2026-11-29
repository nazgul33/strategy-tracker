import { isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { renderIbOrders, renderIbSkipped, renderIbSplitHold } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { ensureCycle } from '../domain/ib/cycles'
import { logRow, ordersViewOf } from '../domain/ib/day-log'
import type { IbRefPriceRow, IbRunRow } from '../domain/ib/repo-types'
import { closeOn, splitSuspected } from '../domain/ib/split-check'
import { assumedSplitViews } from '../domain/ib/splits'
import { planView } from '../domain/ib/view'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { fetchClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

type Counts = { sent: number; paused: number; skipped: number; failed: number }
export type IbMorningResult = 'closed' | Counts
type Outcome = keyof Counts | 'nothing'

/**
 * The 04:30 job (and its 05:00, 06:00 and 07:00 retries): the day's orders of every active IB run, sent once, with a daily log row.
 * Every pass first asks the provider about each active run's ticker, so a split reported this morning is recorded before any run is planned.
 * `last` is the 07:00 pass: a run still without its last close, or still waiting to be settled, then gets a skipped day.
 */
export async function runIbMorning(deps: DayDeps, opts: { last: boolean }): Promise<IbMorningResult> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'closed'
  const counts: Counts = { sent: 0, paused: 0, skipped: 0, failed: 0 }
  let runs: IbRunRow[]
  try {
    runs = (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
  } catch (e) {
    console.error('ib morning run list failed:', String(e))
    await notifyDay(deps, null, t('ib-warn-list-error', deps.digestLang), 'ib-list-error')
    return { ...counts, failed: 1 }
  }
  await askForSplits(deps, runs, today)
  for (const run of runs) {
    const outcome = await processRun(deps, run, today, opts.last)
    if (outcome !== 'nothing') counts[outcome]++
  }
  return counts
}

/**
 * One last-close request per distinct ticker of the active runs: `fetchClose` hands the splits the answer reports to the recorder.
 * It never throws, and its result is not used here: a run still without its last close asks again in its own turn.
 */
async function askForSplits(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate): Promise<void> {
  const tickers = new Set(runs.filter((r) => r.status === 'active').map((r) => r.ticker))
  for (const ticker of tickers) await fetchClose(deps, ticker, today)
}

async function processRun(deps: DayDeps, run: IbRunRow, today: ISODate, final: boolean): Promise<Outcome> {
  try {
    return await planRun(deps, run, today, final)
  } catch (e) {
    console.error('ib morning run failed:', { runId: run.id, ticker: run.ticker }, String(e))
    await notifyDay(deps, run.id, t('ib-warn-run-error', deps.digestLang, { id: run.id, ticker: run.ticker }), 'run-error')
    return 'failed'
  }
}

async function planRun(deps: DayDeps, listed: IbRunRow, today: ISODate, final: boolean): Promise<Outcome> {
  const { repos } = deps
  if (await repos.ibDayLogRepo.latestForDate(listed.id, today, ['morning'])) return 'nothing'
  if (listed.status === 'paused') return pausedDay(repos, listed.id, today)

  const prev = prevTradingDay(today)
  const prev2 = prevTradingDay(prev)
  let closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  if (closeOn(closes, prev) === null) {
    await fetchClose(deps, listed.ticker, today)
    closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  }
  const lastClose = closeOn(closes, prev)

  const corrections = await repos.ibCorrectionRepo.listForRun(listed.id)
  const recorded = await repos.priceSplitRepo.listForTicker(listed.ticker)
  if (splitSuspected({ closes, corrections, recorded, prev, prev2, last: final })) {
    const run = await pauseForSplit(repos, listed.id, today)
    if (!run) return 'nothing'
    const view = { runId: run.id, name: run.name, ticker: run.ticker, prevDate: prev2, prevClose: closeOn(closes, prev2), lastDate: prev, lastClose }
    await notifyDay(deps, run.id, renderIbSplitHold(view, deps.digestLang), 'ib-split')
    return 'paused'
  }
  if (lastClose === null) {
    if (!final) {
      console.log('ib morning: last close missing, will retry:', { runId: listed.id, ticker: listed.ticker })
      return 'failed'
    }
    return skippedDay(deps, listed.id, today, 'no-data')
  }

  const ref = await referencePrice(deps, listed.ticker, today, lastClose)
  const step = await withRunLock(listed.id, async () => {
    const run = await repos.ibRunRepo.get(listed.id)
    if (!run || run.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(run.id, today, ['morning'])) return null
    const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
    const plan = planView({ run, cycle, morning, storedRef: ref, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle) })
    if (plan.blocked === 'paused') {
      if (!(await repos.ibDayLogRepo.latestForDate(run.id, today, ['paused']))) await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
      return { outcome: 'paused' as const }
    }
    if (plan.blocked !== null) return { outcome: 'skipped' as const, reason: plan.blocked === 'no-close' ? ('no-data' as const) : plan.blocked }
    const chunks = renderIbOrders(ordersViewOf(run, cycle, plan), deps.digestLang)
    await repos.ibDayLogRepo.insert(logRow('morning', run.id, cycle.seq, plan))
    return { outcome: 'sent' as const, run, chunks }
  })
  if (!step) return 'nothing'
  if (step.outcome === 'sent') {
    await notifyDay(deps, step.run.id, { record: step.chunks.join('\n'), send: step.chunks }, 'ib-orders')
    return 'sent'
  }
  if (step.outcome === 'paused') return 'paused'
  // The owner may still answer the assumed split this morning, so only the last pass gives the day up.
  if (step.reason === 'unsettled' && !final) {
    console.log('ib morning: waiting to be settled, will retry:', { runId: listed.id, ticker: listed.ticker })
    return 'failed'
  }
  return skippedDay(deps, listed.id, today, step.reason)
}

/** One `paused` row per run and day, for a run the owner paused or that a hold covers. */
function pausedDay(repos: DayRepoSurface, id: number, today: ISODate): Promise<Outcome> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'paused') return 'nothing'
    if (!(await repos.ibDayLogRepo.latestForDate(id, today, ['paused']))) await logPaused(repos, run, today)
    return 'paused'
  })
}

async function logPaused(repos: DayRepoSurface, run: IbRunRow, today: ISODate): Promise<void> {
  const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
  const plan = planView({ run, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle) })
  await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
}

/** Pauses the run for a suspected split: status, an open hold from today and a paused log row. Null when the run is not active any more. */
function pauseForSplit(repos: DayRepoSurface, id: number, today: ISODate): Promise<IbRunRow | null> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'active') return null
    await repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: null, reason: 'split-suspected' })
    await logPaused(repos, { ...run, status: 'paused', holdReason: 'split-suspected' }, today)
    return run
  })
}

/** A day with no orders: one skipped log row, a hold for today only when the data is missing, and a message. */
async function skippedDay(deps: DayDeps, id: number, today: ISODate, reason: 'no-data' | 'no-funds' | 'unsettled'): Promise<Outcome> {
  const { repos } = deps
  const run = await withRunLock(id, async () => {
    const fresh = await repos.ibRunRepo.get(id)
    if (!fresh || fresh.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['skipped'])) return null
    const { parts, cycle, morning, waiting } = await ensureCycle(fresh, repos, today)
    const plan = planView({ run: fresh, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle) })
    if (reason === 'no-data') await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: nextTradingDay(today), reason: 'no-data' })
    await repos.ibDayLogRepo.insert(logRow('skipped', id, cycle.seq, plan))
    return fresh
  })
  if (!run) return 'nothing'
  await notifyDay(deps, id, renderIbSkipped({ runId: id, name: run.name, ticker: run.ticker, date: today, reason }, deps.digestLang), 'ib-skipped')
  return 'skipped'
}

/** The stored reference price of the ticker and day, or the one stored now: the pre-market price, else the last close. */
async function referencePrice(deps: DayDeps, ticker: string, today: ISODate, lastClose: bigint): Promise<IbRefPriceRow> {
  const stored = await deps.repos.ibRefPriceRepo.get(ticker, today)
  if (stored) return stored
  let price: bigint | null = null
  try {
    const fetched = (await deps.fetchPreMarketPrice?.(ticker, today)) ?? null
    price = fetched !== null && fetched > 0n ? fetched : null
  } catch (e) {
    console.error('pre-market price fetch failed:', ticker, String(e))
  }
  return deps.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: today, price: price ?? lastClose, source: price === null ? 'last-close' : 'premarket' })
}
