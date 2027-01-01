import type { ISODate } from '@st/calendar'
import { VR_CYCLE_DAYS, addDays, buyInstructionShares, cycleDue, vrBooks } from '@st/strategies/value-rebalancing'
import { langOf, t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { renderVrBuyInstruction, renderVrCycle } from '@st/telegram/vr'
import { todayEt } from '../domain/ny-time'
import { ordersOutOf } from '../domain/orders-out'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { openSplitFor } from '../domain/split-open'
import { scaleOrders, type TodayAnswer } from '../domain/today-answer'
import { stopForFills } from '../domain/today-fills'
import type { VrRunRow } from '../domain/vr/repo-types'
import { cycleThroughAnswers, vrPauseRun, vrSplitsOf } from '../domain/vr/split-read'
import { ladderOf, toEngineFill } from '../domain/vr/view'
import { fetchClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'
import { closeThrough } from './split-hold-step'
import { DELETED_FILLS, NEEDS_CLOSE, decide, heldText, type Decision } from './vr-day-decide'
import { sendVrNoticeOnce, storedScheduleOf } from './vr-day-notices'
import { waitForReads } from './vr-day-wait'

/** Walks the active VR runs in ascending id; one run never takes the others down, and neither does a failing list. */
export async function processVrRuns(deps: DayDeps, today: ISODate): Promise<{ completed: number; failed: number }> {
  let runs: VrRunRow[]
  try {
    runs = (await deps.repos.vrRunRepo.list()).filter((r) => r.status === 'active')
  } catch (e) {
    console.error('morning VR run list failed:', String(e))
    await notifyDay(deps, null, t('vr-warn-list-error', langOf(deps.digestLang)), 'vr-list-error')
    return { completed: 0, failed: 1 }
  }
  // A claimed screenshot with no read behind it holds every run as "queued" and is never asked about: open again, it is a question the walk sees and the reminder asks.
  await requeueStrandedClaims(deps)
  // A pinned front row (re-opened or never claimed) is claimed and its read queued, so the wait below sees it in flight.
  await takeInPinnedFronts(deps)
  await waitForReads(deps, runs, today)
  let completed = 0
  let failed = 0
  const seen: Seen = { parked: false }
  for (const run of runs) {
    if ((await processVrRun(deps, run, today, seen)) === 'completed') completed++
    else failed++
  }
  // Once, after the runs: a run held by a parked question tells the owner the question is still open.
  if (seen.parked && deps.remindParked) {
    try {
      await deps.remindParked()
    } catch (e) {
      console.error('morning VR run: reminding about a parked question failed:', String(e))
    }
  }
  return { completed, failed }
}

async function requeueStrandedClaims(deps: DayDeps): Promise<void> {
  if (!deps.requeueStranded) return
  try {
    await deps.requeueStranded()
  } catch (e) {
    console.error('morning VR run: re-queueing the stranded screenshots failed:', String(e))
  }
}

async function takeInPinnedFronts(deps: DayDeps): Promise<void> {
  if (!deps.takeInPinned) return
  try {
    await deps.takeInPinned()
  } catch (e) {
    console.error('morning VR run: taking in the pinned screenshots failed:', String(e))
  }
}

/** What the walk learned that the end of the morning needs: some run was held by a question that is still parked. */
type Seen = { parked: boolean }

export async function processVrRun(deps: DayDeps, listed: VrRunRow, today: ISODate, seen?: Seen): Promise<'completed' | 'failed'> {
  try {
    // A ladder that a split stop kept back goes out on its own rules.
    if (await sendWaitingLadder(deps, listed, today)) return 'completed'
    const fetched = await fetchClose(deps, listed.ticker, today)
    // Reads and writes only, inside the lock; sends happen outside it (the lock is not reentrant).
    // The run is read again here: a pause or a settings change since the list is honoured.
    const step = await withRunLock(listed.id, async () => {
      const run = await deps.repos.vrRunRepo.get(listed.id)
      if (!run || run.status !== 'active') return null
      return { run, outcome: await decide(deps.repos, run, today, fetched, (deps.now ?? (() => new Date()))()) }
    })
    if (!step) return 'completed'
    const { run, outcome } = step
    if (outcome === DELETED_FILLS) {
      const lang = langOf(deps.digestLang)
      const text = `${t('vr-run-line', lang, { id: run.id, ticker: run.ticker })}\n${renderTodayAnswer({ kind: 'none', why: 'deleted-fills' }, lang)}`
      await sendVrNoticeOnce(deps, run.id, today, 'vr-held', text)
      return 'completed'
    }
    if (outcome !== null && typeof outcome === 'object' && outcome.kind === 'vr-held') {
      if (seen && outcome.question) seen.parked = true
      await sendVrNoticeOnce(deps, run.id, today, 'vr-held', heldText(outcome, run, langOf(deps.digestLang)))
      return 'completed'
    }
    if (outcome === NEEDS_CLOSE) {
      await notifyDay(deps, run.id, t('vr-warn-data-error', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'data-error')
      return 'failed'
    }
    if (!fetched) console.log('morning VR run: close missing or stale, nothing due:', { runId: run.id, ticker: run.ticker })
    // The buy instruction is sent again on every run of the pipeline that day, as MR re-notifies a planned run. A cycle's message is sent
    // until a copy of it is recorded.
    if (outcome) await sendVrOrder(deps, run, outcome)
    return 'completed'
  } catch (e) {
    console.error('morning VR run failed:', { runId: listed.id, ticker: listed.ticker }, String(e))
    await notifyDay(deps, listed.id, t('vr-warn-run-error', langOf(deps.digestLang), { id: listed.id, ticker: listed.ticker }), 'run-error')
    return 'failed'
  }
}

/**
 * The message of a decision: the buy instruction, or the cycle's (the cycle row read through the answers created after it, its ladder from the
 * stored row and the answers). The close is the decision's, in the terms of the books. `same`: the cycle's message begins by saying that
 * nothing changed.
 */
export function renderVrCycleMessage(d: Decision, run: VrRunRow, lang: Lang, same = false) {
  const fetched = d.close
  if (d.kind === 'vr-buy') {
    return renderVrBuyInstruction({
      runId: run.id, name: run.name, ticker: run.ticker, shares: buyInstructionShares(d.targetCents, fetched.close),
      targetCents: d.targetCents, lastClose: fetched.close, lastCloseDate: fetched.closeDate,
    }, lang)
  }
  const c = cycleThroughAnswers(d.cycle, d.answers)
  // A cycle opened with shares but a run that holds none now has no ladder to show: the instruction stands in.
  const holds = c.openShares > 0 && d.books.shares > 0
  const ladder = holds ? ladderOf(d.cycle, d.books.shares, d.fills, d.answers) : { buy: [], sell: [] }
  const chunks = renderVrCycle({
    runId: run.id, name: run.name, ticker: run.ticker, seq: c.seq, startDate: c.startDate, endDate: addDays(c.scheduledStart, VR_CYCLE_DAYS - 1),
    lastClose: fetched.close, lastCloseDate: fetched.closeDate,
    vCents: c.vCents, bandMinCents: c.bandMinCents, bandMaxCents: c.bandMaxCents, shares: c.openShares, poolCents: c.openPoolCents, budgetCents: c.buyBudgetCents,
    depositCents: c.depositCents, vKept: c.vKept, schedule: d.schedule, buy: ladder.buy, sell: ladder.sell,
    instruction: holds ? null : { shares: buyInstructionShares(c.vCents, fetched.close), targetCents: c.vCents }, same,
  }, lang)
  return { record: chunks.join('\n'), send: chunks }
}

/**
 * Sends the run's orders: a cycle's message, once per cycle unless `force`, or the buy instruction. Once a copy is recorded no ladder of the
 * run waits any more; a send that recorded nothing leaves the mark, so a later job tries again.
 */
export async function sendVrOrder(deps: DayDeps, run: VrRunRow, d: Decision, o: { same?: boolean; force?: boolean } = {}): Promise<void> {
  const text = renderVrCycleMessage(d, run, langOf(deps.digestLang), o.same)
  const recorded = d.kind === 'vr-cycle'
    ? await sendVrNoticeOnce(deps, run.id, d.cycle.startDate, 'vr-cycle', text, o.force)
    : (await notifyDay(deps, run.id, text, d.kind)).recorded > 0
  if (!recorded) return
  for (const e of await deps.repos.splitEventRepo.listForRun(run.id)) {
    if (e.ordersWait) await deps.repos.splitEventRepo.setOrdersWait(run.id, e.effectiveOn, false)
  }
}

/** Marks the run's newest event: no ladder could go out, and a later job or the recorder's step is to send it. Answers `answer`. */
export async function ladderMustWait(repos: DayRepoSurface, runId: number, answer: TodayAnswer): Promise<TodayAnswer> {
  const newest = (await repos.splitEventRepo.listForRun(runId)).at(-1)
  if (newest) await repos.splitEventRepo.setOrdersWait(runId, newest.effectiveOn, true)
  return answer
}

/** The answer to the split closed last today, when an answer closed it: the orders at the broker are from before it. */
async function answeredToday(repos: DayRepoSurface, runId: number, today: ISODate): Promise<RunSplitAnswerRow | undefined> {
  const closed = (await repos.splitEventRepo.listForRun(runId))
    .filter((e) => e.closedAt !== null && todayEt(new Date(e.closedAt * 1000)) === today)
    .sort((a, b) => a.closedAt! - b.closedAt!).at(-1)
  if (closed?.closedBy !== 'answered') return undefined
  return (await repos.runSplitRepo.listForRun(runId)).find((a) => near(a.effectiveOn, closed.effectiveOn))
}

/**
 * Sends the ladder of the current cycle again, for an active run in mid-cycle that a split stopped. Nothing goes out, and the newest event is
 * marked, while the books miss a fill (`stopForFills`; not after a "no split" of today, which leaves the old orders standing), while a split of
 * the ticker is pending, or with no close. Takes the run lock, so call it outside one.
 */
export async function sendVrLadderAgain(deps: DayDeps, run: VrRunRow, today: ISODate): Promise<TodayAnswer> {
  const { repos } = deps
  const answer = await answeredToday(repos, run.id, today)
  const same = answer?.kind === 'none'
  const wait = (a: TodayAnswer) => ladderMustWait(repos, run.id, a)
  if (!same) {
    const { stop, fills } = await stopForFills(repos, vrPauseRun(run), today)
    if (stop === 'deleted-fills') return wait({ kind: 'none', why: 'deleted-fills' })
    if (stop === 'fill') {
      const ratio = answer?.numerator && answer.denominator ? { numerator: answer.numerator, denominator: answer.denominator } : null
      const voided = scaleOrders(await ordersOutOf(repos, vrPauseRun(run), today, answer?.id), ratio)
      return wait({ kind: 'fill', fills, voided, numerator: ratio?.numerator ?? null, denominator: ratio?.denominator ?? null })
    }
  }
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return wait({ kind: 'none', why: 'prices-pending' })
  const fetched = await fetchClose(deps, run.ticker, today)
  if (!fetched) return wait({ kind: 'none', why: 'no-close' })
  // Read under the lock and after the close fetch, which can itself record a split.
  const decision = await withRunLock(run.id, async (): Promise<Decision | null> => {
    if ((await repos.vrRunRepo.get(run.id))?.status !== 'active') return null
    const read = await openSplitFor(repos, vrPauseRun(run), today)
    const cycle = await repos.vrCycleRepo.latest(run.id)
    if (read.open !== null || !cycle || cycleDue(cycle.scheduledStart, today)) return null
    const [fills, moves] = await Promise.all([repos.vrFillRepo.listForRun(run.id), repos.vrCashRepo.listForRun(run.id)])
    return {
      kind: 'vr-cycle', cycle, fills, answers: read.answers, books: vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(read.answers)),
      close: closeThrough(fetched, read, today), schedule: await storedScheduleOf(repos, cycle),
    }
  })
  if (decision === null) return { kind: 'none', why: 'inactive' }
  await sendVrOrder(deps, run, decision, { same, force: true })
  return { kind: 'sent', same }
}

/** The morning's part: an active run in mid-cycle whose newest event keeps a ladder back. True when the run was that, sent or not. */
export async function sendWaitingLadder(deps: DayDeps, run: VrRunRow, today: ISODate): Promise<boolean> {
  if (!(await deps.repos.splitEventRepo.listForRun(run.id)).at(-1)?.ordersWait) return false
  const cycle = await deps.repos.vrCycleRepo.latest(run.id)
  if (!cycle || cycleDue(cycle.scheduledStart, today)) return false
  await sendVrLadderAgain(deps, run, today)
  return true
}
