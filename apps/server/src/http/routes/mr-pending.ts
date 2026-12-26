import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { DomainError } from '@st/core'
import { confirmMrPendingFill, rejectMrPendingFill, type BookingDeps } from '../../domain/mr/booking'
import { editMrPendingFill } from '../../domain/mr/pending-edit'
import { confirmCheckedMr } from '../../domain/mr/confirm-checked'
import { mrPendingView } from '../../domain/mr/pending-view'
import { PressAborted, readPressBody } from '../../domain/pending-press'
import { pendingEvidence, readOf } from '../../domain/pending-evidence'
import { loadStateOrNull, pendingPicks } from '../../domain/mr/pending-picks'
import { isEditedRead } from '../../domain/vision-records'
import type { CaptureReadRow } from '../../domain/vision-records-types'
import { fillBookingDeps } from '../mr-booking-deps'
import { parseId } from '../params'
import { refusalStatus } from '../split-conflict'

// null for a row with no read (captured before reads were recorded), as opposed
// to an object with null fields ("vision missed that field").
function detectedDto(read: CaptureReadRow | undefined) {
  if (read === undefined) return null
  return {
    side: read.side,
    shares: read.shares,
    price: read.price,
    filledOn: read.filledOn,
    fee: read.fee,
    orderType: read.orderType,
    orderPrice: read.orderPrice,
    orderedShares: read.orderedShares,
  }
}

export function mrPendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/pending', async (c) => {
    const rows = await deps.repos.pendingRepo.listPending()
    const withImage = await deps.repos.captureImageRepo.existingIds(rows.map((p) => p.captureId).filter((id) => id != null) as number[])
    const reads = await pendingEvidence('mr', rows, deps.repos)
    const today = deps.today()
    const perRun = new Map(await Promise.all(
      [...new Set<number>(rows.map((p) => p.runId))].map(async (runId) => {
        const run = await deps.repos.runRepo.get(runId)
        const state = run ? await loadStateOrNull(deps.repos, runId) : null
        const picks = await pendingPicks(deps.repos, runId, rows.filter((p) => p.runId === runId).map((p) => ({ ...p, read: reads.get(p.id) })), today, state)
        return [runId, { costPpm: run?.costPpm ?? deps.defaultSettings.defaultCostPpm, runClosed: run?.status === 'closed', picks }] as const
      }),
    ))
    return c.json(jsonBig(rows.map((p) => {
      const read = readOf(reads.get(p.id))
      const { costPpm, runClosed, picks } = perRun.get(p.runId)!
      const pick = picks.get(p.id)!
      return {
        ...p,
        hasImage: p.captureId != null && withImage.has(p.captureId),
        detected: detectedDto(read),
        // The row as it stands against what was read: an edit (`PUT /api/mr/pending/:id`) changes the row, never the read.
        edited: read !== undefined && isEditedRead(read, { side: p.side, shares: p.shares, price: p.price, filledOn: p.filledOn, fee: p.fee, orderPrice: read.orderPrice }, p.fee !== read.fee),
        costPpm,
        // a closed run's rows can be rejected, not confirmed
        runClosed,
        heldBuckets: pick.held,
        // judged on the state aged to today, the page's reading
        mergeableBuckets: pick.mergeable,
        emptyBuckets: pick.empty,
        needsBucket: pick.needsBucket,
        today,
      }
    })))
  })
  r.get('/pending/view', async (c) => {
    const raw = c.req.query('runId')
    const runId = raw === undefined ? undefined : parseId(raw)
    if (runId === null) return c.json({ error: 'not-found' }, 404)
    return c.json(jsonBig(await mrPendingView({ repos: deps.repos, today: deps.today() as BookingDeps['today'], defaultCostPpm: deps.defaultSettings.defaultCostPpm }, runId)))
  })
  // The press (D18, D20): 404 for an unknown run or a malformed id, 422 `invalid-body`, 409 `run-closed` before the first day; each day is written whole or
  // refused whole in one transaction and answered 200 with `days` and `ask: null`. An error that is no refusal is 500 after the days before it were written.
  r.post('/runs/:id/pending/confirm-checked', async (c) => {
    const id = parseId(c.req.param('id'))
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (id === null || run === null) return c.json({ error: 'not found' }, 404)
    let body
    try {
      body = readPressBody(await c.req.json().catch(() => ({})), 'mr')
    } catch (e) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      throw e
    }
    if (run.status === 'closed') return c.json({ error: 'run-closed' }, 409)
    try {
      return c.json(jsonBig(await confirmCheckedMr(id, body, {
        ...fillBookingDeps(deps), repos: deps.repos, inTransaction: deps.inTransaction, defaultCostPpm: deps.defaultSettings.defaultCostPpm,
      })))
    } catch (e) {
      throw e instanceof PressAborted ? e.cause : e
    }
  })
  r.put('/pending/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'not-found' }, 404)
    const body = await c.req.json().catch(() => ({}))
    try {
      await editMrPendingFill(id, body, { repos: deps.repos, today: deps.today() })
    } catch (e: any) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, e.kind === 'not-found' ? 404 : e.kind === 'not-pending' ? 409 : refusalStatus(e))
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    return c.body(null, 204)
  })
  r.post('/pending/:id/confirm', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'not-pending' }, 409)
    const body = await c.req.json().catch(() => ({}))
    const overrides = body?.overrides ?? null
    try {
      await confirmMrPendingFill(id, overrides, fillBookingDeps(deps), { keepImage: body?.keepImage === true })
    } catch (e: any) {
      if (e?.message === 'ticker-mismatch') return c.json({ error: 'ticker-mismatch' }, 409)
      if (e?.message === 'pending-not-pending' || e?.message === 'pending-not-found-or-not-pending') return c.json({ error: 'not-pending' }, 409)
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    return c.json({ ok: true })
  })
  r.post('/pending/:id/reject', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'not-pending' }, 409)
    const body = await c.req.json().catch(() => ({}))
    let rejected: boolean
    try {
      rejected = await rejectMrPendingFill(id, fillBookingDeps(deps), { keepImage: body?.keepImage === true })
    } catch (e: any) {
      if (e?.message === 'pending-not-pending' || e?.message === 'pending-not-found-or-not-pending') return c.json({ error: 'not-pending' }, 409)
      if (e instanceof DomainError) return c.json({ error: e.kind }, 422)
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    if (!rejected) return c.json({ error: 'not-pending' }, 409)
    return c.json({ ok: true })
  })
  return r
}
