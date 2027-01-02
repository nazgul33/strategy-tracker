import { Hono, type Context } from 'hono'
import { DomainError, type ISODate } from '@st/core'
import { langOf } from '@st/telegram/i18n'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { addIbFillWithOthers, alsoFillsOf } from '../../domain/ib/booking-also'
import { addIbFill, deleteIbFill, editIbFill, IbNotFoundError } from '../../domain/ib/booking'
import { addIbCorrection, removeIbSplitAnswer } from '../../domain/ib/corrections'
import { dropOldTermsPrice } from '../../domain/reference-price'
import { cycleEndedBySplit } from '../../domain/ib/cycles'
import { correctionDto, fillDto } from '../../domain/ib/entry-views'
import { ibNowOf } from '../../domain/ib/order-day'
import { enterIbSplit } from '../../domain/ib/owner-split'
import { removeIbOwnerSplit } from '../../domain/ib/owner-split-remove'
import type { IbRunRow } from '../../domain/ib/repo-types'
import { readLocked } from '../../domain/ib/runs'
import { withRunLock } from '../../domain/run-lock'
import { settleAsAssumed, settleByHand } from '../../domain/ib/settle'
import { undoIbSettle } from '../../domain/ib/settle-undo'
import { decideIbSplitMerge } from '../../domain/ib/split-merge-run'
import { splitStates } from '../../domain/ib/splits'
import { IbAnswerExistsError, IbClosedAfterError, IbCycleEndBlockedError, IbCycleEndsError, IbEarlyLostError, IbFillAfterEndError, IbRebookEndsNextError, IbSplitOthersError, IbSplitTooEarlyError, readAccept } from '../../domain/ib/write-errors'
import type { BroadcastDeps } from '../../wire/broadcast'
import { openSplitEvents } from '../../wire/split-events'
import { jumpBlocks, sendIfWoken } from '../../wire/ib-woken'
import { openSplitDto, type OpenSplitDto } from '../../domain/split-open'
import { near } from '../../domain/split-calendar'
import { httpPauseDeps } from '../pause-deps'
import type { TodayAnswer } from '../../domain/today-answer'
import { afterSplitAnswer, afterWrite, type IbAfterWriteDeps, type IbOrdersAnswer } from '../../wire/ib-after-write'
import { cancelForSplit } from '../../wire/ib-day-cancel'
import { sendWaitingOrders } from '../../wire/ib-waiting-send'

const NOT_FOUND = { error: 'not found' }

export async function ibRunParam(deps: HttpDeps, raw: string): Promise<IbRunRow | null> {
  const id = parseId(raw)
  return id === null ? null : deps.repos.ibRunRepo.get(id)
}

const CONFLICTS: readonly string[] = ['ib-not-pending', 'ib-cycle-ends', 'ib-early-sale-lost', 'ib-settle-not-latest', 'ib-settle-has-later', 'ib-try-again', 'ib-split-no-pair', 'ib-run-closed']

// A domain refusal is a 422; a waiting screenshot row that was decided already, a write that ends a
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

/** What a route hands the senders: the allowed chats, the send function and the notification repository. */
export function httpNotify(deps: HttpDeps): BroadcastDeps<number> {
  return { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
}

/** What a route hands `afterWrite` and the waiting orders' sender. */
export function httpAfterWriteDeps(deps: HttpDeps): IbAfterWriteDeps {
  return {
    repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.live.lang, today: deps.today, now: deps.now,
    fetchPriceOfToday: deps.fetchPriceOfToday,
  }
}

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
  // After a write is stored, under no lock of the route (`afterWrite` takes the run lock itself and never rejects).
  const after = (run: IbRunRow, label: string): Promise<IbOrdersAnswer> => afterWrite(run, httpAfterWriteDeps(deps), label)
  return { readDeps, readBody, route, after }
}

export function ibEntriesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { readDeps, readBody, route, after } = ibRouteHelpers(deps)
  const wokenToday = async (run: IbRunRow, jumped?: boolean): Promise<{ today?: TodayAnswer }> => {
    const today = await sendIfWoken(deps.repos, deps.splitHooks, run, jumped)
    return today === undefined ? {} : { today }
  }
  // Once the owner's split is stored or removed: the day's stored price is dropped when it is in the old terms of an entered split; then the run
  // he acts on, whose day is cancelled when the books no longer give its sent orders and which is sent what waits; then every other run of the
  // ticker is stopped (`openSplitEvents`), and is sent nothing.
  const afterOwnerSplit = async (run: IbRunRow, effectiveOn: ISODate, label: string, jumped?: boolean): Promise<{ today?: TodayAnswer }> => {
    await dropOldTermsPrice(deps.repos, run.ticker, effectiveOn)
    await cancelForSplit(httpAfterWriteDeps(deps), { ticker: run.ticker, effectiveOn }, label, run.id)
    const woken = await wokenToday(run, jumped)
    await sendWaitingOrders(httpAfterWriteDeps(deps), run.ticker, label, new Set([run.id]))
    await openSplitEvents(httpPauseDeps(deps), run.ticker)
    return woken
  }
  // A calendar entry, a pending split or a price jump near the removed day still stands: the run he acted on is paused, and the reply names it
  // (an older split of the run may be open too). The split is removed by now, so a failed read is only logged.
  const standingFor = async (id: number, removed: ISODate): Promise<OpenSplitDto | null> => {
    try {
      const run = await deps.repos.ibRunRepo.get(id)
      if (run?.status !== 'paused' || run.pauseCause !== 'split') return null
      return await openSplitDto(deps.repos, { ...run, strategy: 'ib' }, deps.today(),
        (s) => (s.found === 'due' || s.found === 'pending' || s.found === 'jump') && near(s.effectiveOn, removed))
    } catch (e) {
      console.error('ib split removed: reading what still stands failed:', { runId: id }, String(e))
      return null
    }
  }

  r.get('/runs/:id/fills', route(async (c, run) => {
    const [fills, cycles] = await Promise.all([deps.repos.ibFillRepo.listForRun(run.id), deps.repos.ibCycleRepo.listForRun(run.id)])
    return c.json(jsonBig(fills.reverse().map((f) => fillDto(f, cycles))))
  }))
  r.post('/runs/:id/fills', route(async (c, run) => {
    const body = await readBody(c)
    const accept = readAccept(body)
    const others = alsoFillsOf(body)
    // The other fills are booked with the sale in one write; `rebookLater` moves later fills by a write of its own, and the two are not combined.
    if (others !== null && accept.rebookLater === true) return c.json({ error: 'ib-also-with-rebook' }, 400)
    const added = others === null ? { id: await addIbFill(run, body, readDeps(), accept) } : await addIbFillWithOthers(run, body, others, readDeps(), accept)
    await after(run, 'a fill')
    return c.json(added, 201)
  }))
  r.put('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    const body = await readBody(c)
    await editIbFill(run, fillId, body, readDeps(), readAccept(body))
    await after(run, 'a fill edit')
    return c.body(null, 204)
  }, 'fillId'))
  r.delete('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    await deleteIbFill(run, fillId, readDeps(), readAccept(await readBody(c)))
    await after(run, 'a fill delete')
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
    const jumped = body?.kind !== 'cash' && (await jumpBlocks(readDeps(), run))
    const id = await addIbCorrection(run, body, readDeps(), readAccept(body))
    // A cash correction answers no split.
    if (body?.kind === 'cash') {
      await after(run, 'a cash correction')
      return c.json({ id }, 201)
    }
    const woken = await wokenToday(run, jumped)
    await afterSplitAnswer(run.ticker, httpAfterWriteDeps(deps), "the owner's answer")
    // A run the answer did not wake may be stopped by a split he has not heard of: he is told now.
    if (run.pauseCause === 'split' && woken.today === undefined) await openSplitEvents(httpPauseDeps(deps), run.ticker)
    return c.json(jsonBig({ id, ...woken }), 201)
  }))
  r.delete('/runs/:id/corrections/:corrId', route(async (c, run, corrId) => {
    await removeIbSplitAnswer(run, corrId, readDeps())
    await after(run, 'a correction delete')
    return c.body(null, 204)
  }, 'corrId'))

  // "Filled as assumed" for every assumed day up to `through`, and "Edit and book" for one assumed day; both read `acceptCycleEnd` from the body, and "Edit and book" `acceptEarlyLoss` too.
  // A settle and its Undo answer what `afterWrite` did with the day's orders (`orders`).
  r.post('/runs/:id/assumed', route(async (c, run) => {
    const body = await readBody(c)
    const res = await settleAsAssumed(run, body?.through, readDeps(), readAccept(body))
    return c.json({ ...res, orders: res.days.length > 0 ? await after(run, 'a settle') : null })
  }))
  r.put('/runs/:id/assumed/:date', route(async (c, run) => {
    const body = await readBody(c)
    const ids = await settleByHand(run, c.req.param('date') ?? '', body, readDeps(), readAccept(body))
    return c.json({ ids, orders: await after(run, 'a settle') }, 201)
  }))
  // The Undo of the newest settle of the latest cycle.
  r.delete('/runs/:id/settles/:settleId', route(async (c, run, settleId) => {
    const res = await undoIbSettle(run, settleId, readDeps())
    return c.json({ ...res, orders: await after(run, 'an undo') })
  }, 'settleId'))

  r.post('/runs/:id/splits', route(async (c, run) => {
    const body = await readBody(c)
    const jumped = await jumpBlocks(readDeps(), run)
    const entered = await enterIbSplit(run, body, readDeps(), readAccept(body))
    const woken = await afterOwnerSplit(run, body.effectiveOn, "the owner's split", jumped)
    return c.json(jsonBig({ ...entered, ...woken }), 201)
  }))
  r.delete('/runs/:id/splits/:date', route(async (c, run) => {
    const date = c.req.param('date') ?? ''
    const jumped = await jumpBlocks(readDeps(), run)
    await removeIbOwnerSplit(run, date, readDeps(), readAccept(await readBody(c)))
    await afterOwnerSplit(run, date, "the owner's split removed", jumped)
    const paused = await standingFor(run.id, date)
    return paused === null ? c.body(null, 204) : c.json(jsonBig({ paused }))
  }))
  // The owner's decision about an owner's split and a provider's a few days off: the same split (merge) or two splits (apart).
  r.post('/runs/:id/splits/:ownerOn/merge', route(async (c, run) => {
    const body = await readBody(c)
    await decideIbSplitMerge(run, c.req.param('ownerOn') ?? '', body, readDeps(), readAccept(body))
    await afterSplitAnswer(run.ticker, httpAfterWriteDeps(deps), 'a pair decided')
    return c.body(null, 204)
  }))
  return r
}
