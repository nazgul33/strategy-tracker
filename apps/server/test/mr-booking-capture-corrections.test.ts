import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { ExtractResult, RawFill } from '@st/ingest'
import { ingestMrCapture, type BookingDeps, type CaptureConflict } from '../src/domain/mr/booking'
import { fakeRepos } from './booking-fakes'

type BookedConflict = Extract<CaptureConflict, { matchedKind: 'booked' }>

describe('capture corrections', () => {
  const setup = async (name: string) => {
    const f = fakeRepos()
    const deps: BookingDeps = { repos: f.repos, today: '2026-11-15' }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name, poolCents: 1_000_000, costPpm: 100 })
    return { f, deps, runId }
  }
  const img = (b64: string) => ({ base64: b64, mime: 'image/png' })
  const ext = (...fills: RawFill[]): ExtractResult => ({ ok: true, fills })
  const seedFill = async (f: any, runId: number, side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => {
    await f.repos.fillRepo.insert({ runId, bucketIdx: 0, side, ticker: 'SOXL', shares, price: parseUsd(price), fee: 0, filledOn, source: 'capture' })
  }
  const corrId = (c: BookedConflict): number => {
    if (c.correction?.id == null) throw new Error('conflict has no correction id')
    return c.correction.id
  }
  const sell44 = (price: string, fee?: string): RawFill =>
    fee === undefined
      ? { side: 'sell', ticker: 'SOXL', shares: 44, price, date: '2026-11-11' }
      : { side: 'sell', ticker: 'SOXL', shares: 44, price, fee, date: '2026-11-11' }

  test('booked-fill conflict creates one open correction with a full snapshot', async () => {
    const { f, deps, runId } = await setup('corr1')
    await seedFill(f, runId, 'sell', 44, '66.03', '2026-11-11')
    const out = await ingestMrCapture(runId, img('CORR-1'), ext(sell44('64.07', '2.03')), deps) as { conflicts: BookedConflict[] }
    expect(f._stores.corrections.length).toBe(1)
    const row = f._stores.corrections[0]!
    expect(row).toMatchObject({
      runId, fillId: f._stores.fills[0]!.id, side: 'sell', ticker: 'SOXL', bookedShares: 44, bookedFilledOn: '2026-11-11',
      bookedPrice: parseUsd('66.03'), bookedFee: 0, proposedPrice: parseUsd('64.07'), proposedFee: 203,
      captureId: f._stores.captures[0]!.id, status: 'open',
    })
    expect(out.conflicts).toEqual([{
      side: 'sell', ticker: 'SOXL', shares: 44, extractedPrice: '64.07', filledOn: '2026-11-11',
      matchedKind: 'booked', bookedId: f._stores.fills[0]!.id, bookedPrice: '66.03',
      extractedFee: '2.03', correction: { id: row.id, status: 'open' },
    }])
    expect(f._stores.pending.length).toBe(0)
  })

  // A second screenshot of the booked sell (66.03, first read at 64.07): the earlier correction is `decided`, the fill is
  // perhaps hand-edited to 64.70, then `price` is read. `reused` is the status of the earlier correction when it stands.
  test.each<[string, 'dismissed' | 'applied' | null, boolean, string, 'open' | 'dismissed' | null]>([
    ['a second screenshot with the same conflict reuses the open correction', null, false, '64.07', 'open'],
    ['dismissed correction is never re-proposed for the same price', 'dismissed', false, '64.07', 'dismissed'],
    ['a different price after dismiss creates a new correction', 'dismissed', false, '64.70', null],
    ['a stale open correction is not reused', null, true, '64.07', null],
    ['a dismissal stops applying after the fill is hand-edited', 'dismissed', true, '64.07', null],
    ['an applied correction does not suppress a new one', 'applied', false, '64.07', null],
  ])('%s', async (_name, decided, edited, price, reused) => {
    const { f, deps, runId } = await setup('corr2')
    await seedFill(f, runId, 'sell', 44, '66.03', '2026-11-11')
    const a = await ingestMrCapture(runId, img('CORR-2A'), ext(sell44('64.07')), deps) as { conflicts: BookedConflict[] }
    const firstId = corrId(a.conflicts[0]!)
    if (decided !== null) expect(await f.repos.correctionRepo.decide(firstId, decided)).toBe(true)
    if (edited) await f.repos.fillRepo.update(runId, f._stores.fills[0]!.id, { price: parseUsd('64.70') })
    const b = await ingestMrCapture(runId, img('CORR-2B'), ext(sell44(price)), deps) as { conflicts: BookedConflict[] }
    if (reused !== null) {
      expect(f._stores.corrections.length).toBe(1)
      expect(b.conflicts[0]!.correction).toEqual({ id: firstId, status: reused })
      return
    }
    expect(f._stores.corrections.length).toBe(2)
    const createdId = corrId(b.conflicts[0]!)
    expect(createdId).not.toBe(firstId)
    expect(b.conflicts[0]!.correction!.status).toBe('open')
    expect(f._stores.corrections.find((x) => x.id === createdId)).toMatchObject({ bookedPrice: parseUsd(edited ? '64.70' : '66.03'), proposedPrice: parseUsd(price), status: 'open' })
  })

  test('a fresh open correction wins over a fresh dismissed one', async () => {
    const { f, deps, runId } = await setup('corr14')
    await seedFill(f, runId, 'sell', 44, '66.03', '2026-11-11')
    const fill = f._stores.fills[0]!
    const snapshot = {
      runId, fillId: fill.id, captureId: null, side: 'sell' as const, ticker: 'SOXL', bookedShares: 44,
      bookedFilledOn: '2026-11-11', bookedPrice: parseUsd('66.03'), bookedFee: 0, proposedPrice: parseUsd('64.07'), proposedFee: null,
    }
    const dismissedId = await f.repos.correctionRepo.insert(snapshot)
    expect(await f.repos.correctionRepo.decide(dismissedId, 'dismissed')).toBe(true)
    const openId = await f.repos.correctionRepo.insert(snapshot)
    const out = await ingestMrCapture(runId, img('CORR-14'), ext(sell44('64.07')), deps) as { conflicts: BookedConflict[] }
    expect(out.conflicts[0]!.correction).toEqual({ id: openId, status: 'open' })
    expect(corrId(out.conflicts[0]!)).not.toBe(dismissedId)
    expect(f._stores.corrections.length).toBe(2)
  })

  test('a conflict whose booked fill vanished reports fill-gone and records nothing', async () => {
    const { f, deps, runId } = await setup('corr13')
    await seedFill(f, runId, 'sell', 44, '66.03', '2026-11-11')
    // The matcher reads the list first; every later read (the recorder's) sees the fill gone.
    const real = f.repos.fillRepo.listForRun.bind(f.repos.fillRepo)
    let calls = 0
    f.repos.fillRepo.listForRun = async (id: number) => (calls++ === 0 ? real(id) : [])
    const out = await ingestMrCapture(runId, img('CORR-13'), ext(sell44('64.07')), deps) as { conflicts: BookedConflict[] }
    expect(out.conflicts[0]!.correction).toEqual({ id: null, status: 'fill-gone' })
    expect(f._stores.corrections.length).toBe(0)
  })

  test('fee-only difference creates no correction', async () => {
    const { f, deps, runId } = await setup('corr7')
    await seedFill(f, runId, 'sell', 44, '64.07', '2026-11-11')
    const out = await ingestMrCapture(runId, img('CORR-7'), ext(sell44('64.07', '2.03')), deps)
    expect(out).toBe('duplicate')
    expect(f._stores.corrections.length).toBe(0)
  })
})
