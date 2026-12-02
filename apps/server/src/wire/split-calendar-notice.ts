import type { ISODate } from '@st/calendar'
import { t } from '@st/telegram/i18n'
import { runList } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import { simBarTickers } from '../domain/bar-tickers'
import { isGone, isOpen } from '../domain/split-calendar'
import type { SplitCalendarRow } from '../domain/repo-types'
import type { DayDeps } from '../pipeline/day'
import { tickerList } from '../pipeline/price-bars'
import { broadcastNotice } from './broadcast'

interface RunLine { id: number; name: string; ticker: string; status: string }
interface Runs {
  byTicker: Map<string, { id: number; name: string }[]>
  /** The tickers of the active Infinite Buying runs: the runs whose orders a split can hold back. */
  activeIb: Set<string>
}

// every day, whatever a gone entry's day: the table holds a few hundred rows at most
const EARLIEST = '1970-01-01' as ISODate

/** The active and paused runs of the three strategies by ticker, mean reversion first, then VR, then IB, and the tickers of the active IB runs; null when a list cannot be read. */
async function runsByTicker(deps: DayDeps): Promise<Runs | null> {
  try {
    const { runRepo, vrRunRepo, ibRunRepo } = deps.repos
    const lists: RunLine[][] = []
    for (const repo of [runRepo, vrRunRepo, ibRunRepo]) lists.push(await repo.list())
    const out: Runs = { byTicker: new Map(), activeIb: new Set() }
    for (const r of lists.flat()) {
      if (r.status !== 'active' && r.status !== 'paused') continue
      const ticker = normTicker(r.ticker)
      out.byTicker.set(ticker, [...(out.byTicker.get(ticker) ?? []), { id: r.id, name: r.name }])
    }
    for (const r of lists[2]!) if (r.status === 'active') out.activeIb.add(normTicker(r.ticker))
    return out
  } catch (e) {
    console.error('[split-calendar] the runs could not be listed:', String(e))
    return null
  }
}

// The runs on a ticker as the split notice lists them; nothing when they could not be read (no claim either way).
function runsText(runs: Runs | null, ticker: string, lang: DayDeps['digestLang']): string {
  if (runs === null) return ''
  const on = runs.byTicker.get(normTicker(ticker)) ?? []
  return on.length > 0 ? t('calendar-runs', lang, { list: runList(on) }) : t('calendar-no-run', lang)
}

// The gone message; with an active Infinite Buying run on the ticker it adds what to do if that run's orders waited for the split.
function goneText(row: SplitCalendarRow, runs: Runs | null, lang: DayDeps['digestLang']): string {
  const text = t('calendar-split-gone', lang, { ticker: row.ticker, date: row.effectiveOn })
  return runs?.activeIb.has(normTicker(row.ticker)) ? `${text} ${t('calendar-gone-orders', lang)}` : text
}

function upcomingText(row: SplitCalendarRow, runs: Runs | null, lang: DayDeps['digestLang']): string {
  const runText = runsText(runs, row.ticker, lang)
  const text = row.numerator !== null && row.denominator !== null
    ? t('calendar-split', lang, { ticker: row.ticker, numerator: row.numerator, denominator: row.denominator, date: row.effectiveOn, runs: runText })
    : t('calendar-split-unread', lang, { ticker: row.ticker, date: row.effectiveOn, text: row.ratioText, runs: runText })
  return text.trim()
}

/**
 * After a complete read: one message for each entry of a tracked ticker (the candle job's list) that is open (not gone, not
 * dismissed), dated today or later and not announced yet, and one for each entry that is gone, was announced and has not been told
 * gone yet (whatever its day; a dismissed one is the owner's decided matter and is left). The entry's mark is written only when
 * the broadcast recorded a copy, so that a message that reached nobody is tried again by the next read. Returns the number of
 * entries told and marked. Never throws; an entry that goes wrong is logged and the others go on.
 */
export async function notifySplitCalendar(deps: DayDeps, today: ISODate): Promise<number> {
  let told = 0
  try {
    const calendar = deps.splitCalendar
    if (!calendar) return 0
    const tracked = (
      await tickerList(deps, calendar.ownerTickers, () => (deps.priceBars ? simBarTickers(deps.priceBars.repo, today) : Promise.resolve([])))
    ).map((x) => x.ticker)
    if (tracked.length === 0) return 0
    const rows = await calendar.repo.listForTickers(tracked, EARLIEST)
    const upcoming = rows.filter((r) => isOpen(r) && r.effectiveOn >= today && r.announcedAt === null)
    const gone = rows.filter((r) => isGone(r) && r.dismissedAt === null && r.announcedAt !== null && r.goneToldAt === null)
    if (upcoming.length + gone.length === 0) return 0

    const lang = deps.digestLang
    const runs = await runsByTicker(deps)
    const tell = async (row: SplitCalendarRow, text: string, what: 'announced' | 'goneTold') => {
      try {
        const { recorded } = await broadcastNotice(
          { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
          null, text, { kind: 'split-calendar', label: '[split-calendar] notice failed:', extra: { ticker: row.ticker, effectiveOn: row.effectiveOn } },
        )
        if (recorded < 1) return
        await calendar.repo.mark(row.id, what)
        told++
      } catch (e) {
        console.error('[split-calendar] notice failed:', row.ticker, row.effectiveOn, String(e))
      }
    }
    for (const row of upcoming) await tell(row, upcomingText(row, runs, lang), 'announced')
    for (const row of gone) await tell(row, goneText(row, runs, lang), 'goneTold')
  } catch (e) {
    console.error('[split-calendar] notice failed:', String(e))
  }
  return told
}
