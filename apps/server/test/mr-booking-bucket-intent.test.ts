import { describe, test, expect } from 'bun:test'
import { emptyState, applyBuyFill, type ISODate, type RunState } from '@st/core'
import { parseUsd } from '@st/core/money'
import { manualMrFill, type FillBookingDeps } from '../src/domain/mr/booking'
import { createApp } from '../src/http/app'
import { confirmMrPendingFill, ingestMrCapture, type PendingFillRow } from '../src/domain/mr/booking'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

const OLD: ISODate = '2026-11-20'
const T: ISODate = '2026-11-24'
const TODAY: ISODate = '2026-11-25'

async function setup(held: Array<[number, number, ISODate]> = [], tweak?: (s: RunState) => void) {
  const f = fakeRepos()
  const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
  let s = emptyState(10)
  for (const [idx, shares, on] of held) s = applyBuyFill(s, idx, shares, parseUsd('50.00'), 0, on)
  tweak?.(s)
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'intent', poolCents: 10_000_000, costPpm: 0, initialRunState: { buckets: s.buckets, cashCents: s.cashCents, closed: s.closed, ages: s.ages } })
  const buy = (bucketIdx: number | null | undefined, bucketIntent?: unknown, filledOn: ISODate = T) =>
    manualMrFill(runId, { side: 'buy', shares: 5, price: '50.00', filledOn, ...(bucketIdx === undefined ? {} : { bucketIdx }), ...(bucketIntent === undefined ? {} : { bucketIntent: bucketIntent as 'start' }) }, deps)
  const state = () => f.repos.bucketRepo.loadState(runId)
  const untouched = () => {
    expect(f._stores.fills).toEqual([])
    expect(f._stores.ledger).toEqual([])
  }
  return { f, runId, buy, state, untouched }
}

describe('a manual buy with a bucket intent', () => {
  test('start on a bucket another fill took is refused bucket-changed and books nothing', async () => {
    const s = await setup([[2, 10, OLD]])
    const before = await s.state()
    await expect(s.buy(2, 'start')).rejects.toMatchObject({ kind: 'bucket-changed' })
    s.untouched()
    expect(await s.state()).toEqual(before)
  })

  test('add to a bucket that was since emptied is refused bucket-changed and books nothing', async () => {
    const s = await setup()
    await expect(s.buy(2, 'add')).rejects.toMatchObject({ kind: 'bucket-changed' })
    s.untouched()
    expect((await s.state()).buckets[2]!.state).toBe('empty')
  })

  test('add to a bucket that is force_sell or was partly sold is refused bucket-changed', async () => {
    const forced = await setup([[2, 10, OLD]], (st) => { st.buckets[2]!.state = 'force_sell' })
    await expect(forced.buy(2, 'add')).rejects.toMatchObject({ kind: 'bucket-changed' })
    forced.untouched()
    const partly = await setup([[2, 10, OLD]], (st) => { st.closed.push({ index: 2, shares: 3, buyPrice: 500000n, soldPrice: 550000n, buyFeeCents: 0, sellFeeCents: 0, openedOn: OLD, closedOn: T }) })
    await expect(partly.buy(2, 'add')).rejects.toMatchObject({ kind: 'bucket-changed' })
    partly.untouched()
  })

  test('start on a still-empty bucket and add to a still-held one book as without an intent', async () => {
    const s = await setup([[3, 10, OLD]])
    await s.buy(2, 'start')
    await s.buy(3, 'add')
    expect(s.f._stores.fills).toMatchObject([{ bucketIdx: 2, shares: 5 }, { bucketIdx: 3, shares: 5 }])
    const st = await s.state()
    expect(st.buckets[2]).toMatchObject({ state: 'held', shares: 5, filledOn: T })
    expect(st.buckets[3]).toMatchObject({ state: 'held', shares: 15, filledOn: OLD })
  })

  test('without an intent a chosen held bucket still merges silently', async () => {
    const s = await setup([[2, 10, OLD]])
    await s.buy(2)
    expect((await s.state()).buckets[2]).toMatchObject({ shares: 15, filledOn: OLD })
    const none = await setup([[2, 10, OLD]])
    await none.buy(2, null)
    expect((await none.state()).buckets[2]).toMatchObject({ shares: 15, filledOn: OLD })
  })

  test('a bucket past the last one keeps bucket-not-found', async () => {
    const s = await setup()
    await expect(s.buy(10, 'start')).rejects.toMatchObject({ kind: 'bucket-not-found' })
    await expect(s.buy(10, 'add')).rejects.toMatchObject({ kind: 'bucket-not-found' })
    s.untouched()
  })

  test('an unknown intent, or an intent without a bucket, is invalid-bucket', async () => {
    const s = await setup([[2, 10, OLD]])
    await expect(s.buy(2, 'merge')).rejects.toThrow('invalid-bucket')
    await expect(s.buy(2, 7)).rejects.toThrow('invalid-bucket')
    await expect(s.buy(null, 'start')).rejects.toThrow('invalid-bucket')
    await expect(s.buy(undefined, 'add')).rejects.toThrow('invalid-bucket')
    s.untouched()
  })
})

describe('a pending confirm with a stale bucketIntent and keepImage', () => {
  test('is refused bucket-changed before the keep is written: the flag stays down and the row pending', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'keep', poolCents: 10_000_000, costPpm: 0, initialRunState: emptyState(10) })
    const png = { base64: Buffer.from('fake-png-bytes').toString('base64'), mime: 'image/png' }
    const out = await ingestMrCapture(runId, png, { ok: true, fills: [{ side: 'buy', ticker: 'AAPL', shares: 5, price: '50.00', fee: '0.05', date: T }] }, deps) as { pending: PendingFillRow[] }
    const pid = out.pending[0]!.id
    const captureId = out.pending[0]!.captureId!
    // Another fill takes bucket 3 (index 2) after the page read it as empty.
    await f.repos.bucketRepo.saveState(runId, applyBuyFill(emptyState(10), 2, 10, parseUsd('50.00'), 0, OLD))
    const keeps: number[] = []
    const setKeep = f.repos.captureImageRepo.setKeep
    f.repos.captureImageRepo.setKeep = async (id: number) => { keeps.push(id); await setKeep(id) }
    await expect(confirmMrPendingFill(pid, { bucketIdx: 2, bucketIntent: 'start' }, deps, { keepImage: true })).rejects.toMatchObject({ kind: 'bucket-changed' })
    expect(keeps).toEqual([])
    expect(f._stores.captureImages[0]).toMatchObject({ captureId, keep: false })
    expect(f._stores.pending.find((p: any) => p.id === pid)!.status).toBe('pending')
    expect(f._stores.fills).toEqual([])
  })
})

const snap = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))
const D = '2026-11-10' // makeDeps().today()
const SEED = { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: '2026-11-02' }] }

async function httpSetup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 100000, seed: SEED })
  const postFill = (body: Record<string, unknown>) =>
    app.request(`/api/mr/runs/${id}/fills`, { method: 'POST', body: JSON.stringify({ side: 'buy', shares: 5, price: '50.00', filledOn: D, ...body }), headers: { ...json, ...auth } })
  const addPending = () => f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 5, price: 500000n, fee: null, filledOn: D, status: 'pending' })
  const confirm = (pid: number, overrides: unknown) =>
    app.request(`/api/mr/pending/${pid}/confirm`, { method: 'POST', body: JSON.stringify({ overrides }), headers: { ...json, ...auth } })
  return { f, id, postFill, addPending, confirm }
}

describe('POST /api/mr/runs/:id/fills with a bucketIntent', () => {
  test('start on a held bucket is 409 bucket-changed and books nothing', async () => {
    const { f, id, postFill } = await httpSetup()
    const fills = f.fills.length
    const before = snap(f.states.get(id))
    const res = await postFill({ bucketIdx: 0, bucketIntent: 'start' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bucket-changed' })
    expect(f.fills).toHaveLength(fills)
    expect(snap(f.states.get(id))).toBe(before)
  })

  test('add to an empty bucket is 409 bucket-changed', async () => {
    const { f, postFill } = await httpSetup()
    const fills = f.fills.length
    const res = await postFill({ bucketIdx: 4, bucketIntent: 'add' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bucket-changed' })
    expect(f.fills).toHaveLength(fills)
  })

  test('start on an empty bucket and add to a held one book', async () => {
    const { f, postFill } = await httpSetup()
    expect((await postFill({ bucketIdx: 4, bucketIntent: 'start' })).status).toBe(200)
    expect((await postFill({ bucketIdx: 0, bucketIntent: 'add' })).status).toBe(200)
    expect(f.fills.filter((x) => x.side === 'buy' && x.source === 'manual')).toMatchObject([{ bucketIdx: 4 }, { bucketIdx: 0 }])
  })

  test('without an intent a start on a held bucket merges as before', async () => {
    const { f, id, postFill } = await httpSetup()
    expect((await postFill({ bucketIdx: 0 })).status).toBe(200)
    expect(f.states.get(id)!.buckets[0]!.shares).toBe(15)
  })

  test('a bad intent is 422 invalid-bucket', async () => {
    const { postFill } = await httpSetup()
    for (const body of [{ bucketIdx: 0, bucketIntent: 'merge' }, { bucketIntent: 'start' }]) {
      const res = await postFill(body)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'invalid-bucket' })
    }
  })
})

describe('POST /api/mr/pending/:id/confirm with a bucketIntent', () => {
  test('start on a held bucket is 409 bucket-changed, the row stays pending, nothing is written', async () => {
    const { f, id, addPending, confirm } = await httpSetup()
    const pid = await addPending()
    const fills = f.fills.length
    const before = snap(f.states.get(id))
    const res = await confirm(pid, { bucketIdx: 0, bucketIntent: 'start' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bucket-changed' })
    expect(f.fills).toHaveLength(fills)
    expect(snap(f.states.get(id))).toBe(before)
    expect((await f.repos.pendingRepo.listPending()).map((p) => p.id)).toContain(pid)
  })

  test('add to an empty bucket is 409 bucket-changed and the row stays pending', async () => {
    const { f, addPending, confirm } = await httpSetup()
    const pid = await addPending()
    const res = await confirm(pid, { bucketIdx: 4, bucketIntent: 'add' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bucket-changed' })
    expect((await f.repos.pendingRepo.listPending()).map((p) => p.id)).toContain(pid)
  })

  test('start on an empty bucket and add to a held one confirm', async () => {
    const { f, id, addPending, confirm } = await httpSetup()
    expect((await confirm(await addPending(), { bucketIdx: 4, bucketIntent: 'start' })).status).toBe(200)
    expect((await confirm(await addPending(), { bucketIdx: 0, bucketIntent: 'add' })).status).toBe(200)
    expect(f.states.get(id)!.buckets[4]!.state).toBe('held')
    expect(f.states.get(id)!.buckets[0]!.shares).toBe(15)
  })

  test('without an intent a chosen held bucket merges as before', async () => {
    const { f, id, addPending, confirm } = await httpSetup()
    expect((await confirm(await addPending(), { bucketIdx: 0 })).status).toBe(200)
    expect(f.states.get(id)!.buckets[0]!.shares).toBe(15)
  })

  test('a bad intent is 422 invalid-bucket and the row stays pending', async () => {
    const { f, addPending, confirm } = await httpSetup()
    const pid = await addPending()
    const res = await confirm(pid, { bucketIdx: 0, bucketIntent: 'merge' })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'invalid-bucket' })
    expect((await f.repos.pendingRepo.listPending()).map((p) => p.id)).toContain(pid)
  })
})
