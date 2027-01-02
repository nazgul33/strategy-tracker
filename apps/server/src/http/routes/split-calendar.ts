import type { ISODate } from '@st/calendar'
import { Hono } from 'hono'
import { ownerBarTickers, simBarTickers } from '../../domain/bar-tickers'
import type { SplitCalendarRow } from '../../domain/repo-types'
import { addTradingDays, recordedBy } from '../../domain/split-calendar'
import { calendarRead } from '../../domain/split-calendar-read'
import { examplesFrom, readRefusal, type RefusalState } from '../../domain/split-calendar-refusal'
import { loadSplitBoard, type SplitBoard, type SplitDecision } from '../../domain/split-decisions'
import { tickerList } from '../../pipeline/price-bars'
import { sendWaitingOrders } from '../../wire/ib-waiting-send'
import { openSplitEvents } from '../../wire/split-events'
import type { HttpDeps } from '../app'
import { httpPauseDeps } from '../pause-deps'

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

/** The tickers the candle job collects now (its own list, worked out at every request). */
async function trackedOf(deps: HttpDeps): Promise<string[]> {
  return (
    await tickerList(deps, () => ownerBarTickers(deps.repos.settingsRepo), () => simBarTickers(deps.repos.priceBarRepo, deps.today()), 'split-calendar route')
  ).tickers.map((x) => x.ticker)
}

async function boardOf(deps: HttpDeps): Promise<SplitBoard> {
  return loadSplitBoard({ repos: deps.repos, today: deps.today() as ISODate, tracked: await trackedOf(deps) })
}

/** The refusal the Settings page shows: null without a state; up to five of the held keys, the tracked tickers first. */
function refusalDto(state: RefusalState | null, tracked: string[]) {
  if (state === null) return null
  const { token, since, listed, missing, keys, answer, answeredAt } = state
  return { token, since, listed, missing, examples: examplesFrom(keys, tracked), answer, answeredAt }
}

/**
 * The split calendar for the Settings page. `GET /split-calendar` answers the open decisions, the entries of the collected tickers
 * from 30 days back with their state, when the calendar was last read and whether that is more than two days ago.
 * `POST /split-calendar/:id/decision` takes `{ action }`: `dismiss` (an entry that no provider's split records; a dismissed one is
 * 409), `restore` (a dismissed entry), `watch` (an open "not seen" item: asked again after five trading days) and `ack` (an open
 * "ratios differ" item); 404 for an entry that does not exist, 400 for any other body, 409 `not-open` when the action does not apply.
 * A stored dismissal or restore pauses or releases the ticker's runs before the answer (`openSplitEvents`).
 * `GET` also carries `refusal` (null without a state). `POST /split-calendar/refusal` takes `{ action: 'accept' | 'keep', token }` (the
 * token the question carries): 200 `{ result }`, 409 `stale`, 400 `invalid-body`, 503 `off` without `answerRefusal`.
 */
export function splitCalendarRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { splitCalendarRepo: calendar } = deps.repos

  r.get('/split-calendar', async (c) => {
    const tracked = await trackedOf(deps)
    const board = await loadSplitBoard({ repos: deps.repos, today: deps.today() as ISODate, tracked })
    const settings = await deps.repos.settingsRepo.getAll()
    const { readAt, stale } = calendarRead(settings, deps.now?.() ?? new Date())
    return c.json({
      decisions: board.decisions.map(decisionDto), entries: board.entries.map((e) => ({ ...entryDto(e.row), state: e.state })), readAt, stale,
      refusal: refusalDto(readRefusal(settings), tracked),
    })
  })

  r.post('/split-calendar/refusal', async (c) => {
    if (deps.answerRefusal === undefined) return c.json({ error: 'off' }, 503)
    const body = await c.req.json().catch(() => null)
    const { action, token } = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as { action?: unknown; token?: unknown }) : {}
    if ((action !== 'accept' && action !== 'keep') || typeof token !== 'string' || !/^[0-9a-f]{12}$/.test(token)) return c.json({ error: 'invalid-body' }, 400)
    const answer = await deps.answerRefusal(token, action)
    if (answer.result === 'stale') return c.json({ error: 'stale' }, 409)
    return c.json({ result: answer.result })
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
        // First, so that a run a split still stops is paused before the orders below are looked at.
        await openSplitEvents(httpPauseDeps(deps), entry.ticker)
        // The run a morning skipped for this entry waits for the answer: it is sent now, after the dismissal is stored and under no lock of
        // this route. The sender never rejects; the catch is a belt so that the answer stays { ok: true }.
        try {
          await sendWaitingOrders({
            repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.live.lang, today: deps.today, now: deps.now,
            fetchPriceOfToday: deps.fetchPriceOfToday,
          }, entry.ticker, [], 'a dismissal')
        } catch (e) {
          console.error('[split-calendar] the orders after a dismissal failed:', String(e))
        }
        break
      }
      case 'restore': {
        if (entry.dismissedAt === null) return notOpen()
        await calendar.restore(id)
        await openSplitEvents(httpPauseDeps(deps), entry.ticker)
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
