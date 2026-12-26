import { Hono } from 'hono'
import { emptyState, isIsoDate, seededPoolCents } from '@st/core'
import { parseUsd } from '@st/core/money'
import { seedMrRun } from '../../domain/mr/booking'
import type { HttpDeps } from '../app'
import { MrNameTakenError } from '../../domain/repo-types'
import { prepareBroker, RunBrokerRefusal } from '../../domain/broker/run-broker'
import { isValidPpm, isValidCutLossPpm, isValidCostPpm } from '../../domain/ppm'

// booking.seedMrRun overwrites state.cashCents unconditionally, so a seed
// missing (or with a fractional/negative) cashCents bricks the run server-side.
function validSeed(seed: any, bucketCount: number): boolean {
  if (typeof seed !== 'object' || seed === null || Array.isArray(seed)) return false
  if (!Number.isInteger(seed.cashCents) || seed.cashCents < 0) return false
  if (!Array.isArray(seed.buckets) || seed.buckets.length > bucketCount) return false
  for (const b of seed.buckets) {
    if (typeof b !== 'object' || b === null) return false
    if (!Number.isInteger(b.shares) || b.shares <= 0) return false
    if (typeof b.buyPrice !== 'string') return false
    let price: bigint
    try {
      price = parseUsd(b.buyPrice)
    } catch {
      return false
    }
    if (price < 0n) return false
    if (!isIsoDate(b.filledOn)) return false
  }
  return true
}

export function mrRunsCreateRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.post('/runs', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const name = body?.name
    const ticker = body?.ticker
    const costPpm = body?.costPpm === undefined ? deps.defaultSettings.defaultCostPpm : body.costPpm
    const poolCents = body?.poolCents
    if (typeof name !== 'string' || name.trim() === '') return c.json({ error: 'invalid name' }, 400)
    if (typeof ticker !== 'string' || ticker.trim() === '') return c.json({ error: 'invalid ticker' }, 400)
    if (!isValidCostPpm(costPpm)) return c.json({ error: 'invalid costPpm' }, 400)
    if (!Number.isInteger(poolCents) || poolCents <= 0) return c.json({ error: 'invalid poolCents' }, 400)
    const buyGapPpm = body?.buyGapPpm ?? 0
    const sellGapPpm = body?.sellGapPpm ?? 0
    if (!isValidPpm(buyGapPpm)) return c.json({ error: 'invalid buyGapPpm' }, 400)
    if (!isValidPpm(sellGapPpm)) return c.json({ error: 'invalid sellGapPpm' }, 400)
    const cutLossPpm = body?.cutLossPpm ?? 0
    if (!isValidCutLossPpm(cutLossPpm)) return c.json({ error: 'invalid cutLossPpm' }, 400)
    const params = body?.params
    let bucketCount = 10
    if (params != null) {
      if (typeof params !== 'object' || Array.isArray(params)) return c.json({ error: 'invalid params' }, 400)
      const keys = Object.keys(params)
      for (const k of keys) {
        if (k !== 'bucketCount') return c.json({ error: 'unsupported param' }, 400)
      }
      if (params.bucketCount != null) {
        if (!Number.isInteger(params.bucketCount) || params.bucketCount <= 0) return c.json({ error: 'invalid bucketCount' }, 400)
        bucketCount = params.bucketCount
      }
    }
    const seed = body?.seed
    if (seed && !validSeed(seed, bucketCount)) return c.json({ error: 'invalid seed' }, 400)
    // A seeded run's pool is its typed cash plus its holdings at cost, so the cash its history derives equals the cash the seed stores.
    const runPoolCents = seed ? seededPoolCents(seed).poolCents : poolCents
    if (runPoolCents <= 0) return c.json({ error: 'invalid seed' }, 400)
    if (seed && seed.buckets.some((b: { filledOn: string }) => b.filledOn > deps.today())) return c.json({ error: 'fill-date-in-future' }, 422)
    const state = emptyState(bucketCount)
    state.cashCents = runPoolCents
    let id: number
    try {
      const brokerAccountId = await prepareBroker(deps.runBroker, body, ticker)
      id = await deps.repos.runRepo.create({
        strategyKey: 'mean-reversion', ticker, name, poolCents: runPoolCents, costPpm, buyGapPpm, sellGapPpm, cutLossPpm, initialRunState: state,
        ...(brokerAccountId === undefined ? {} : { brokerAccountId }),
      })
    } catch (e) {
      if (e instanceof RunBrokerRefusal) return c.json({ error: e.code }, e.status)
      if (e instanceof MrNameTakenError) return c.json({ error: 'name-taken' }, 409)
      throw e
    }
    if (seed) {
      await seedMrRun(id, seed, { repos: deps.repos, today: deps.today() })
    }
    return c.json({ id, poolCents: runPoolCents }, 201)
  })
  return r
}
