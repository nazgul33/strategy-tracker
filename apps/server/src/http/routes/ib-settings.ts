import { Hono } from 'hono'
import { DomainError } from '@st/core'
import type { HttpDeps } from '../app'
import { IbNotFoundError } from '../../domain/ib/entry'
import { nyNowOf } from '../../domain/ib/order-day'
import { takeBackReverseChange } from '../../domain/ib/reverse-take-back'
import { IbBadInput, parseIbSettings, updateIbSettings } from '../../domain/ib/runs'
import { checkIbSettings, reverseChoiceApplies } from '../../domain/ib/settings-check'
import { realDay } from '../../sim/ib-sim-run'
import { sendChangedOrders } from '../../wire/ib-orders'
import { ibRunParam } from './ib-entries'

const NOT_FOUND = { error: 'not found' }

export function ibSettingsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const readDeps = () => ({ repos: deps.repos, now: nyNowOf(deps) })

  r.post('/runs/:id/settings/check', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    if (!run) return c.json(NOT_FOUND, 404)
    const body = await c.req.json().catch(() => ({}))
    try {
      const { settings, costPpm } = parseIbSettings(body, null)
      return c.json(await checkIbSettings(run, settings, costPpm!, readDeps()))
    } catch (e) {
      if (e instanceof IbBadInput) return c.json({ error: e.message }, 400)
      throw e
    }
  })

  r.post('/runs/:id/settings', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    if (!run) return c.json(NOT_FOUND, 404)
    const body = await c.req.json().catch(() => ({}))
    const reverseFrom = body?.reverseFrom
    if (reverseFrom !== undefined && reverseFrom !== 'now' && reverseFrom !== 'next') return c.json({ error: 'invalid reverseFrom' }, 400)
    // One clock reading for the whole request: the judgement, the save and the resend share one order day.
    const read = readDeps()
    // Whether the choice meant anything is read under the save's own lock, from the run as it stood before the save.
    let honoured = false
    try {
      const { settings, costPpm } = parseIbSettings(body, null)
      const saved = await updateIbSettings(
        run.id, settings, costPpm!, read, reverseFrom === 'next' ? 'next-day' : 'order-day',
        reverseFrom === undefined ? undefined : async (locked) => { honoured = await reverseChoiceApplies(locked, read); return honoured },
      )
      if (!saved) return c.json(NOT_FOUND, 404)
    } catch (e) {
      if (e instanceof IbBadInput) return c.json({ error: e.message }, 400)
      throw e
    }
    if (reverseFrom !== 'now') return c.body(null, 204)
    const resent = honoured && await sendChangedOrders(run, deps.defaultSettings.digestLang, {
      ...read, notify: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
    }, { onlyReplace: true })
    return c.json({ resent })
  })

  r.delete('/runs/:id/reverse-changes/:date', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    const date = c.req.param('date') ?? ''
    if (!run || !realDay(date)) return c.json(NOT_FOUND, 404)
    try {
      await takeBackReverseChange(run, date, readDeps())
      return c.body(null, 204)
    } catch (e) {
      if (e instanceof IbNotFoundError) return c.json(NOT_FOUND, 404)
      if (e instanceof DomainError) return c.json({ error: e.kind }, 409)
      throw e
    }
  })

  return r
}
