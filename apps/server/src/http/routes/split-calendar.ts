import type { ISODate } from '@st/calendar'
import { Hono } from 'hono'
import { ownerBarTickers, simBarTickers } from '../../domain/bar-tickers'
import type { SplitCalendarRow } from '../../domain/repo-types'
import { addTradingDays, recordedBy } from '../../domain/split-calendar'
import { calendarRead } from '../../domain/split-calendar-read'
import { loadSplitBoard, type SplitBoard, type SplitDecision } from '../../domain/split-decisions'
import { tickerList } from '../../pipeline/price-bars'
import { sendWaitingOrders } from '../../wire/ib-waiting-send'
import type { HttpDeps } from '../app'

/** A "Keep watching" asks again after this many trading days. */
const WATCH_TRADING_DAYS = 5
const ACTIONS = ['dismiss', 'restore', 'watch', 'ack'] as const
type Action = (typeof ACTIONS)[number]

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

/** An entry as the web gets it: instants as ISO strings, the ratio as two numbers (both null when the text could not be read) beside the text as given. */
export const entryDto = (r: SplitCalendarRow) => ({
  id: r.id, ticker: r.ticker, effectiveOn: r.effectiveOn, numerator: r.numerator, denominator: r.denominator, ratioText: r.ratioText, missed: r.missed,
  firstSeenAt: iso(r.firstSeenAt), lastSeenAt: iso(r.lastSeenAt), dismissedAt: iso(r.dismissedAt), askAfter: r.askAfter, acknowledgedAt: iso(r.acknowledgedAt),
  announcedAt: iso(r.announcedAt), goneToldAt: iso(r.goneToldAt), askedAt: iso(r.askedAt),
})

// every instant an ISO string, as the entries' are; `told` is the notice's business
function decisionDto(d: SplitDecision) {
  if (d.kind === 'prices-changed') return { ...d, askedAt: iso(d.askedAt) }
  const { told: _told, ...rest } = d
  return { ...rest, entry: entryDto(d.entry) }
}

/** The board of the tickers the candle job collects now (its own list, worked out at every request). */
async function boardOf(deps: HttpDeps): Promise<SplitBoard> {
  const tracked = (
    await tickerList(deps, () => ownerBarTickers(deps.repos.settingsRepo), () => simBarTickers(deps.repos.priceBarRepo, deps.today()), 'split-calendar route')
  ).tickers.map((x) => x.ticker)
  return loadSplitBoard({ repos: deps.repos, today: deps.today() as ISODate, tracked })
}

/**
 * The split calendar for the Settings page. `GET /split-calendar` answers the open decisions, the entries of the collected tickers
 * from 30 days back with their state, when the calendar was last read and whether that is more than two days ago.
 * `POST /split-calendar/:id/decision` takes `{ action }`: `dismiss` (an entry that no provider's split records; a dismissed one is
 * 409), `restore` (a dismissed entry), `watch` (an open "not seen" item: asked again after five trading days) and `ack` (an open
 * "ratios differ" item); 404 for an entry that does not exist, 400 for any other body, 409 `not-open` when the action does not apply.
 */
export function splitCalendarRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { splitCalendarRepo: calendar } = deps.repos

  r.get('/split-calendar', async (c) => {
    const board = await boardOf(deps)
    const { readAt, stale } = calendarRead(await deps.repos.settingsRepo.getAll(), deps.now?.() ?? new Date())
    return c.json({ decisions: board.decisions.map(decisionDto), entries: board.entries.map((e) => ({ ...entryDto(e.row), state: e.state })), readAt, stale })
  })

  r.post('/split-calendar/:id/decision', async (c) => {
    const body = await c.req.json().catch(() => null)
    const action = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as { action?: unknown }).action : undefined
    if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) return c.json({ error: 'invalid-body' }, 400)

    const raw = c.req.param('id')
    const id = /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN
    const entry = Number.isSafeInteger(id) ? await calendar.get(id) : null
    if (entry === null) return c.json({ error: 'not-found' }, 404)
    const notOpen = () => c.json({ error: 'not-open' }, 409)

    switch (action as Action) {
      case 'dismiss': {
        if (entry.dismissedAt !== null || recordedBy(entry, await deps.repos.priceSplitRepo.listForTicker(entry.ticker)) !== null) return notOpen()
        await calendar.dismiss(id)
        // The run a morning skipped for this entry waits for the answer: it is sent now, after the dismissal is stored and under no lock of
        // this route. The sender never rejects; the catch is a belt so that the answer stays { ok: true }.
        try {
          await sendWaitingOrders({
            repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.defaultSettings.digestLang, today: deps.today, now: deps.now,
            fetchPreMarketPrice: deps.fetchPreMarketPrice,
          }, entry.ticker, [], 'a dismissal')
        } catch (e) {
          console.error('[split-calendar] the orders after a dismissal failed:', String(e))
        }
        break
      }
      case 'restore': {
        if (entry.dismissedAt === null) return notOpen()
        await calendar.restore(id)
        break
      }
      case 'watch': case 'ack': {
        const kind = action === 'watch' ? 'not-seen' : 'ratios-differ'
        if (!(await boardOf(deps)).decisions.some((d) => d.kind !== 'prices-changed' && d.kind === kind && d.entry.id === id)) return notOpen()
        if (action === 'watch') await calendar.watch(id, addTradingDays(deps.today() as ISODate, WATCH_TRADING_DAYS))
        else await calendar.acknowledge(id)
        break
      }
    }
    return c.json({ ok: true })
  })
  return r
}
