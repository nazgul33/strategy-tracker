import { Hono, type Context } from 'hono'
import { DomainError, type ISODate } from '@st/core'
import { langOf } from '@st/telegram/i18n'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { addIbFillWithOthers, alsoFillsOf } from '../../domain/ib/booking-also'
import { addIbFill, deleteIbFill, editIbFill, IbNotFoundError } from '../../domain/ib/booking'
import { addIbCorrection, removeIbSplitAnswer } from '../../domain/ib/corrections'
import { cycleEndedBySplit } from '../../domain/ib/cycles'
import { correctionDto, fillDto } from '../../domain/ib/entry-views'
import { ibNowOf } from '../../domain/ib/order-day'
import { enterIbSplit } from '../../domain/ib/owner-split'
import { removeIbOwnerSplit } from '../../domain/ib/owner-split-remove'
import type { IbDelivery, IbRunRow } from '../../domain/ib/repo-types'
import { readLocked, type IbReadDeps } from '../../domain/ib/runs'
import { withRunLock } from '../../domain/run-lock'
import { settleAsAssumed, settleByHand } from '../../domain/ib/settle'
import { undoIbSettle } from '../../domain/ib/settle-undo'
import { decideIbSplitMerge } from '../../domain/ib/split-merge-run'
import { splitStates } from '../../domain/ib/splits'
import { IbAnswerExistsError, IbClosedAfterError, IbCycleEndBlockedError, IbCycleEndsError, IbEarlyLostError, IbFillAfterEndError, IbRebookEndsNextError, IbSplitOthersError, IbSplitTooEarlyError, readAccept } from '../../domain/ib/write-errors'
import type { BroadcastDeps } from '../../wire/broadcast'
import { sendChangedOrders } from '../../wire/ib-orders'
import { sendWaitingOrders } from '../../wire/ib-waiting-send'

const NOT_FOUND = { error: 'not found' }

export async function ibRunParam(deps: HttpDeps, raw: string): Promise<IbRunRow | null> {
  const id = parseId(raw)
  return id === null ? null : deps.repos.ibRunRepo.get(id)
}

const CONFLICTS: readonly string[] = ['ib-not-pending', 'ib-pending-changed', 'ib-cycle-ends', 'ib-early-sale-lost', 'ib-settle-not-latest', 'ib-settle-has-later', 'ib-try-again', 'ib-split-no-pair', 'ib-run-closed']

// A domain refusal is a 422; a waiting screenshot row that was decided already or that reads otherwise than the page showed, a write that ends a
// cycle or loses an early sale and was not accepted are 409s. The two that carry what the owner must read answer it with the error.
function ibFail(c: Context, e: unknown) {
  if (e instanceof IbNotFoundError) return c.json(NOT_FOUND, 404)
  if (e instanceof IbCycleEndsError) return c.json(jsonBig({ error: e.kind, endsOn: e.endsOn, seq: e.seq, book: e.book, token: e.token, leaves: e.leaves, ...(e.later.length > 0 ? { later: e.later } : {}) }), 409)
  if (e instanceof IbCycleEndBlockedError) return c.json(jsonBig({ error: e.kind, endsOn: e.endsOn, seq: e.seq, days: e.days }), 422)
  if (e instanceof IbEarlyLostError) return c.json({ error: e.kind, dates: e.dates }, 409)
  if (e instanceof IbFillAfterEndError) return c.json({ error: e.kind, endsOn: e.endsOn, later: e.later, ...(e.movable === undefined ? {} : { movable: e.movable }) }, 422)
  if (e instanceof IbRebookEndsNextError) return c.json({ error: e.kind, endsOn: e.endsOn }, 422)
  if (e instanceof IbAnswerExistsError) return c.json(jsonBig({ error: e.kind, answer: e.answer }), 409)
  if (e instanceof IbSplitTooEarlyError) return c.json({ error: e.kind, earliest: e.earliest }, 422)
  if (e instanceof IbSplitOthersError) return c.json({ error: e.kind, runs: e.runs }, e.kind === 'ib-split-merge-conflict' ? 409 : 422)
  if (e instanceof IbClosedAfterError) return c.json({ error: e.kind, closedOn: e.closedOn }, 422)
  if (e instanceof DomainError) return c.json({ error: e.kind }, CONFLICTS.includes(e.kind) ? 409 : 422)
  throw e
}

/** What a route hands `sendChangedOrders` and the other senders: the allowed chats, the send function and the notification repository. */
export function httpNotify(deps: HttpDeps): BroadcastDeps<number> {
  return { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
}

/** What the web is told about a resend: it happened (`resent`) and a chat got it (`delivered`); `null` is no resend. */
export interface ResendAnswer { resent: boolean; delivered: boolean }
export const NOT_RESENT: ResendAnswer = { resent: false, delivered: false }
export const resendAnswer = (delivery: IbDelivery | null): ResendAnswer => ({ resent: delivery !== null, delivered: delivery === 'telegram' })

export function ibRouteHelpers(deps: HttpDeps) {
  const readDeps = () => ({ repos: deps.repos, ...ibNowOf(deps) })
  const readBody = (c: Context) => c.req.json().catch(() => ({}))

  // Runs `fn` for an IB run; 404 for another strategy's run, a malformed id or a missing run. A malformed entry id is a missing entry.
  const route = (fn: (c: Context, run: IbRunRow, entryId: number) => Promise<Response>, param?: string) => async (c: Context) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    const entryId = param === undefined ? 0 : parseId(c.req.param(param) ?? '')
    if (!run || entryId === null) return c.json(NOT_FOUND, 404)
    try {
      return await fn(c, run, entryId)
    } catch (e) {
      return ibFail(c, e)
    }
  }
  // The orders of the order day are sent again when a write changed them and they are final. `resent` is true when they were logged and a notice was
  // recorded, `delivered` when a chat got them (never rejects).
  const resendAfter = async (run: IbRunRow, read: Pick<IbReadDeps, 'now' | 'clock'>): Promise<ResendAnswer> => resendAnswer(await sendChangedOrders(run, langOf(deps.defaultSettings.digestLang), {
    repos: deps.repos, ...read, notify: httpNotify(deps),
  }))
  // The orders a morning skipped for a split wait for the owner's answer: sent now, after the answer is stored and under no lock of the route
  // (`sendWaitingOrders` takes the run lock itself and never rejects). Answers the ids sent.
  const sendWaiting = (run: IbRunRow, label: string): Promise<Set<number>> => sendWaitingOrders({
    repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.defaultSettings.digestLang, today: deps.today, now: deps.now,
    fetchPreMarketPrice: deps.fetchPreMarketPrice,
  }, run.ticker, [], label)
  return { readDeps, readBody, route, resendAfter, sendWaiting }
}

export function ibEntriesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { readDeps, readBody, route, resendAfter, sendWaiting } = ibRouteHelpers(deps)

  r.get('/runs/:id/fills', route(async (c, run) => {
    const [fills, cycles] = await Promise.all([deps.repos.ibFillRepo.listForRun(run.id), deps.repos.ibCycleRepo.listForRun(run.id)])
    return c.json(jsonBig(fills.reverse().map((f) => fillDto(f, cycles))))
  }))
  r.post('/runs/:id/fills', route(async (c, run) => {
    const body = await readBody(c)
    const accept = readAccept(body)
    const others = alsoFillsOf(body)
    if (others === null) return c.json({ id: await addIbFill(run, body, readDeps(), accept) }, 201)
    // The other fills are booked with the sale in one write; `rebookLater` moves later fills by a write of its own, and the two are not combined.
    if (accept.rebookLater === true) return c.json({ error: 'ib-also-with-rebook' }, 400)
    return c.json(await addIbFillWithOthers(run, body, others, readDeps(), accept), 201)
  }))
  r.put('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    const body = await readBody(c)
    await editIbFill(run, fillId, body, readDeps(), readAccept(body))
    return c.body(null, 204)
  }, 'fillId'))
  r.delete('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    await deleteIbFill(run, fillId, readDeps(), readAccept(await readBody(c)))
    return c.body(null, 204)
  }, 'fillId'))

  // Read under the run lock like every read of the run: the next cycle is frozen first, so the states and the cycles agree with the run page.
  r.get('/runs/:id/corrections', route(async (c, run) => {
    const { parts } = await withRunLock(run.id, () => readLocked(run, readDeps()))
    const rows = [...parts.corrections]
    const states = splitStates(parts, rows)
    const endedStands = (day: ISODate) => cycleEndedBySplit(parts, day) !== null
    return c.json(jsonBig(rows.reverse().map((x) => correctionDto(x, parts, states, endedStands))))
  }))
  r.post('/runs/:id/corrections', route(async (c, run) => {
    const body = await readBody(c)
    const id = await addIbCorrection(run, body, readDeps(), readAccept(body))
    await sendWaiting(run, "the owner's answer")
    return c.json({ id }, 201)
  }))
  r.delete('/runs/:id/corrections/:corrId', route(async (c, run, corrId) => {
    await removeIbSplitAnswer(run, corrId, readDeps())
    return c.body(null, 204)
  }, 'corrId'))

  // "Filled as assumed" for every assumed day up to `through`, and "Edit and book" for one assumed day; both read `acceptCycleEnd` from the body, and "Edit and book" `acceptEarlyLoss` too.
  // After a settle the orders of the order day are sent again when they changed, as after the Telegram press; `resent` says whether they were.
  r.post('/runs/:id/assumed', route(async (c, run) => {
    const rd = readDeps()
    const body = await readBody(c)
    const res = await settleAsAssumed(run, body?.through, rd, readAccept(body))
    return c.json({ ...res, ...(res.days.length > 0 ? await resendAfter(run, rd) : NOT_RESENT) })
  }))
  r.put('/runs/:id/assumed/:date', route(async (c, run) => {
    const rd = readDeps()
    const body = await readBody(c)
    const ids = await settleByHand(run, c.req.param('date') ?? '', body, rd, readAccept(body))
    return c.json({ ids, ...(await resendAfter(run, rd)) }, 201)
  }))
  // The Undo of the newest settle of the latest cycle; the orders of the order day are sent again when they changed, as after a settle.
  r.delete('/runs/:id/settles/:settleId', route(async (c, run, settleId) => {
    const rd = readDeps()
    const res = await undoIbSettle(run, settleId, rd)
    return c.json({ ...res, ...(await resendAfter(run, rd)) })
  }, 'settleId'))

  r.post('/runs/:id/splits', route(async (c, run) => {
    const body = await readBody(c)
    const entered = await enterIbSplit(run, body, readDeps(), readAccept(body))
    await sendWaiting(run, "the owner's split")
    return c.json(entered, 201)
  }))
  r.delete('/runs/:id/splits/:date', route(async (c, run) => {
    await removeIbOwnerSplit(run, c.req.param('date') ?? '', readDeps(), readAccept(await readBody(c)))
    await sendWaiting(run, "the owner's split removed")
    return c.body(null, 204)
  }))
  // The owner's decision about an owner's split and a provider's a few days off: the same split (merge) or two splits (apart).
  r.post('/runs/:id/splits/:ownerOn/merge', route(async (c, run) => {
    const body = await readBody(c)
    await decideIbSplitMerge(run, c.req.param('ownerOn') ?? '', body, readDeps(), readAccept(body))
    await sendWaiting(run, 'a pair decided')
    return c.body(null, 204)
  }))
  return r
}
