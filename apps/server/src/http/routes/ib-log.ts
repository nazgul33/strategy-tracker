import { Hono, type Context } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { ibRunParam } from './ib-entries'
import { logDto, logStanding, type IbLogContext } from '../../domain/ib/day-log'
import { loadIbParts, type IbParts } from '../../domain/ib/load'
import { checkDto, checkLog } from '../../domain/ib/log-check'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'
import type { IbRunRow } from '../../domain/ib/repo-types'
import { logIbPlan } from '../../domain/ib/resend'
import { cycleViews } from '../../domain/ib/view'
import { broadcastNotice } from '../../wire/broadcast'
import { ibSplitButtons } from '../../wire/ib-actions'

const NOT_FOUND = { error: 'not found' }
const LOG_PAGE_DEFAULT = 10
const LOG_PAGE_MAX = 50

const logContext = (parts: IbParts): IbLogContext => ({ cycles: cycleViews(parts), runClosed: parts.run.status === 'closed' })

export function ibLogRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  const withRun = (fn: (c: Context, run: IbRunRow) => Promise<Response>) => async (c: Context) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    return run ? fn(c, run) : c.json(NOT_FOUND, 404)
  }

  r.get('/runs/:id/log', withRun(async (c, run) => {
    const rawBefore = c.req.query('before')
    const rawLimit = c.req.query('limit')
    const before = rawBefore === undefined ? null : parseId(rawBefore)
    if (rawBefore !== undefined && before === null) return c.json({ error: 'invalid before' }, 400)
    const limit = rawLimit === undefined ? LOG_PAGE_DEFAULT : parseId(rawLimit)
    if (limit === null || limit > LOG_PAGE_MAX) return c.json({ error: 'invalid limit' }, 400)
    const [rows, parts] = await Promise.all([deps.repos.ibDayLogRepo.listBefore(run.id, before, limit + 1), loadIbParts(run, deps.repos, orderDay(nyNowOf(deps)))])
    const page = rows.slice(0, limit)
    const ctx = logContext(parts)
    return c.json({ entries: page.map((row) => logDto(row, ctx)), nextBefore: rows.length > limit ? page[page.length - 1]!.id : null })
  }))

  r.get('/runs/:id/log/:logId/check', withRun(async (c, run) => {
    const logId = parseId(c.req.param('logId') ?? '')
    const row = logId === null ? null : await deps.repos.ibDayLogRepo.get(run.id, logId)
    if (!row) return c.json(NOT_FOUND, 404)
    const [parts, storedRef] = await Promise.all([loadIbParts(run, deps.repos, orderDay(nyNowOf(deps))), deps.repos.ibRefPriceRepo.get(run.ticker, row.tradeDate)])
    if (!logStanding(row, logContext(parts)).checkable) return c.json({ error: 'ib-log-not-checkable' }, 409)
    return c.json(jsonBig(checkDto(checkLog(row, parts, storedRef))))
  }))

  r.post('/runs/:id/resend', withRun(async (c, run) => {
    const body = await c.req.json().catch(() => ({}))
    const lang = deps.defaultSettings.digestLang
    const logged = await logIbPlan(run, lang, { repos: deps.repos, now: nyNowOf(deps) })
    if (logged === 'blocked') return c.json({ error: 'ib-nothing-to-send' }, 409)
    let sent = false
    if (body?.send !== false) {
      const text = { record: logged.chunks.join('\n'), send: logged.chunks, extra: ibSplitButtons(run.id, logged.assumedSplits, lang) }
      const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
      sent = (await broadcastNotice(notify, run.id, text, { kind: 'ib-orders' })).recorded > 0
    }
    return c.json({ logId: logged.logId, sent })
  }))

  return r
}
