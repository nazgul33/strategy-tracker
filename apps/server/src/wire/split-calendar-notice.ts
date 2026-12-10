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
}

/** The runs a calendar read's sender sent, by `normTicker`. */
export type SentByTicker = ReadonlyMap<string, readonly { id: number; name: string }[]>

// every day, whatever a gone entry's day: the table holds a few hundred rows at most
const EARLIEST = '1970-01-01' as ISODate

/** The active and paused runs of the three strategies by ticker, mean reversion first, then VR, then IB; null when a list cannot be read. */
async function runsByTicker(deps: DayDeps): Promise<Runs | null> {
  try {
    const { runRepo, vrRunRepo, ibRunRepo } = deps.repos
    const lists: RunLine[][] = []
    for (const repo of [runRepo, vrRunRepo, ibRunRepo]) lists.push(await repo.list())
    const out: Runs = { byTicker: new Map() }
    for (const r of lists.flat()) {
      if (r.status !== 'active' && r.status !== 'paused') continue
      const ticker = normTicker(r.ticker)
      out.byTicker.set(ticker, [...(out.byTicker.get(ticker) ?? []), { id: r.id, name: r.name }])
    }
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

// The gone message; with runs the read's sender sent on the ticker it adds that their orders were sent.
function goneText(row: SplitCalendarRow, sent: SentByTicker, lang: DayDeps['digestLang']): string {
  const text = t('calendar-split-gone', lang, { ticker: row.ticker, date: row.effectiveOn })
  const runs = sent.get(normTicker(row.ticker))
  return runs !== undefined && runs.length > 0 ? `${text} ${t('calendar-gone-sent', lang, { list: runList([...runs]) })}` : text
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
 * entries told and marked. `sent`: the runs the read's sender sent (`sendWaitingOrders`), by `normTicker`; the gone message of an entry on
 * such a ticker ends with `calendar-gone-sent` naming them, any other has no line. Never throws; an entry that goes wrong is logged and the others go on.
 */
export async function notifySplitCalendar(deps: DayDeps, today: ISODate, sent: SentByTicker = new Map()): Promise<number> {
  let told = 0
  try {
    const calendar = deps.splitCalendar
    if (!calendar) return 0
    const tracked = (
      await tickerList(deps, calendar.ownerTickers, () => (deps.priceBars ? simBarTickers(deps.priceBars.repo, today) : Promise.resolve([])), 'split-calendar notice')
    ).tickers.map((x) => x.ticker)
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
    for (const row of gone) await tell(row, goneText(row, sent, lang), 'goneTold')
  } catch (e) {
    console.error('[split-calendar] notice failed:', String(e))
  }
  return told
}
