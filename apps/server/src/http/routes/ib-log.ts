import { Hono, type Context } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { ibRunParam } from './ib-entries'
import { logContextOf, logStanding } from '../../domain/ib/day-log'
import { loadIbParts } from '../../domain/ib/load'
import { checkDto, checkLog } from '../../domain/ib/log-check'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'
import type { IbRunRow } from '../../domain/ib/repo-types'
import { logIbPlan } from '../../domain/ib/resend'
import { sendIbOrders } from '../../wire/ib-orders'

const NOT_FOUND = { error: 'not found' }

export function ibLogRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  const withRun = (fn: (c: Context, run: IbRunRow) => Promise<Response>) => async (c: Context) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    return run ? fn(c, run) : c.json(NOT_FOUND, 404)
  }

  r.get('/runs/:id/log/:logId/check', withRun(async (c, run) => {
    const logId = parseId(c.req.param('logId') ?? '')
    const row = logId === null ? null : await deps.repos.ibDayLogRepo.get(run.id, logId)
    if (!row) return c.json(NOT_FOUND, 404)
    const [parts, storedRef] = await Promise.all([loadIbParts(run, deps.repos, orderDay(nyNowOf(deps))), deps.repos.ibRefPriceRepo.get(run.ticker, row.tradeDate)])
    if (!logStanding(row, logContextOf(parts)).checkable) return c.json({ error: 'ib-log-not-checkable' }, 409)
    return c.json(jsonBig(checkDto(checkLog(row, parts, storedRef))))
  }))

  r.post('/runs/:id/resend', withRun(async (c, run) => {
    const body = await c.req.json().catch(() => ({}))
    const lang = deps.defaultSettings.digestLang
    const logged = await logIbPlan(run, lang, { repos: deps.repos, now: nyNowOf(deps) })
    if (logged === 'blocked') return c.json({ error: 'ib-nothing-to-send' }, 409)
    let sent = false
    if (body?.send !== false) {
      const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
      sent = (await sendIbOrders(notify, run.id, logged.chunks, logged, lang)).recorded > 0
    }
    return c.json({ logId: logged.logId, sent })
  }))

  return r
}
