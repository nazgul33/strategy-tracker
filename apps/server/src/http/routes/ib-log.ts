import { langOf } from '@st/telegram/i18n'
import { Hono, type Context } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { httpNotify, ibRunParam } from './ib-entries'
import { logContextOf, logStanding } from '../../domain/ib/day-log'
import { checkDto, checkLog } from '../../domain/ib/log-check'
import { ibNowOf, nyNowOf, orderDay } from '../../domain/ib/order-day'
import { openedParts } from '../../domain/ib/read-open'
import type { IbRunRow } from '../../domain/ib/repo-types'
import { logIbPlan } from '../../domain/ib/resend'
import { sendIbOrdersFrom } from '../../wire/ib-orders'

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
    const parts = await openedParts(run, deps.repos, orderDay(nyNowOf(deps)))
    if (!logStanding(row, logContextOf(parts)).checkable) return c.json({ error: 'ib-log-not-checkable' }, 409)
    return c.json(jsonBig(checkDto(checkLog(row, parts))))
  }))

  r.post('/runs/:id/resend', withRun(async (c, run) => {
    const lang = langOf(deps.defaultSettings.digestLang)
    const logged = await logIbPlan(run, lang, { repos: deps.repos, ...ibNowOf(deps) })
    if (logged === 'blocked') return c.json({ error: 'ib-nothing-to-send' }, 409)
    try {
      const { delivery, recorded } = await sendIbOrdersFrom(deps.repos.ibDayLogRepo, run.id, logged, () => ({ deps: httpNotify(deps), plan: logged, lang }))
      return c.json({ logId: logged.logId, sent: recorded > 0, delivered: delivery === 'telegram' })
    } finally {
      logged.turn.done()
    }
  }))

  return r
}
