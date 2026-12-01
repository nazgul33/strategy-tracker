import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { parseBarTickers } from '../../domain/bar-tickers'
import { parseVisionTimeoutSec, resolveVisionTimeoutMs } from '../../wire/deps'

export function settingsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/settings', async (c) => {
    const db = await deps.repos.settingsRepo.getAll()
    const out: any = {
      visionBaseUrl: db.visionBaseUrl ?? deps.defaultSettings.visionBaseUrl,
      visionModel: db.visionModel ?? deps.defaultSettings.visionModel,
      digestLang: db.digestLang ?? deps.defaultSettings.digestLang,
      defaultCostPpm: deps.defaultSettings.defaultCostPpm,
      visionTimeoutSec: resolveVisionTimeoutMs(db.visionTimeoutSec) / 1000,
      hasVisionApiKey: Object.prototype.hasOwnProperty.call(db, 'visionApiKey'),
      barTickers: parseBarTickers(db.barTickers ?? '') ?? [],
    }
    // ensure no key value leaked
    return c.json(out)
  })
  r.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const allowed = ['visionBaseUrl', 'visionModel', 'digestLang', 'visionApiKey', 'visionTimeoutSec', 'barTickers']
    // validate digestLang
    if (body?.digestLang != null && body.digestLang !== 'en' && body.digestLang !== 'ko') {
      return c.json({ error: 'invalid digestLang' }, 400)
    }
    // validate visionTimeoutSec before anything is written
    const hasTimeout = Object.prototype.hasOwnProperty.call(body ?? {}, 'visionTimeoutSec')
    const timeoutSec = hasTimeout ? parseVisionTimeoutSec(body.visionTimeoutSec) : null
    if (hasTimeout && timeoutSec === null) {
      return c.json({ error: 'invalid visionTimeoutSec' }, 400)
    }
    // validate barTickers before anything is written
    const hasBarTickers = Object.prototype.hasOwnProperty.call(body ?? {}, 'barTickers')
    const barTickers = hasBarTickers ? parseBarTickers(body.barTickers) : null
    if (hasBarTickers && barTickers === null) {
      return c.json({ error: 'invalid barTickers' }, 400)
    }
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(body ?? {}, k)) {
        const v = body[k]
        if (k === 'visionTimeoutSec') {
          await deps.repos.settingsRepo.set(k, String(timeoutSec))
        } else if (k === 'barTickers') {
          await deps.repos.settingsRepo.set(k, (barTickers ?? []).join(','))
        } else if (k === 'visionApiKey') {
          // empty values clear settings except visionApiKey, which is ignored when empty
          if (v === '' || v == null) continue
          await deps.repos.settingsRepo.set(k, String(v))
        } else {
          await deps.repos.settingsRepo.set(k, String(v ?? ''))
        }
      }
    }
    return c.json({ ok: true })
  })
  return r
}