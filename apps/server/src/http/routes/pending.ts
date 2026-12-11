import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { DomainError, isMergeableBucket, type RunState } from '@st/core'
import { ageState } from '@st/strategies'
import { confirmPendingFill, rejectPendingFill } from '../../domain/booking'
import { evidenceOf } from '../../domain/order-type'
import { rowsNeedingBucket } from '../../domain/pending-flags'
import type { PendingRow } from '../../domain/repo-types'
import { fillBookingDeps } from '../booking-deps'
import { parseId } from '../params'
import { isSplitConflict } from '../split-conflict'

// null for a row captured before the snapshot existed ("predates it"), as opposed
// to an object with null fields ("vision missed that field").
function detectedDto(row: PendingRow) {
  if (row.detectedAt == null) return null
  return { side: row.detectedSide ?? null, shares: row.detectedShares ?? null, price: row.detectedPrice ?? null, filledOn: row.detectedFilledOn ?? null, fee: row.detectedFee ?? null, orderType: row.detectedOrderType ?? null, orderPrice: row.detectedOrderPrice ?? null, orderedShares: row.detectedOrderedShares ?? null }
}

function heldBucketsOf(state: RunState): Array<{ index: number; shares: number }> {
  return state.buckets.filter((b) => b.state !== 'empty').map((b) => ({ index: b.index, shares: b.shares })).sort((a, b) => a.index - b.index)
}

// The held buckets a buy can be added to: held, not force-sell (as of today, the page's reading), not partly sold.
function mergeableBucketsOf(state: RunState): Array<{ index: number; shares: number }> {
  return heldBucketsOf(state).filter((b) => isMergeableBucket(state, b.index))
}

export function pendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/pending', async (c) => {
    const rows = await deps.repos.pendingRepo.listPending()
    const withImage = await deps.repos.captureImageRepo.existingIds(rows.map((p) => p.captureId).filter((id) => id != null) as number[])
    const today = deps.today()
    const perRun = new Map(await Promise.all(
      [...new Set<number>(rows.map((p) => p.runId))].map(async (runId) => {
        const run = await deps.repos.runRepo.get(runId)
        const state = run ? await deps.repos.bucketRepo.loadState(runId) : null
        const flagRows = rows.filter((p) => p.runId === runId).map((p) => ({ id: p.id, side: p.side, shares: p.shares, price: p.price, filledOn: p.filledOn, evidence: evidenceOf(p) }))
        const needingBucket = state
          ? await rowsNeedingBucket(deps.repos, runId, flagRows, today, state)
          : new Set<number>()
        return [runId, { costPpm: run?.costPpm ?? deps.defaultSettings.defaultCostPpm, heldBuckets: state ? heldBucketsOf(state) : [], mergeableBuckets: state ? mergeableBucketsOf(ageState(state, today)) : [], needingBucket }] as const
      }),
    ))
    return c.json(jsonBig(rows.map((p) => {
      // feeOverride is server-internal (boot-repair bookkeeping), so it is dropped with the detected* fields.
      const { detectedSide, detectedShares, detectedPrice, detectedFilledOn, detectedFee, detectedOrderType, detectedOrderPrice, detectedOrderedShares, detectedAt, feeOverride, ...row } = p
      const { costPpm, heldBuckets, mergeableBuckets, needingBucket } = perRun.get(p.runId)!
      return {
        ...row,
        hasImage: p.captureId != null && withImage.has(p.captureId),
        detected: detectedDto(p),
        costPpm,
        heldBuckets,
        mergeableBuckets,
        needsBucket: needingBucket.has(p.id),
        today,
      }
    })))
  })
  r.post('/pending/:id/confirm', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'not-pending' }, 409)
    const body = await c.req.json().catch(() => ({}))
    const overrides = body?.overrides ?? null
    let archived: boolean
    try {
      ({ archived } = await confirmPendingFill(id, overrides, fillBookingDeps(deps), { keepImage: body?.keepImage === true }))
    } catch (e: any) {
      if (e?.message === 'ticker-mismatch') return c.json({ error: 'ticker-mismatch' }, 409)
      if (e?.message === 'pending-not-pending' || e?.message === 'pending-not-found-or-not-pending') return c.json({ error: 'not-pending' }, 409)
      if (e instanceof DomainError) return c.json({ error: e.kind }, isSplitConflict(e) ? 409 : 422)
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    return c.json({ ok: true, archived })
  })
  r.post('/pending/:id/reject', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'not-pending' }, 409)
    const body = await c.req.json().catch(() => ({}))
    let rejected: { archived: boolean } | null
    try {
      rejected = await rejectPendingFill(id, fillBookingDeps(deps), { keepImage: body?.keepImage === true })
    } catch (e: any) {
      if (e?.message === 'pending-not-pending' || e?.message === 'pending-not-found-or-not-pending') return c.json({ error: 'not-pending' }, 409)
      if (e instanceof DomainError) return c.json({ error: e.kind }, 422)
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    if (!rejected) return c.json({ error: 'not-pending' }, 409)
    return c.json({ ok: true, archived: rejected.archived })
  })
  return r
}
