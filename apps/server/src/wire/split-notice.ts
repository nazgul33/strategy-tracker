import { addDays, nextTradingDay, type ISODate } from '@st/calendar'
import { langOf, type LangSource } from '@st/telegram/i18n'
import { renderSplitRecorded, renderSplitRecordedRunsUnknown, type SplitRecordedView } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import type { IbCorrectionRepo, IbCycleRepo } from '../domain/ib/repo-types'
import { differingRatio, splitAnswerOn } from '../domain/ib/splits'
import type { NewPriceSplit, PriceSplitRepo, SplitCalendarRepo } from '../domain/repo-types'
import { near as nearDay } from '../domain/split-calendar'
import { SPLIT_CALENDAR_READ_AT, calendarStale } from '../domain/split-calendar-read'
import type { RecordedContext } from '../market/splits'
import { broadcastNotice, type BroadcastDeps } from './broadcast'
import { todayEt } from './deps'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { tradingDayOf } from '../domain/run-split-hold'
import { SPLIT_HOLD_FROM } from '../domain/run-split-types'
import { createdOnNy } from '../domain/ny-time'
import { splitRunGroups, type HoldRun, type SplitNoticeHoldRepos } from './split-notice-holds'

interface RunLine { id: number; name: string; ticker: string; status: string; pauseCause?: HoldRun['pauseCause']; createdAt?: string }
interface RunLister { list(): Promise<RunLine[]> }
interface Run { id: number; name: string }

export interface SplitNoticeDeps {
  repos: {
    runRepo: RunLister; vrRunRepo: RunLister; ibRunRepo: RunLister; ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
    /** The latest cycle's start day decides whether an IB run assumes the split at all. */
    ibCycleRepo: Pick<IbCycleRepo, 'latest'>
    priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>; notificationRepo: BroadcastDeps<null>['notificationRepo']
    /** Both given: the notice says when the split calendar, read in the last two days, lists no entry near the split's day. */
    splitCalendarRepo?: Pick<SplitCalendarRepo, 'listForTicker'>; settingsRepo?: { getAll(): Promise<Record<string, string>> }
    /**
     * With these, the calendar repository and the settings all given: the notice says which runs wait for an answer or for Resume, and
     * which MR and VR runs answered the split.
     */
    runSplitRepo?: SplitNoticeHoldRepos['runSplitRepo']; splitEventRepo?: SplitNoticeHoldRepos['splitEventRepo']
    priceSplitPendingRepo?: SplitNoticeHoldRepos['priceSplitPendingRepo']; priceHistoryRepo?: SplitNoticeHoldRepos['priceHistoryRepo']
    ibRefPriceRepo?: SplitNoticeHoldRepos['ibRefPriceRepo']
  }
  /** The clock the calendar's last read is aged by; the real time by default. */
  now?: () => Date
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: LangSource
}

/** An owner's split this close to a provider's may be the same split entered a day off. */
const NEAR_TRADING_DAYS = 5
/** The calendar does not reach back further than this: of an older split it says nothing, so the notice makes no claim either. */
const CALENDAR_REACH_DAYS = 120

/** The trading days after the earlier of two days up to and including the later one, counted no further than `limit + 1`. */
function tradingDaysApart(a: ISODate, b: ISODate, limit: number): number {
  const [from, to] = a < b ? [a, b] : [b, a]
  let n = 0
  for (let d = nextTradingDay(from); d <= to && n <= limit; d = nextTradingDay(d)) n++
  return n
}

// The split recorder's `onRecorded`: one system notice per recorded split, naming the active and paused runs on the
// ticker by what the owner can do (`splitRunGroups`). An Infinite Buying run that no split stops assumes this one unless it
// already has an answer for that day. Never rejects.
export function makeSplitNotice(deps: SplitNoticeDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void> {
  const { repos } = deps

  /** The IB runs by their answer for the split day. A run whose corrections cannot be read is listed as assuming. */
  async function ibGroups(runs: Run[], split: NewPriceSplit): Promise<Pick<SplitRecordedView, 'ib' | 'ibAnswered' | 'ibMismatch'>> {
    const groups: Pick<SplitRecordedView, 'ib' | 'ibAnswered' | 'ibMismatch'> = { ib: [], ibAnswered: [], ibMismatch: [] }
    const answers = await Promise.all(runs.map(async (run) => {
      try {
        return splitAnswerOn(await repos.ibCorrectionRepo.listForRun(run.id), split.effectiveOn)
      } catch (e) {
        console.error('[splits] split notice: the corrections of an IB run could not be read:', run.id, normTicker(split.ticker), split.effectiveOn, String(e))
        return null
      }
    }))
    runs.forEach((run, i) => {
      const answer = answers[i] ?? null
      const ratio = differingRatio(answer, split)
      if (answer === null) groups.ib.push(run)
      else if (ratio !== null) groups.ibMismatch.push({ ...run, ...ratio })
      else groups.ibAnswered.push(run)
    })
    return groups
  }

  /** The day of the nearest owner's split within five trading days of the provider's, the earlier one on a tie; null for none or a failed read. */
  async function nearOwnerSplit(split: NewPriceSplit): Promise<ISODate | null> {
    let near: { day: ISODate; apart: number } | null = null
    try {
      for (const row of await repos.priceSplitRepo.listForTicker(split.ticker)) {
        if (row.source !== 'owner' || row.effectiveOn === split.effectiveOn) continue
        const apart = tradingDaysApart(row.effectiveOn, split.effectiveOn, NEAR_TRADING_DAYS)
        if (apart <= NEAR_TRADING_DAYS && (near === null || apart < near.apart)) near = { day: row.effectiveOn, apart }
      }
    } catch (e) {
      console.error('[splits] split notice: the recorded splits could not be read:', normTicker(split.ticker), split.effectiveOn, String(e))
      return null
    }
    return near?.day ?? null
  }

  /**
   * True when the split calendar was read within two days and has no entry of the ticker within three trading days of the split's
   * day, for a split dated not more than 120 days before today; false for an older one (the calendar does not reach it), while it is stale, never read, not given or cannot be read (no claim either way). A gone or dismissed entry counts
   * as an entry here: this departs on purpose from "a gone or dismissed entry is ignored by every rule". The line states a fact to
   * the owner, that the calendar never listed this split, and it would be false for a split the owner dismissed from the calendar
   * or one that was listed and later dropped.
   */
  async function notOnCalendar(split: NewPriceSplit): Promise<boolean> {
    const { splitCalendarRepo, settingsRepo } = repos
    if (!splitCalendarRepo || !settingsRepo) return false
    try {
      const now = deps.now?.() ?? new Date()
      if (split.effectiveOn < addDays(todayEt(now), -CALENDAR_REACH_DAYS)) return false
      if (calendarStale((await settingsRepo.getAll())[SPLIT_CALENDAR_READ_AT], now)) return false
      return !(await splitCalendarRepo.listForTicker(split.ticker)).some((e) => nearDay(e.effectiveOn, split.effectiveOn))
    } catch (e) {
      console.error('[splits] split notice: the split calendar could not be read:', normTicker(split.ticker), split.effectiveOn, String(e))
      return false
    }
  }

  /** An IB run whose latest cycle began after the split's day assumes nothing of it; a cycle that cannot be read keeps the run. */
  async function ibStillAssuming(runs: Run[], split: NewPriceSplit): Promise<Run[]> {
    const dropped = await Promise.all(runs.map(async (run) => {
      try {
        const cycle = await repos.ibCycleRepo.latest(run.id)
        return !cycleAssumes(cycle, split.effectiveOn)
      } catch (e) {
        console.error('[splits] split notice: the cycle of an IB run could not be read:', run.id, normTicker(split.ticker), split.effectiveOn, String(e))
        return false
      }
    }))
    return runs.filter((_, i) => !dropped[i])
  }

  /** What `splitRunGroups` reads; null when one of them is not given. */
  function openSplitReads(): SplitNoticeHoldRepos | null {
    const { splitCalendarRepo, settingsRepo, runSplitRepo, splitEventRepo, priceSplitPendingRepo, priceHistoryRepo, ibRefPriceRepo } = repos
    if (!splitCalendarRepo || !settingsRepo || !runSplitRepo || !splitEventRepo || !priceSplitPendingRepo || !priceHistoryRepo || !ibRefPriceRepo) return null
    const { priceSplitRepo, ibCorrectionRepo, ibCycleRepo } = repos
    return {
      splitCalendarRepo, settingsRepo, runSplitRepo, splitEventRepo, priceSplitPendingRepo, priceHistoryRepo, ibRefPriceRepo, priceSplitRepo,
      ibCorrectionRepo, ibCycleRepo,
    }
  }

  /** True when an MR or VR run on the ticker began before the split's day and yet none is held because the split predates `splitHoldFrom` (or none is stored). False with no hold reads given: nothing was read, so the notice makes no claim. */
  async function predatesHold(runs: RunLine[], split: NewPriceSplit): Promise<boolean> {
    const { settingsRepo } = repos
    if (!settingsRepo || openSplitReads() === null) return false
    const day = tradingDayOf(split.effectiveOn)
    if (!runs.some((r) => (createdOnNy(r.createdAt) ?? '') < day)) return false
    try {
      const stored = (await settingsRepo.getAll())[SPLIT_HOLD_FROM]
      return stored === undefined || stored === '' || day < stored
    } catch (e) {
      console.error('[splits] split notice: splitHoldFrom could not be read:', normTicker(split.ticker), split.effectiveOn, String(e))
      return false
    }
  }

  return async (split, ctx) => {
    if (!ctx.announce) return
    const lang = langOf(deps.lang)
    const { replacedOwner, refreshed, amendedFrom } = ctx
    const ticker = normTicker(split.ticker)
    const head = { ticker, effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, replacedOwner, refreshed, amendedFrom }
    const onTicker = (runs: RunLine[]): RunLine[] =>
      runs.filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === ticker).sort((a, b) => a.id - b.id)
    const named = (runs: RunLine[]): Run[] => runs.map((r) => ({ id: r.id, name: r.name }))
    const of = (strategy: HoldRun['strategy'], runs: RunLine[]): HoldRun[] => onTicker(runs).map((r) => ({ ...r, strategy }))

    let view: SplitRecordedView | null = null
    try {
      const [mr, vr, ib] = await Promise.all([repos.runRepo.list(), repos.vrRunRepo.list(), repos.ibRunRepo.list()])
      // A record that replaced the owner's split has taken its place: there is no second one to point at.
      const near = replacedOwner ? null : await nearOwnerSplit(split)
      const otherOnTicker = [...of('mr', mr), ...of('vr', vr)]
      const runs = [...otherOnTicker, ...of('ib', ib)]
      const { ib: ibRest, ...groups } = await splitRunGroups(openSplitReads(), runs, split, { today: todayEt(deps.now?.() ?? new Date()), lang })
      const ibRuns = await ibStillAssuming(named(ibRest), split)
      const affected = ibRuns.length + groups.held.length + groups.paused.length + groups.answered.length + groups.answerDiffers.length
      const noneAffected = affected === 0 && runs.length > 0
      view = {
        ...head, ...(await ibGroups(ibRuns, split)), ...groups, nearOwnerSplit: near, notOnCalendar: await notOnCalendar(split),
        older: ctx.older, noneAffected, noneNew: noneAffected && (await predatesHold(otherOnTicker, split)),
      }
    } catch (e) {
      // The split is recorded either way (the head says whether the stored prices were refreshed): say that much.
      console.error('[splits] split notice: the runs could not be listed:', ticker, split.effectiveOn, String(e))
    }
    // The renderer is outside the `try`: a failure in it is not "the runs could not be listed".
    const text = view === null
      ? renderSplitRecordedRunsUnknown({ ...head, older: ctx.older }, lang)
      : renderSplitRecorded(view, lang)
    await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo },
      null, text, { kind: 'price-split' },
    )
  }
}
