import { addDays, type ISODate } from '@st/calendar'
import { within } from '../market/price-bar-terms'
import type { IbCorrectionRepo, IbCorrectionRow, IbRunRepo, IbRunRow } from './ib/repo-types'
import type { PriceBarRepo, PriceBarStatusRow, PriceSplitRepo, PriceSplitRow, SplitCalendarRepo, SplitCalendarRow } from './repo-types'
import { addTradingDays, answeredBy, isGone, isOpen, recordedBy, sameRatio, tradingDaysBetween } from './split-calendar'
import { normTicker } from './ticker'

// What a held ticker's candles wait for (its explanation), and what only the owner can decide. Nothing here is stored: every
// answer is worked out from the holds, the calendar and the recorded splits when it is asked for.

export type HoldExplanation =
  | { kind: 'calendar'; entryId: number; effectiveOn: ISODate; numerator: number; denominator: number }
  /** `restartedOn`: set only by `holdContext`, for a split the "Start again" exception drops from the explanations. */
  | { kind: 'lagging'; effectiveOn: ISODate; numerator: number; denominator: number; restartedOn?: ISODate }

/** A day counts as in reach when it is one to five trading days after the day the hold kept. */
export const REACH_TRADING_DAYS = 5
const CALENDAR_VALID_TRADING_DAYS = 5
const LAGGING_VALID_TRADING_DAYS = 10
/** After a "Start again" this close before a split's day the refetched candles may have been adjusted twice. */
const RESTART_GUARD_TRADING_DAYS = 3
/** A factor fits a ratio within this many parts per million of it (2%). */
export const WITHIN_PPM = 20_000n
/** Five trading days are at most this many calendar days; a day further off is not walked. */
export const REACH_CALENDAR_DAYS = 14
const DAY_MS = 86_400_000

const calendarGap = (a: ISODate, b: ISODate): number => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS
const byDay = (a: SplitCalendarRow, b: SplitCalendarRow): number => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)

/** Whether `day` is one to five trading days after `kept`, the day a hold kept; five trading days are at most 14 calendar days, so a day further off is not walked. */
export function inReach(kept: ISODate, day: ISODate): boolean {
  if (calendarGap(kept, day) > REACH_CALENDAR_DAYS) return false
  const n = tradingDaysBetween(kept, day)
  return n >= 1 && n <= REACH_TRADING_DAYS
}

export interface HoldFigures {
  through: ISODate | null; factorPpm: number | null; restartedOn: ISODate | null
  entries: readonly SplitCalendarRow[]; splits: readonly PriceSplitRow[]; today: ISODate
}

// Every explanation the figures give, the calendar's first and each kind oldest first, with the last day it holds through. With
// `restartException` off, a provider's split that the "Start again" exception would drop is kept and names the day of the restart.
function candidates(i: HoldFigures, restartException = true): { explanation: HoldExplanation; lastDay: ISODate }[] {
  const { through: kept, factorPpm } = i
  if (kept === null || factorPpm === null || factorPpm <= 0) return []
  const f = BigInt(factorPpm)
  const out: { explanation: HoldExplanation; lastDay: ISODate }[] = []
  // the provider's prices show a split the calendar lists: they came back multiplied by d/n
  for (const e of i.entries.filter(isOpen).sort(byDay)) {
    const { numerator: n, denominator: d } = e
    if (n === null || d === null || !inReach(kept, e.effectiveOn) || recordedBy(e, i.splits) !== null) continue
    if (!within(f * BigInt(n), BigInt(d) * 1_000_000n, WITHIN_PPM)) continue
    out.push({
      explanation: { kind: 'calendar', entryId: e.id, effectiveOn: e.effectiveOn, numerator: n, denominator: d },
      lastDay: addTradingDays(e.effectiveOn, CALENDAR_VALID_TRADING_DAYS),
    })
  }
  // the stored candles are adjusted for a recorded split and the provider's are not yet: they differ by n/d
  const restarted = i.restartedOn
  for (const s of [...i.splits].filter((r) => r.source === 'provider').sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : 1))) {
    if (!inReach(kept, s.effectiveOn) || !within(f * BigInt(s.denominator), BigInt(s.numerator) * 1_000_000n, WITHIN_PPM)) continue
    const dropped = restarted !== null && restarted >= addTradingDays(s.effectiveOn, -RESTART_GUARD_TRADING_DAYS) && restarted < s.effectiveOn
    if (dropped && restartException) continue
    out.push({
      explanation: {
        kind: 'lagging', effectiveOn: s.effectiveOn, numerator: s.numerator, denominator: s.denominator, ...(dropped ? { restartedOn: restarted } : {}),
      },
      lastDay: addTradingDays(s.effectiveOn, LAGGING_VALID_TRADING_DAYS),
    })
  }
  return out
}

/**
 * What a hold waits for today, null when nothing does: `calendar` (an open calendar entry the provider's prices show, until the fifth
 * trading day after its day) or `lagging` (a provider's split whose candles the provider has not followed, until the tenth), each
 * dated after the day the hold kept and within five trading days of it; the calendar's is checked first, the oldest entry first.
 * Null for a hold with no kept day or no factor.
 */
export function holdExplanation(i: HoldFigures): HoldExplanation | null {
  return candidates(i).find((c) => c.lastDay >= i.today)?.explanation ?? null
}

/**
 * The explanation the hold has by its figures, the time limits ignored: what ran out of a hold that has none today; null when none ever applied.
 * The "Start again" exception is off here: a `lagging` split it would drop is the context, with the day of the restart as `restartedOn`.
 */
export const holdContext = (i: HoldFigures): HoldExplanation | null => candidates(i, false)[0]?.explanation ?? null

export type SplitDecision =
  | { kind: 'prices-changed'; ticker: string; since: string; compared: number | null; differed: number | null; factorPpm: number | null; context: HoldExplanation | null; askedAt: number | null }
  | { kind: 'not-seen'; entry: SplitCalendarRow; told: boolean; restartedOn: ISODate | null }
  | { kind: 'ratios-differ'; entry: SplitCalendarRow; recorded: { effectiveOn: ISODate; numerator: number; denominator: number }; told: boolean }
export type EntryState = 'upcoming' | 'recorded' | 'owner' | 'run' | 'waiting' | 'decision' | 'dismissed' | 'gone'

/**
 * Whether the owner was told of a `ratios-differ` item. The two entry items share the entry's one `asked_at`; a mark not later than the
 * record of the provider's split the entry differs from belongs to the `not-seen` item that the record closed (both are whole seconds, so
 * a mark in the record's own second is that item's), so it counts only when it is strictly after that record. A record whose instant is not known (a row built in memory) leaves the mark as the answer.
 */
export function ratiosDifferTold(askedAt: number | null, split: Pick<PriceSplitRow, 'recordedAtMs'>): boolean {
  if (askedAt === null) return false
  return split.recordedAtMs === undefined || askedAt > split.recordedAtMs
}

export interface ExplainRepos {
  /** Absent: no entry is known, so only a recorded split can explain a hold. */
  splitCalendarRepo?: Pick<SplitCalendarRepo, 'listForTicker'>
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
}

/** A held row's explanation today; null for a row that is not held. */
export async function explanationOf(repos: ExplainRepos, row: Pick<PriceBarStatusRow, 'ticker' | 'held' | 'hold' | 'restartedOn'>, today: ISODate): Promise<HoldExplanation | null> {
  if (!row.held) return null
  const [entries, splits] = await Promise.all([repos.splitCalendarRepo?.listForTicker(row.ticker) ?? [], repos.priceSplitRepo.listForTicker(row.ticker)])
  return holdExplanation({ through: row.hold?.through ?? null, factorPpm: row.hold?.factorPpm ?? null, restartedOn: row.restartedOn, entries, splits, today })
}

export interface BoardRepos extends ExplainRepos {
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTickers' | 'listForTicker'>
  priceBarRepo: Pick<PriceBarRepo, 'status'>
  /** The first stored day of the ticker, null when it has none. */
  priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }
  /** The IB runs: an active or paused run on a ticker with an entry answers it by its own correction. */
  ibRunRepo: Pick<IbRunRepo, 'list'>
  ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
}

export interface SplitBoard {
  decisions: SplitDecision[]
  entries: { row: SplitCalendarRow; state: EntryState }[]
  /** The tracked tickers that are held and have an explanation today. */
  explanations: Record<string, HoldExplanation>
}

/** The calendar table lists entries from this many calendar days back (an open decision's entry whatever its age). */
const ENTRIES_BACK_DAYS = 30
/** An entry is not seen until two trading days after its day. */
const NOT_SEEN_AFTER_TRADING_DAYS = 2
/** A "Start again" on or after this many trading days before an entry's day is told with the entry's `not-seen` item. */
const RESTARTED_TRADING_DAYS = 5
/** Ratios that differ by more than this are a decision. */
const RATIOS_PPM = 20_000
const EARLIEST = '1970-01-01' as ISODate
const NY_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const nyDateOf = (ms: number): ISODate => NY_DATE.format(new Date(ms)) as ISODate
const upper = (t: string): string => String(t).trim().toUpperCase()
// a week holds at least two trading days, so an old entry is not walked day by day
const pastTwoTradingDays = (day: ISODate, today: ISODate): boolean =>
  (day < today && calendarGap(day, today) >= 7) || tradingDaysBetween(day, today) >= NOT_SEEN_AFTER_TRADING_DAYS
/** A run's correction answers an entry when it is dated on the entry's day or at most this many trading days after it. */
const RUN_ANSWER_TRADING_DAYS = 3
const answersEntry = (e: Pick<SplitCalendarRow, 'effectiveOn'>, c: Pick<IbCorrectionRow, 'effectiveOn'>): boolean =>
  e.effectiveOn <= c.effectiveOn && calendarGap(e.effectiveOn, c.effectiveOn) <= REACH_CALENDAR_DAYS && tradingDaysBetween(e.effectiveOn, c.effectiveOn) <= RUN_ANSWER_TRADING_DAYS
const KIND_ORDER = { 'prices-changed': 0, 'not-seen': 1, 'ratios-differ': 2 } as const

/**
 * Everything the Settings page shows for the tracked tickers (the candle job's own list): the open decisions (whatever the age of
 * their entries: an undecided item never drops off), the entries dated from 30 days back with their state plus every entry that has an
 * open decision, and each held ticker's explanation. The decisions are the spec's table: a held ticker with no
 * explanation (`prices-changed`); an entry the provider shows nothing of, two trading days past its day (`not-seen`: not answered by a split row nor by a correction on a run,
 * `ask_after` not in the future, the ticker not held, and the app held prices of the ticker, by the day its candle row was made or its
 * oldest stored daily price, before the entry's day); an entry whose ratio differs by more than 2% from the provider's recorded split
 * near it and was not acknowledged (`ratios-differ`). A gone or dismissed entry is ignored by every rule.
 */
export async function loadSplitBoard(deps: { repos: BoardRepos; today: ISODate; tracked: readonly string[] }): Promise<SplitBoard> {
  const { repos, today } = deps
  const tracked = [...new Set(deps.tracked.map(upper))].filter((t) => t !== '')
  const board: SplitBoard = { decisions: [], entries: [], explanations: {} }
  if (tracked.length === 0) return board
  const [all, rows] = await Promise.all([repos.splitCalendarRepo.listForTickers(tracked, EARLIEST), repos.priceBarRepo.status()])
  const rowOf = new Map(rows.map((r) => [r.ticker, r]))
  const listedFrom = addDays(today, -ENTRIES_BACK_DAYS)
  // the split and manual corrections of the active and paused IB runs on a ticker, the runs listed once
  let ibRuns: IbRunRow[] | undefined
  const runAnswers = async (ticker: string): Promise<IbCorrectionRow[]> => {
    ibRuns ??= await repos.ibRunRepo.list()
    const mineRuns = ibRuns.filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === ticker)
    const lists = await Promise.all(mineRuns.map((r) => repos.ibCorrectionRepo.listForRun(r.id)))
    return lists.flat().filter((c) => c.kind === 'split' || c.kind === 'manual')
  }

  for (const ticker of tracked.sort()) {
    const row = rowOf.get(ticker)
    const mine = all.filter((e) => e.ticker === ticker)
    if (mine.length === 0 && !row?.held) continue
    const splits = await repos.priceSplitRepo.listForTicker(ticker)
    const answers = mine.length === 0 ? [] : await runAnswers(ticker)
    const onRun = (e: SplitCalendarRow): boolean => answers.some((c) => answersEntry(e, c))

    const found: SplitDecision[] = []
    if (row?.held) {
      const figures: HoldFigures = { through: row.hold?.through ?? null, factorPpm: row.hold?.factorPpm ?? null, restartedOn: row.restartedOn, entries: mine, splits, today }
      const explanation = holdExplanation(figures)
      if (explanation !== null) board.explanations[ticker] = explanation
      else {
        found.push({
          kind: 'prices-changed', ticker, since: new Date(row.hold?.at ?? 0).toISOString(),
          compared: row.hold?.compared ?? null, differed: row.hold?.differed ?? null, factorPpm: row.hold?.factorPpm ?? null,
          context: holdContext(figures), askedAt: row.askedAt,
        })
      }
    }
    // the day the app first held prices of the ticker, by the first of its two records
    let seenSince: ISODate | null | undefined
    const heldPricesBefore = async (day: ISODate): Promise<boolean> => {
      if (seenSince === undefined) {
        const daily = await repos.priceHistoryRepo.oldestDate(ticker)
        const made = row === undefined ? null : nyDateOf(row.createdAt)
        seenSince = made !== null && (daily === null || made < daily) ? made : (daily as ISODate | null)
      }
      return seenSince !== null && seenSince < day
    }

    const decided = new Set<number>()
    for (const e of mine.filter(isOpen)) {
      const recorded = recordedBy(e, splits)
      if (e.numerator !== null && e.denominator !== null && recorded !== null && e.acknowledgedAt === null
        && !sameRatio({ numerator: e.numerator, denominator: e.denominator }, recorded, RATIOS_PPM)) {
        found.push({
          kind: 'ratios-differ', entry: e, told: ratiosDifferTold(e.askedAt, recorded),
          recorded: { effectiveOn: recorded.effectiveOn, numerator: recorded.numerator, denominator: recorded.denominator },
        })
        decided.add(e.id)
      } else if (pastTwoTradingDays(e.effectiveOn, today) && answeredBy(e, splits) === null && !onRun(e)
        && (e.askAfter === null || e.askAfter <= today) && !row?.held && await heldPricesBefore(e.effectiveOn)) {
        // a ticker started again on or after the fifth trading day before the entry's day was held for the price change this very split
        // brings: the item then says so, as "no price change" would be false
        const restarted = row?.restartedOn ?? null
        found.push({
          kind: 'not-seen', entry: e, told: e.askedAt !== null,
          restartedOn: restarted !== null && restarted >= addTradingDays(e.effectiveOn, -RESTARTED_TRADING_DAYS) ? (restarted as ISODate) : null,
        })
        decided.add(e.id)
      }
    }
    board.decisions.push(...found)

    // the table lists the last 30 days; an entry with an open decision stays on it whatever its age
    for (const e of mine.filter((x) => x.effectiveOn >= listedFrom || decided.has(x.id))) {
      board.entries.push({ row: e, state: entryState(e, splits, decided.has(e.id), onRun(e), today) })
    }
  }
  board.decisions.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  board.entries.sort((a, b) => byDay(a.row, b.row) || (a.row.ticker < b.row.ticker ? -1 : a.row.ticker > b.row.ticker ? 1 : 0))
  return board
}

// The first that holds: gone, dismissed, needs a decision (a ratios-differ item wins over recorded), recorded by a provider's split,
// answered by an owner's row only, answered on an IB run, waiting for the provider (its day is today or past), upcoming.
function entryState(e: SplitCalendarRow, splits: readonly PriceSplitRow[], decision: boolean, onRun: boolean, today: ISODate): EntryState {
  if (isGone(e)) return 'gone'
  if (e.dismissedAt !== null) return 'dismissed'
  if (decision) return 'decision'
  if (recordedBy(e, splits) !== null) return 'recorded'
  if (answeredBy(e, splits) !== null) return 'owner'
  if (onRun) return 'run'
  return e.effectiveOn <= today ? 'waiting' : 'upcoming'
}
