import type { ISODate } from '@st/calendar'
import { VR_CYCLE_DAYS, addDays, buyInstructionShares, cycleDue, vrBooks } from '@st/strategies/value-rebalancing'
import { langOf, t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { renderVrBuyInstruction, renderVrCycle } from '@st/telegram/vr'
import type { DayRepoSurface } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import { openSplitFor } from '../domain/split-open'
import type { TodayAnswer } from '../domain/today-answer'
import { fillRuleAnswer, splitClosedToday } from '../domain/today-fills'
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
      const text = `${t('vr-run-line', lang, { id: run.id, ticker: run.ticker })}\n${renderTodayAnswer({ kind: 'none', why: 'deleted-fills' }, lang, run.ticker)}`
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
 * run waits any more. False when none was recorded; it throws only before that.
 */
export async function sendVrOrder(deps: DayDeps, run: VrRunRow, d: Decision, o: { same?: boolean; force?: boolean } = {}): Promise<boolean> {
  const text = renderVrCycleMessage(d, run, langOf(deps.digestLang), o.same)
  const recorded = d.kind === 'vr-cycle'
    ? await sendVrNoticeOnce(deps, run.id, d.cycle.startDate, 'vr-cycle', text, o.force)
    : (await notifyDay(deps, run.id, text, d.kind)).recorded > 0
  if (recorded) await clearLadderWaiting(deps.repos, run.id).catch((e) => console.error('vr: clearing the ladder mark failed:', { runId: run.id }, String(e)))
  return recorded
}

/** Whether a split stop keeps a ladder of the run back: any of its events carries the mark. */
export const ladderWaits = async (repos: { splitEventRepo: Pick<DayRepoSurface['splitEventRepo'], 'listForRun'> }, runId: number): Promise<boolean> => (
  (await repos.splitEventRepo.listForRun(runId)).some((e) => e.ordersWait)
)

async function clearLadderWaiting(repos: DayRepoSurface, runId: number): Promise<void> {
  for (const e of await repos.splitEventRepo.listForRun(runId)) {
    if (e.ordersWait) await repos.splitEventRepo.setOrdersWait(runId, e.effectiveOn, false)
  }
}

/** Marks the run's newest event: no ladder could go out, and a later job or the recorder's step is to send it. False with no event to mark. */
export async function markLadderWaiting(repos: DayRepoSurface, runId: number): Promise<boolean> {
  const newest = (await repos.splitEventRepo.listForRun(runId)).at(-1)
  if (newest) await repos.splitEventRepo.setOrdersWait(runId, newest.effectiveOn, true)
  return newest !== undefined
}

/**
 * The fill rule for a new list after a split answer or a Resume. `stop` is the reply when the books miss a fill (`fillRuleAnswer`). `same`: a
 * "no split" closed the split today, so the orders he has stand and no fill stops. While a ladder is owed since an answer of today, what he may
 * have is the ladder from before that answer.
 */
export async function fillStop(repos: DayRepoSurface, run: VrRunRow, today: ISODate): Promise<{ same: boolean; stop: TodayAnswer | null }> {
  const answer = (await splitClosedToday(repos, run.id, today))?.answer
  if (answer?.kind === 'none') return { same: true, stop: null }
  const followed = (await ladderWaits(repos, run.id)) ? answer : undefined
  return { same: false, stop: await fillRuleAnswer(repos, vrPauseRun(run), today, followed) }
}

const ALREADY_OUT: TodayAnswer = { kind: 'none', why: 'already-out' }

/**
 * Sends the ladder of the current cycle again, for an active run in mid-cycle that a split stopped, one copy whoever asks. `waited`: the
 * caller found the mark standing. The mark is the claim: taken under the run lock before the send and put back when no copy was recorded, so
 * a caller that finds its mark gone neither sends nor marks. Nothing goes out, and the run is marked, while the books miss a fill
 * (`fillStop`), while a split of the ticker is pending, or with no close; a run with no event cannot be marked, and what it answers then is
 * `unmarked`'s, or `failed` after a send that recorded no copy. Takes the run lock, so call it outside one.
 */
export async function sendVrLadderAgain(deps: DayDeps, run: VrRunRow, today: ISODate, waited: boolean): Promise<TodayAnswer> {
  const { repos } = deps
  const taken = async () => waited && !(await ladderWaits(repos, run.id))
  const keepBack = async (why: TodayAnswer): Promise<TodayAnswer> => (
    (await markLadderWaiting(repos, run.id)) || (why.kind === 'none' && why.why === 'failed') ? why : unmarked(repos, run.id, why)
  )
  const wait = (why: TodayAnswer) => withRunLock(run.id, async () => ((await taken()) ? ALREADY_OUT : keepBack(why)))
  const { same, stop } = await fillStop(repos, run, today)
  if (stop) return wait(stop)
  if ((await repos.priceSplitPendingRepo.list(run.ticker)).length > 0) return wait({ kind: 'none', why: 'prices-pending' })
  const fetched = await fetchClose(deps, run.ticker, today)
  if (!fetched) return wait({ kind: 'none', why: 'no-close' })
  // Read under the lock and after the close fetch, which can itself record a split.
  const claimed = await withRunLock(run.id, async () => {
    const none = (why: 'inactive' | 'split-open' | 'step-due'): TodayAnswer => ({ kind: 'none', why })
    if ((await repos.vrRunRepo.get(run.id))?.status !== 'active') return none('inactive')
    const read = await openSplitFor(repos, vrPauseRun(run), today)
    if (read.open !== null) return none('split-open')
    const cycle = await repos.vrCycleRepo.latest(run.id)
    // The cycle step sends its own ladder.
    if (!cycle || cycleDue(cycle.scheduledStart, today)) return none('step-due')
    if (await taken()) return ALREADY_OUT
    const [fills, moves] = await Promise.all([repos.vrFillRepo.listForRun(run.id), repos.vrCashRepo.listForRun(run.id)])
    const decision: Extract<Decision, { kind: 'vr-cycle' }> = {
      kind: 'vr-cycle', cycle, fills, answers: read.answers, books: vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(read.answers)),
      close: closeThrough(fetched, read, today), schedule: await storedScheduleOf(repos, cycle),
    }
    await clearLadderWaiting(repos, run.id)
    return decision
  })
  if (claimed.kind !== 'vr-cycle') return claimed
  try {
    if (await sendVrOrder(deps, run, claimed, { same, force: true })) return { kind: 'sent', same }
  } catch (e) {
    console.error('vr ladder send failed:', { runId: run.id }, String(e))
  }
  return withRunLock(run.id, () => keepBack({ kind: 'none', why: 'failed' }))
}

/**
 * The reply for a ladder kept back in mid-cycle with no event to mark, so that no later job is owed it. The morning run still sends a run that
 * holds no shares its buy instruction, and a cycle with no recorded message that message: there the reason stands, and with no message of the
 * cycle no order of it can be void. Else nothing sends this cycle's ladder again.
 */
async function unmarked(repos: DayRepoSurface, runId: number, why: TodayAnswer): Promise<TodayAnswer> {
  const cycle = (await repos.vrCycleRepo.latest(runId))!
  if (!(await repos.vrDayNoticeRepo.has(runId, cycle.startDate, 'vr-cycle'))) return why.kind === 'fill' ? { ...why, voided: [] } : why
  const [fills, moves, answers] = await Promise.all([repos.vrFillRepo.listForRun(runId), repos.vrCashRepo.listForRun(runId), repos.runSplitRepo.listForRun(runId)])
  return vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers)).shares <= 0 ? why : { kind: 'none', why: 'ladder-stands' }
}

/** The morning's part: an active run in mid-cycle with a ladder kept back. True when the run was that, sent or not. */
export async function sendWaitingLadder(deps: DayDeps, run: VrRunRow, today: ISODate): Promise<boolean> {
  if (!(await ladderWaits(deps.repos, run.id))) return false
  const cycle = await deps.repos.vrCycleRepo.latest(run.id)
  if (!cycle || cycleDue(cycle.scheduledStart, today)) return false
  await sendVrLadderAgain(deps, run, today, true)
  return true
}
