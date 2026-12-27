import { isTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import type { CloseBar, SplitEvent } from '@st/market-data'
import { langOf, t } from '@st/telegram/i18n'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

export interface CheckedClose { close: bigint; closeDate: ISODate }

// False while a split the answer reported, or one pending for the ticker, is not recorded; an answer with no split goes to the recorder too.
// Without a recorder the splits are not looked at.
async function splitsRecorded(deps: DayDeps, ticker: string, splits: SplitEvent[]): Promise<boolean> {
  if (!deps.recordSplits) return true
  try {
    if ((await deps.recordSplits(ticker, splits)).pending === 0) return true
    console.error('reported split not recorded, the close counts as missing:', ticker)
  } catch (e) {
    console.error('split recorder failed, the close counts as missing:', ticker, String(e))
  }
  return false
}

// With no answer to hand the recorder, the stored pending rows say it; rows that cannot be read count as one, as a failed recorder does.
async function storedSplitPending(deps: DayDeps, ticker: string): Promise<boolean> {
  try {
    return (await deps.repos.priceSplitPendingRepo.list(ticker)).length > 0
  } catch (e) {
    console.error('pending splits could not be read, the close counts as waiting for a split:', ticker, String(e))
    return true
  }
}

/** `splitsPending`: a reported split is not recorded (the answer's could not be, or, with no answer, one is stored as pending), so the stored prices are not on the provider's basis yet. */
export interface CloseOutcome { checked: CheckedClose | null; splitsPending: boolean }

/**
 * The last close of a ticker once it passed the freshness check and was stored; `checked` is null when it is missing, dated other
 * than `expected` (the previous trading day by default), or came with a split that could not be recorded (`splitsPending`, which a failed
 * fetch of a ticker with a stored pending split answers too).
 * Says nothing to the owner: the caller decides what a missing close means for its strategy. Never throws: a failing fetch is logged and
 * answers a missing close, a failing store is logged and the close still counts.
 */
export async function fetchCloseOutcome(
  deps: DayDeps,
  ticker: string,
  today: ISODate,
  expected: ISODate = prevTradingDay(today),
): Promise<CloseOutcome> {
  // fetch + sanity close
  let close: bigint
  let closeDate: ISODate
  let high: bigint | null | undefined
  let splits: SplitEvent[]
  let bars: CloseBar[]
  try {
    const res = await deps.fetchLastClose(ticker)
    close = res.close
    closeDate = res.date
    high = res.high
    splits = res.splits ?? []
    bars = res.bars ?? []
  } catch (e) {
    console.error('last close fetch failed:', ticker, String(e))
    return { checked: null, splitsPending: await storedSplitPending(deps, ticker) }
  }

  // A reported split is recorded, with its refresh of the stored prices, before this close is stored or used. While
  // it cannot be, the close counts as missing: it is on a basis the stored prices are not on yet.
  if (!(await splitsRecorded(deps, ticker, splits))) return { checked: null, splitsPending: true }

  // The finished trading days of the answer that are not stored yet are inserted (never updated), whatever the newest close's date is.
  const missing = bars.filter((b) => b.date < expected && isTradingDay(b.date))
  if (missing.length > 0 && deps.persistMissingCloses) {
    try {
      await deps.persistMissingCloses(ticker, missing)
    } catch (e) {
      console.error('close backfill failed:', ticker, String(e))
    }
  }
  if (closeDate !== expected) return { checked: null, splitsPending: false }

  // collect history once the close passed the sanity check above; a failed
  // backfill must not break the digest (fire-and-warn). Independent of run
  // state, so it stays outside the run lock.
  if (deps.persistClose) {
    try {
      await deps.persistClose(ticker, closeDate, close, high)
    } catch (e) {
      console.error('price history persist failed:', ticker, String(e))
    }
  }
  return { checked: { close, closeDate }, splitsPending: false }
}

/** `fetchCloseOutcome`'s close alone: null whatever the reason it is missing. */
export async function fetchClose(
  deps: DayDeps,
  ticker: string,
  today: ISODate,
  expected: ISODate = prevTradingDay(today),
): Promise<CheckedClose | null> {
  return (await fetchCloseOutcome(deps, ticker, today, expected)).checked
}

/** The last close of a mean-reversion run's ticker, or null after the data-error warning went out (the run counts as failed). */
export async function fetchCheckedClose(
  deps: DayDeps,
  run: { id: number; ticker: string },
  today: ISODate,
): Promise<CheckedClose | null> {
  const checked = await fetchClose(deps, run.ticker, today)
  if (!checked) await notifyDay(deps, run.id, t('warn-data-error', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'data-error')
  return checked
}
