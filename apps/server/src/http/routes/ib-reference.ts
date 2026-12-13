import { langOf } from '@st/telegram/i18n'
import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { fetchIbReferenceResult } from '../../domain/ib/fetch-reference'
import { MORNING_PASS_AT, ibNowOf, nyNowOf } from '../../domain/ib/order-day'
import { ibMorningIdle } from '../../pipeline/ib-day'
import { replaceProvisional, type ReplaceEnv } from '../../wire/ib-premarket'
import { noticePremarketFraction } from '../../wire/ib-split-fraction'
import { holdSplitJumps } from '../../wire/ib-split-jump'
import { sendChangedOrders } from '../../wire/ib-orders'
import { httpNotify, ibRunParam, NOT_RESENT, resendAnswer } from './ib-entries'

/** What the replacement and the jump hold need, from the HTTP deps. */
export const httpReplaceEnv = (deps: HttpDeps): ReplaceEnv => ({
  repos: deps.repos, today: deps.today, now: deps.now, notify: httpNotify(deps), lang: langOf(deps.defaultSettings.digestLang),
})

export function ibReferenceRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  r.post('/runs/:id/reference', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    if (!run) return c.json({ error: 'not found' }, 404)
    if (!deps.askSplits) return c.json({ error: 'off' }, 503)
    // Before 04:30 the press does nothing, so it neither waits for a pass nor asks the provider.
    if (nyNowOf(deps).time < MORNING_PASS_AT) return c.json({ outcome: 'too-early', ...NOT_RESENT })
    await (deps.morningIdle ?? ibMorningIdle)()
    if (await deps.askSplits(run.ticker, nyNowOf(deps).today)) return c.json({ error: 'ib-split-pending' }, 409)
    const { outcome, storedNow } = await fetchIbReferenceResult(run, { repos: deps.repos, ...ibNowOf(deps), fetchPreMarketPrice: deps.fetchPreMarketPrice })
    // The price is the day's for every run on the ticker: when this press stored it, the runs it shows a split on are held before anything
    // is sent, and the others' provisional orders are replaced too (before 09:30).
    const env = httpReplaceEnv(deps)
    const runs = storedNow ? await deps.repos.ibRunRepo.list() : []
    const held = storedNow ? await holdSplitJumps(env, run.ticker, runs) : []
    if (storedNow) await noticePremarketFraction(env, run.ticker, runs, nyNowOf(deps).today)
    const pressed = held.includes(run.id)
    const sent = !pressed && outcome === 'stored' ? await sendChangedOrders(run, langOf(deps.defaultSettings.digestLang), {
      repos: deps.repos, ...ibNowOf(deps), notify: httpNotify(deps),
    }, { onlyReplace: true }) : null
    if (storedNow) {
      const others = runs.filter((o) => o.id !== run.id && !held.includes(o.id))
      await replaceProvisional(env, run.ticker, others)
    }
    return c.json({ outcome: pressed ? 'split-held' : outcome, ...resendAnswer(sent) })
  })

  return r
}
