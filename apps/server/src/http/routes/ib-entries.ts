import { Hono, type Context } from 'hono'
import { DomainError } from '@st/core'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { addIbFill, deleteIbFill, editIbFill, IbNotFoundError } from '../../domain/ib/booking'
import { addIbCorrection, removeIbSplitAnswer } from '../../domain/ib/corrections'
import { correctionDto, fillDto } from '../../domain/ib/entry-views'
import { nyNowOf } from '../../domain/ib/order-day'
import { enterIbSplit, removeIbOwnerSplit } from '../../domain/ib/owner-split'
import type { IbRunRow } from '../../domain/ib/repo-types'
import type { IbReadDeps } from '../../domain/ib/runs'
import { settleAsAssumed, settleByHand } from '../../domain/ib/settle'
import { splitStates } from '../../domain/ib/splits'
import type { BroadcastDeps } from '../../wire/broadcast'
import { sendChangedOrders } from '../../wire/ib-orders'

const NOT_FOUND = { error: 'not found' }

export async function ibRunParam(deps: HttpDeps, raw: string): Promise<IbRunRow | null> {
  const id = parseId(raw)
  return id === null ? null : deps.repos.ibRunRepo.get(id)
}

// A domain refusal is a 422; a waiting screenshot row that was decided already, or that reads otherwise than the page showed, is a 409.
function ibFail(c: Context, e: unknown) {
  if (e instanceof IbNotFoundError) return c.json(NOT_FOUND, 404)
  if (e instanceof DomainError) return c.json({ error: e.kind }, e.kind === 'ib-not-pending' || e.kind === 'ib-pending-changed' ? 409 : 422)
  throw e
}

/** What a route hands `sendChangedOrders` and the other senders: the allowed chats, the send function and the notification repository. */
export function httpNotify(deps: HttpDeps): BroadcastDeps<number> {
  return { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
}

export function ibRouteHelpers(deps: HttpDeps) {
  const readDeps = () => ({ repos: deps.repos, now: nyNowOf(deps) })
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
  // The orders of the order day are sent again when a write changed them and they are final; true when they were (never rejects).
  const resendAfter = (run: IbRunRow, now: IbReadDeps['now']) => sendChangedOrders(run, deps.defaultSettings.digestLang, {
    repos: deps.repos, now, notify: httpNotify(deps),
  })
  return { readDeps, readBody, route, resendAfter }
}

export function ibEntriesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { readDeps, readBody, route, resendAfter } = ibRouteHelpers(deps)

  r.get('/runs/:id/fills', route(async (c, run) => {
    const [fills, cycles] = await Promise.all([deps.repos.ibFillRepo.listForRun(run.id), deps.repos.ibCycleRepo.listForRun(run.id)])
    return c.json(jsonBig(fills.reverse().map((f) => fillDto(f, cycles))))
  }))
  r.post('/runs/:id/fills', route(async (c, run) => c.json({ id: await addIbFill(run, await readBody(c), readDeps()) }, 201)))
  r.put('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    await editIbFill(run, fillId, await readBody(c), readDeps())
    return c.body(null, 204)
  }, 'fillId'))
  r.delete('/runs/:id/fills/:fillId', route(async (c, run, fillId) => {
    await deleteIbFill(run, fillId, readDeps())
    return c.body(null, 204)
  }, 'fillId'))

  r.get('/runs/:id/corrections', route(async (c, run) => {
    const [rows, cycles, priceSplits] = await Promise.all([
      deps.repos.ibCorrectionRepo.listForRun(run.id), deps.repos.ibCycleRepo.listForRun(run.id), deps.repos.priceSplitRepo.listForTicker(run.ticker),
    ])
    const states = splitStates({ cycles, priceSplits }, rows)
    return c.json(jsonBig(rows.reverse().map((x) => correctionDto(x, cycles, states))))
  }))
  r.post('/runs/:id/corrections', route(async (c, run) => c.json({ id: await addIbCorrection(run, await readBody(c), readDeps()) }, 201)))
  r.delete('/runs/:id/corrections/:corrId', route(async (c, run, corrId) => {
    await removeIbSplitAnswer(run, corrId, readDeps())
    return c.body(null, 204)
  }, 'corrId'))

  // "Filled as assumed" for every assumed day up to `through`, and "Edit and book" for one assumed day.
  // After a settle the orders of the order day are sent again when they changed, as after the Telegram press; `resent` says whether they were.
  r.post('/runs/:id/assumed', route(async (c, run) => {
    const rd = readDeps()
    const res = await settleAsAssumed(run, (await readBody(c))?.through, rd)
    return c.json({ ...res, resent: res.days.length > 0 && (await resendAfter(run, rd.now)) })
  }))
  r.put('/runs/:id/assumed/:date', route(async (c, run) => {
    const rd = readDeps()
    const ids = await settleByHand(run, c.req.param('date') ?? '', await readBody(c), rd)
    return c.json({ ids, resent: await resendAfter(run, rd.now) }, 201)
  }))

  r.post('/runs/:id/splits', route(async (c, run) => c.json(await enterIbSplit(run, await readBody(c), readDeps()), 201)))
  r.delete('/runs/:id/splits/:date', route(async (c, run) => {
    await removeIbOwnerSplit(run, c.req.param('date') ?? '', readDeps())
    return c.body(null, 204)
  }))
  return r
}
