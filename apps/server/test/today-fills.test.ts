import { describe, expect, test } from 'bun:test'
import type { PauseStrategy } from '../src/domain/split-open'
import { fillsOfToday, stopForFills } from '../src/domain/today-fills'
import { KINDS, PREV, TODAY, splitWorld, type SplitWorld } from './split-open-fixture'

const booked = (w: SplitWorld, kind: PauseStrategy, runId: number, filledOn: string) => {
  const fill = { runId, side: 'sell' as const, shares: 3, price: 660_000n, fee: 0, filledOn, source: 'manual' as const }
  if (kind === 'mr') return w.repos.fillRepo.insert({ ...fill, bucketIdx: 0, ticker: 'TQQQ' })
  if (kind === 'vr') return w.repos.vrFillRepo.insert(fill)
  return w.repos.ibFillRepo.insert({ ...fill, orderKind: null, orderPrice: null })
}

const waiting = (w: SplitWorld, kind: PauseStrategy, runId: number, filledOn: string) => {
  const row = { runId, captureId: null, side: 'buy' as const, shares: 2, price: 612_000n, fee: null, filledOn }
  if (kind === 'mr') return w.repos.pendingRepo.insert({ ...row, bucketIdx: null, ticker: 'TQQQ', status: 'pending' })
  const read = { ...row, dateRead: true, dupPrice: null, orderPrice: null }
  if (kind === 'vr') {
    return w.repos.vrPendingRepo.insertMany([{ ...read, brokerFillId: 1, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null, orderType: null, orderedShares: null, orderTime: null }])
  }
  return w.repos.ibPendingRepo.insertMany([{ ...read, brokerFillId: 1 }])
}

const SOLD = { side: 'sell', shares: 3, price: 660_000n, waiting: false } as const
const BOUGHT = { side: 'buy', shares: 2, price: 612_000n, waiting: true } as const

describe('fillsOfToday', () => {
  test.each(KINDS)('a %s run: the booked and the waiting fills dated today', async (kind) => {
    const w = splitWorld()
    const r = await w.run(kind, 0)
    const other = await w.run(kind, 0, 'SOXL')
    await booked(w, kind, r.id, PREV)
    await waiting(w, kind, r.id, PREV)
    await booked(w, kind, other.id, TODAY)
    await waiting(w, kind, other.id, TODAY)
    expect(await fillsOfToday(w.repos, r, TODAY)).toEqual([])
    await booked(w, kind, r.id, TODAY)
    await waiting(w, kind, r.id, TODAY)
    expect(await fillsOfToday(w.repos, r, TODAY)).toEqual([SOLD, BOUGHT])
  })
})

describe('stopForFills', () => {
  test.each(['mr', 'vr'] as const)('a %s run: a fill dated today stops, one of yesterday does not', async (kind) => {
    const w = splitWorld()
    const r = await w.run(kind, 0)
    await booked(w, kind, r.id, PREV)
    expect(await stopForFills(w.repos, r, TODAY)).toEqual({ stop: null, fills: [] })
    await booked(w, kind, r.id, TODAY)
    expect(await stopForFills(w.repos, r, TODAY)).toEqual({ stop: 'fill', fills: [SOLD] })
  })

  test('a fill that waits in Pending stops too', async () => {
    const w = splitWorld()
    const r = await w.run('mr', 0)
    await waiting(w, 'mr', r.id, TODAY)
    expect(await stopForFills(w.repos, r, TODAY)).toEqual({ stop: 'fill', fills: [BOUGHT] })
  })

  /** 22:00 New York of TODAY and of the day before, epoch seconds. */
  const TONIGHT = Date.parse('2027-02-11T03:00:00Z') / 1000
  const LAST_NIGHT = Date.parse('2027-02-10T03:00:00Z') / 1000
  const closed = { closedAt: TONIGHT, closedBy: 'answered' as const, hadFills: true }

  test.each([
    ['closed today by figures, after fills were deleted', {}, 'edited', 'deleted-fills'],
    ['closed by the automatic answer', {}, 'auto', 'deleted-fills'],
    ['closed by "no split"', {}, 'none', null],
    ['closed on another New York day', { closedAt: LAST_NIGHT }, 'edited', null],
    ['with no fill on or after the day', { hadFills: false }, 'edited', null],
    ['closed by a resume', { closedBy: 'resumed' as const }, 'edited', null],
    ['still open', { closedAt: null, closedBy: null }, 'edited', null],
  ] as const)('an event %s', async (_name, patch, kind, stop) => {
    const w = splitWorld()
    const r = await w.run('mr', 0)
    w.event(r.id, { ...closed, ...patch })
    w.answer(r.id, { kind })
    expect(await stopForFills(w.repos, r, TODAY)).toEqual({ stop, fills: [] })
  })

  test('a fill of today says more than the deleted ones', async () => {
    const w = splitWorld()
    const r = await w.run('mr', 0)
    w.event(r.id, closed)
    w.answer(r.id)
    await booked(w, 'mr', r.id, TODAY)
    expect((await stopForFills(w.repos, r, TODAY)).stop).toBe('fill')
  })
})
