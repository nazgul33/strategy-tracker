import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { parseBarTickers } from '../../domain/bar-tickers'
import { parseVisionTimeoutSec } from '../../wire/deps'

const has = (body: unknown, k: string): boolean => Object.prototype.hasOwnProperty.call(body ?? {}, k)
/** A text field as typed: trimmed, null and absent as ''. */
const text = (v: unknown): string => (v == null ? '' : String(v).trim())

export function settingsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { settingsRepo } = deps.repos
  r.get('/settings', async (c) => {
    // `vision()` reads the table and refreshes the cache, and a failed read throws (500): the page never shows unverified values as current
    await deps.live.vision()
    return c.json({ ...deps.live.snapshot(), defaultCostPpm: deps.defaultSettings.defaultCostPpm })
  })
  r.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const digestLang = has(body, 'digestLang') ? text(body.digestLang) : null
    if (digestLang !== null && digestLang !== '' && digestLang !== 'en' && digestLang !== 'ko') {
      return c.json({ error: 'invalid digestLang' }, 400)
    }
    const timeoutSec = has(body, 'visionTimeoutSec') ? parseVisionTimeoutSec(body.visionTimeoutSec) : null
    if (has(body, 'visionTimeoutSec') && timeoutSec === null) {
      return c.json({ error: 'invalid visionTimeoutSec' }, 400)
    }
    const barTickers = has(body, 'barTickers') ? parseBarTickers(body.barTickers) : null
    if (has(body, 'barTickers') && barTickers === null) {
      return c.json({ error: 'invalid barTickers' }, 400)
    }
    const sets: Record<string, string> = {}
    const removes: string[] = []
    // an empty or null override is deleted, so the environment's value applies again
    const override = (k: string, v: string): void => { if (v === '') removes.push(k); else sets[k] = v }
    if (has(body, 'visionBaseUrl')) override('visionBaseUrl', text(body.visionBaseUrl).replace(/\/+$/, ''))
    if (has(body, 'visionModel')) override('visionModel', text(body.visionModel))
    if (digestLang !== null) override('digestLang', digestLang)
    // an empty key keeps the stored one; only null deletes it
    if (has(body, 'visionApiKey')) {
      if (body.visionApiKey === null) removes.push('visionApiKey')
      else if (text(body.visionApiKey) !== '') sets.visionApiKey = text(body.visionApiKey)
    }
    if (timeoutSec !== null) sets.visionTimeoutSec = String(timeoutSec)
    if (barTickers !== null) sets.barTickers = barTickers.join(',')
    await settingsRepo.setMany(sets, removes)
    await deps.settingsSaved?.()
    return c.json({ ok: true })
  })
  return r
}
