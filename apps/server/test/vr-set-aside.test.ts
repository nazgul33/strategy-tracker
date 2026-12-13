import { describe, test, expect } from 'bun:test'
import { DomainError } from '@st/core'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { bringBackSetAside, confirmVrPending, listSetAside, listVrPending } from '../src/domain/vr/pending'
import { VrNotFoundError } from '../src/domain/vr/booking'
import { fill, img, setup, TODAY } from './vr-reads-fixture'

type S = Awaited<ReturnType<typeof setup>>

/** A booked fill the screenshot's fill is taken as the same as (a guess drop), so its read is set aside. */
async function setAside(s: S, n = 1) {
  const fillId = await s.book('buy', 3, 443_900n, '2026-11-09')
  await s.take(img(n), [fill({ fee: '0.32' })])
  return { fillId, read: s.reads.find((r) => r.disposition === 'set-aside')! }
}
const otherRun = async (s: S) => {
  const id = await s.repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr2', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  return (await s.repos.vrRunRepo.get(id))!
}
const kindOf = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e instanceof DomainError ? e.kind : e instanceof VrNotFoundError ? 'not-found' : e }
  return 'resolved'
}

describe('the Set aside list', () => {
  test('lists a set-aside read with its values, what it was matched against, its day and its screenshot', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    expect(await listSetAside(s.run, s.deps)).toEqual([{
      readId: read.id, captureId: read.captureId!, side: 'buy', shares: 3, price: 443_900n, fee: 32, filledOn: '2026-11-09', orderPrice: null, setAsideUntil: '2026-11-16', hasImage: true,
      matched: { kind: 'booked', day: '2026-11-09', shares: 3, price: 443_900n, orderPrice: null },
    }])
  })

  test('stops listing a read once its day has passed, and lists no read of another run', async () => {
    const s = await setup()
    await setAside(s)
    expect(await listSetAside(s.run, { ...s.deps, today: '2026-11-17' })).toEqual([])
    expect(await listSetAside(await otherRun(s), s.deps)).toEqual([])
  })
})

describe('bringBackSetAside', () => {
  test('creates a waiting row marked as a possible duplicate of the matched entry and links the read to it', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    const { pendingId } = await bringBackSetAside(s.run, read.id, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, pendingId)).toMatchObject({
      status: 'pending', captureId: read.captureId, side: 'buy', shares: 3, price: 443_900n, fee: 32, filledOn: '2026-11-09', dateRead: true,
      dupPrice: 443_900n, dupKind: 'booked', dupOn: '2026-11-09', dupShares: 3, dupOrderPrice: null,
    })
    expect(s.reads.find((r) => r.id === read.id)).toMatchObject({ disposition: 'row', pendingStrategy: 'vr', pendingId })
    expect(await listSetAside(s.run, s.deps)).toEqual([])
    expect((await listVrPending(s.run, s.deps)).map((r) => [r.id, r.dupOf?.kind, r.hasImage])).toEqual([[pendingId, 'booked', true]])
  })

  test('keeps the capture\'s shown record, and the image stays while the brought-back row waits', async () => {
    const s = await setup()
    const { fillId, read } = await setAside(s)
    const shownBefore = await s.repos.vrCaptureShownRepo.listForRun(s.runId)
    expect(shownBefore).toMatchObject([{ captureId: read.captureId, fillId, pendingId: null, updates: false }])
    await bringBackSetAside(s.run, read.id, s.deps)
    expect(await s.repos.vrCaptureShownRepo.listForRun(s.runId)).toEqual(shownBefore)
    expect(s.images.map((i) => i.captureId)).toEqual([read.captureId!])
  })

  test('an undated read comes back dated on its read\'s day (New York date of its call), not the bring-back day, and marked as not read', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, TODAY)
    await s.take(img(1), [fill({ date: undefined })])
    // 02:30 UTC on 11-07 is 21:30 on 11-06 in New York; the bring back happens on TODAY (11-10)
    s.h.records.calls[0]!.calledAt = '2026-11-07 02:30:00'
    const read = s.reads[0]!
    const { pendingId } = await bringBackSetAside(s.run, read.id, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, pendingId)).toMatchObject({ filledOn: '2026-11-06', dateRead: false })
  })

  test('a dated read keeps its date whatever its call\'s day', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    s.h.records.calls[0]!.calledAt = '2026-11-05 12:00:00'
    const { pendingId } = await bringBackSetAside(s.run, read.id, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, pendingId)).toMatchObject({ filledOn: '2026-11-09', dateRead: true })
  })

  test('the brought-back row is decided like any row: its decision cites the same read', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    const { pendingId } = await bringBackSetAside(s.run, read.id, s.deps)
    await confirmVrPending(s.run, pendingId, s.deps, { marked: true })
    expect(s.h.records.decisions).toMatchObject([{ readId: read.id, outcome: 'confirmed', final: { shares: 3, price: 443_900n, fee: 32 } }])
  })

  test('is refused for a read brought back already, past its day, of an older read of its screenshot, or of another run', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    expect(await kindOf(bringBackSetAside(s.run, read.id, { ...s.deps, today: '2026-11-17' }))).toBe('vr-not-set-aside')
    expect(await kindOf(bringBackSetAside(await otherRun(s), read.id, s.deps))).toBe('vr-not-set-aside')
    await bringBackSetAside(s.run, read.id, s.deps)
    expect(await kindOf(bringBackSetAside(s.run, read.id, s.deps))).toBe('vr-not-set-aside')
    expect(s.h.vr.pending).toHaveLength(1)
  })

  test('an unknown read is not found, and a closed run refuses first', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    expect(await kindOf(bringBackSetAside(s.run, 999, s.deps))).toBe('not-found')
    await s.repos.vrRunRepo.updateStatus(s.runId, 'closed')
    expect(await kindOf(bringBackSetAside(s.run, read.id, s.deps))).toBe('run-closed')
    expect(s.h.vr.pending).toEqual([])
  })

  test('a read that cannot be linked leaves no row', async () => {
    const s = await setup()
    const { read } = await setAside(s)
    s.h.records.captureReadRepo.update = async () => { throw new Error('link-down') }
    await expect(bringBackSetAside(s.run, read.id, s.deps)).rejects.toThrow('link-down')
    expect(s.h.vr.pending).toEqual([])
  })
})
