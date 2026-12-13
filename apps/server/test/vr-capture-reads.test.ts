import { describe, test, expect } from 'bun:test'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { setAsideUntilOf } from '../src/domain/vr/capture-reads'
import { listSetAside } from '../src/domain/vr/pending'
import { fill, ID, idf, img, setup, TODAY } from './vr-reads-fixture'

describe('a VR intake writes its reads', () => {
  test('one read per fill, linked to its waiting row, with what the model read', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32', orderPrice: '45.15', orderType: 'LOC' }), fill({ side: 'sell', shares: 2, price: '61.10', date: undefined, orderPrice: '0' })])
    const rows = await s.repos.vrPendingRepo.listForRun(s.runId, 'pending')
    expect(rows).toHaveLength(2)
    expect([...s.reads].sort((a, b) => a.position - b.position)).toMatchObject([
      { visionCallId: 1, captureId: rows[0]!.captureId, position: 0, side: 'buy', price: 451_500n, fee: 32, filledOn: '2026-11-09', orderType: 'LOC', orderPrice: 451_500n, orderPriceRead: true, disposition: 'row', pendingStrategy: 'vr', ticker: 'TQQQ' },
      { position: 1, side: 'sell', filledOn: null, orderPrice: 0n, orderPriceRead: true, disposition: 'row', pendingStrategy: 'vr' },
    ])
    for (const r of s.reads) {
      const row = rows.find((x) => x.id === r.pendingId)!
      expect([row.side, row.shares, row.price]).toEqual([r.side, r.shares, r.price])
    }
  })

  test('without a call nothing is recorded', async () => {
    const s = await setup()
    await ingestVrCapture(s.run, img(1), [fill()], s.deps)
    expect(s.reads).toEqual([])
  })

  test('the same screenshot sent again writes no reads', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    expect(await s.take(img(1), [fill()])).toBe('duplicate')
    expect(s.reads).toHaveLength(1)
  })

  test('a stray fill of another ticker is not a read of this intake', async () => {
    const s = await setup()
    await s.take(img(1), [fill(), fill({ ticker: 'SOXL' })])
    expect(s.reads.map((r) => r.ticker)).toEqual(['TQQQ'])
  })
})

describe('what the intake does not add', () => {
  test('an identity drop is a duplicate read citing the entry, with no row and no set-aside day', async () => {
    const s = await setup()
    const id = await s.book('buy', 3, 443_900n, '2026-11-09', { source: 'capture', orderPrice: 443_900n, ...ID })
    const out = await s.take(img(1), [idf()])
    expect(out).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0 })
    expect(s.reads).toMatchObject([{ disposition: 'duplicate', pendingId: null, setAsideUntil: null, cites: { kind: 'booked', id, day: '2026-11-09', shares: 3, price: 443_900n, orderPrice: 443_900n } }])
  })

  test('a copy within the screenshot is a copy read that cites nothing', async () => {
    const s = await setup()
    await s.take(img(1), [idf(), idf()])
    expect(s.reads.map((r) => [r.position, r.disposition, r.cites, r.setAsideUntil])).toEqual([[0, 'row', null, null], [1, 'copy', null, null]])
  })

  test('a guess drop is a set-aside read until its cycle\'s last day', async () => {
    const s = await setup()
    const id = await s.book('buy', 3, 443_900n, '2026-11-09')
    const out = await s.take(img(1), [fill()])
    expect(out).toMatchObject({ waiting: 0, dropped: 1, setAside: 1 })
    expect(s.reads).toMatchObject([{ disposition: 'set-aside', pendingId: null, setAsideUntil: '2026-11-16', cites: { kind: 'booked', id, day: '2026-11-09', shares: 3, price: 443_900n, orderPrice: null } }])
  })

  test('an undated guess drop is set aside until the current cycle\'s last day', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, TODAY)
    await s.take(img(1), [fill({ date: undefined })])
    expect(s.reads).toMatchObject([{ disposition: 'set-aside', filledOn: null, setAsideUntil: '2026-11-16' }])
  })

  test('a drop dated in an earlier cycle is set aside until that cycle\'s last day', async () => {
    const s = await setup({ cycles: ['2026-10-20', '2026-11-03'] })
    await s.book('buy', 3, 443_900n, '2026-10-30')
    await s.take(img(1), [fill({ date: '2026-10-30' })])
    expect(s.reads[0]).toMatchObject({ disposition: 'set-aside', setAsideUntil: '2026-11-02' })
  })

  test('a past date before the first cycle is recorded as set aside and never listed, like one inside an ended cycle', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, '2026-10-01')
    const out = await s.take(img(1), [fill({ date: '2026-10-01' })])
    expect(s.reads[0]).toMatchObject({ disposition: 'set-aside', setAsideUntil: null })
    expect(out).toMatchObject({ dropped: 1 })
    expect((out as { setAside?: number }).setAside).toBeUndefined()
    expect(s.images).toHaveLength(0)
  })

  test('a run with no cycle yet lists an undated or today\'s drop for a cycle\'s length from today, and never a past one', async () => {
    const s = await setup({ cycles: [] })
    await s.book('buy', 3, 443_900n, TODAY)
    await s.book('buy', 4, 443_900n, TODAY)
    await s.book('buy', 3, 443_900n, '2026-11-09')
    await s.take(img(1), [fill({ date: undefined }), fill({ shares: 4, date: TODAY }), fill()])
    expect(s.reads.map((r) => [r.disposition, r.setAsideUntil])).toEqual([['set-aside', '2026-11-23'], ['set-aside', '2026-11-23'], ['set-aside', null]])
  })

  test('a held run (its cycle ended, rows wait) lists a drop dated today and an undated one until the cycle about to open ends', async () => {
    const s = await setup({ today: '2026-11-20' })
    await s.book('buy', 3, 443_900n, '2026-11-20')
    await s.book('buy', 4, 443_900n, '2026-11-20')
    const out = await s.take(img(1), [fill({ date: '2026-11-20' }), fill({ shares: 4, date: undefined })])
    expect(out).toMatchObject({ waiting: 0, dropped: 2, setAside: 2 })
    expect(s.reads.map((r) => [r.disposition, r.setAsideUntil])).toEqual([['set-aside', '2026-11-30'], ['set-aside', '2026-11-30']])
    expect(s.images).toHaveLength(1)
    expect((await listSetAside(s.run, s.deps)).map((r) => r.setAsideUntil)).toEqual(['2026-11-30', '2026-11-30'])
  })

  test('the outcome counts only the set-aside reads still listed', async () => {
    const s = await setup({ cycles: ['2026-10-06', '2026-10-20', '2026-11-03'] })
    await s.book('buy', 3, 443_900n, '2026-10-07')
    const out = await s.take(img(1), [fill({ date: '2026-10-07' })])
    expect(out).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0, droppedFills: expect.any(Array) })
    expect(s.reads[0]).toMatchObject({ disposition: 'set-aside', setAsideUntil: '2026-10-19' })
    expect(s.images).toHaveLength(0)
  })
})

describe('setAsideUntilOf', () => {
  const cycles = [{ seq: 1, scheduledStart: '2026-11-03', startDate: '2026-11-03' }, { seq: 2, scheduledStart: '2026-11-17', startDate: '2026-11-17' }]
  test('a day a cycle spans: that cycle\'s last day', () => {
    expect(setAsideUntilOf('2026-11-05', cycles, '2026-11-20')).toBe('2026-11-16')
    expect(setAsideUntilOf('2026-11-30', cycles, '2026-11-30')).toBe('2026-11-30')
  })
  test('a day after the newest cycle\'s last day: the anchored schedule projected forward to the first end not before it', () => {
    expect(setAsideUntilOf('2026-12-01', cycles, '2026-12-01')).toBe('2026-12-14')
    expect(setAsideUntilOf('2026-12-14', cycles, '2026-12-14')).toBe('2026-12-14')
    expect(setAsideUntilOf('2026-12-15', cycles, '2026-12-15')).toBe('2026-12-28')
  })
  test('no day read is today', () => {
    expect(setAsideUntilOf(null, cycles, '2026-12-01')).toBe('2026-12-14')
    expect(setAsideUntilOf(null, cycles, '2026-11-20')).toBe('2026-11-30')
  })
  test('a past day no cycle spans, or any past day with no cycle, is not listed', () => {
    expect(setAsideUntilOf('2026-10-01', cycles, '2026-11-20')).toBeNull()
    expect(setAsideUntilOf('2026-11-05', [], '2026-11-20')).toBeNull()
    expect(setAsideUntilOf('2026-11-20', [], '2026-11-20')).toBe('2026-12-03')
  })
  test('a day dated after today with no cycle is listed from today', () => {
    expect(setAsideUntilOf('2026-11-22', [], '2026-11-20')).toBe('2026-12-03')
  })
})
describe('the screenshot of a set-aside read', () => {
  test('an all-dropped screenshot with a set-aside read keeps its image until the read is no longer listed', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, '2026-11-09')
    await s.take(img(1), [fill()])
    const captureId = s.reads[0]!.captureId!
    expect(s.images.map((i) => i.captureId)).toEqual([captureId])
    const rule = (today: string) => s.h.records.captureReadRepo.hasListedSetAside(captureId, today)
    expect(await rule('2026-11-16')).toBe(true)
    expect(await rule('2026-11-17')).toBe(false)
  })

  test('an all-dropped screenshot with no set-aside read stores no image', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, '2026-11-09', { source: 'capture', orderPrice: 443_900n, ...ID })
    await s.take(img(1), [idf()])
    expect(s.images).toEqual([])
    expect(s.reads).toMatchObject([{ disposition: 'duplicate' }])
  })

  test('a VR capture read again lists only the newest call\'s set-aside reads', async () => {
    const s = await setup()
    await s.book('buy', 3, 443_900n, '2026-11-09')
    await s.take(img(1), [fill()])
    expect(await s.h.records.captureReadRepo.listSetAside(s.runId, TODAY)).toHaveLength(1)
    // the same screenshot read again: it produced no row, so its capture is taken in again under a new call
    await s.take(img(1), [fill(), fill({ shares: 4, price: '44.40' })])
    const listed = await s.h.records.captureReadRepo.listSetAside(s.runId, TODAY)
    expect(listed.map((r) => r.visionCallId)).toEqual([2])
    expect(s.reads.filter((r) => r.disposition === 'set-aside').map((r) => r.visionCallId)).toEqual([1, 2])
  })
})
