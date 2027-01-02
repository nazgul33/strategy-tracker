import { describe, expect, test } from 'bun:test'
import { dayStateOf, mayFixAgain } from '../src/domain/ib/day-plan'
import type { IbCancelBy } from '../src/domain/ib/repo-types'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill } from './ib-day-fixture'

const SPLIT = { cause: 'split', splitOn: IB_TODAY } as const

interface Opts {
  /** The day's mark; `null`: none. */
  by?: IbCancelBy | null
  /** Each event of the run: its day and whether it is closed. */
  events?: [string, boolean][]
  status?: 'active' | 'paused'
  day?: string
}

/** A run with a cancel mark of `day` and the events given: by default all that `mayFixAgain` asks for. */
async function marked(o: Opts = {}) {
  const s = await ibDaySetup()
  const day = o.day ?? IB_TODAY
  const by = o.by === undefined ? SPLIT : o.by
  if (by !== null) await s.f.repos.ibDayCancelRepo.put(s.runId, day, by)
  for (const [effectiveOn, closed] of o.events ?? [[IB_TODAY, true]]) {
    await s.f.repos.splitEventRepo.open({
      runId: s.runId, effectiveOn, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1,
    })
    if (closed) await s.f.repos.splitEventRepo.close(s.runId, effectiveOn, { closedBy: 'resumed', at: 2, activate: true })
  }
  if (o.status) await s.f.repos.ibRunRepo.updateStatus(s.runId, o.status, null)
  const asked = (time = '11:00') => mayFixAgain(s.f.repos, s.runId, day, time)
  return { ...s, day, asked }
}

describe('mayFixAgain', () => {
  test('a split mark, its event closed, the run active, before the close: yes', async () => {
    expect(await (await marked()).asked()).toBe('yes')
    expect(await (await marked()).asked('15:59')).toBe('yes')
  })

  test.each([
    ['no mark', { by: null }],
    ['a mark of his own pause', { by: { cause: 'pause' } as const }],
    ['its event still open', { events: [[IB_TODAY, false]] as [string, boolean][] }],
    ['a paused run', { status: 'paused' as const }],
    ['a mark with no event', { events: [] }],
    ['a mark whose only event is four trading days away', { events: [['2026-12-02', true]] as [string, boolean][] }],
    ['one of two near events open', { events: [[IB_TODAY, true], [IB_PREV, false]] as [string, boolean][] }],
  ])('%s: no, and no fill is read', async (_name, o) => {
    const s = await marked(o)
    let reads = 0
    s.f.repos.ibFillRepo.listForRun = async () => { reads++; return [] }
    s.f.repos.ibPendingRepo.listForRun = async () => { reads++; return [] }
    expect(await s.asked()).toBe('no')
    expect(reads).toBe(0)
  })

  test('from the close on: no, at 13:00 on an early close', async () => {
    expect(await (await marked()).asked('16:00')).toBe('no')
    const early = await marked({ day: '2027-11-26', by: { cause: 'split', splitOn: '2027-11-26' }, events: [['2027-11-26', true]] })
    expect(await early.asked('13:00')).toBe('no')
    expect(await early.asked('12:59')).toBe('yes')
  })

  test('an event dated the trading day before the mark, and one that moved a day after the mark was written: yes', async () => {
    expect(await (await marked({ events: [[IB_PREV, true]] })).asked()).toBe('yes')
    const moved = await marked({ events: [[IB_PREV, true], ['2026-12-04', true]] })
    expect(await moved.asked()).toBe('yes')
  })

  test('a fill of the day booked, or waiting in Pending: fill; one of the day before: yes; one of another run: yes', async () => {
    const booked = await marked()
    await ibFill(booked.f, booked.runId, 'buy', 1, 100_000n, IB_TODAY)
    expect(await booked.asked()).toBe('fill')

    const waiting = await marked()
    await waiting.f.repos.ibPendingRepo.insertMany([{
      runId: waiting.runId, captureId: 1, side: 'sell', shares: 1, price: 100_000n, fee: null, filledOn: IB_TODAY, dateRead: true, dupPrice: null, orderPrice: null,
    }])
    expect(await waiting.asked()).toBe('fill')

    const before = await marked()
    await ibFill(before.f, before.runId, 'buy', 1, 100_000n, IB_PREV)
    const other = await addIbRun(before.f, 'TQQQ', 'other')
    await ibFill(before.f, other, 'buy', 1, 100_000n, IB_TODAY)
    expect(await before.asked()).toBe('yes')
  })

  test('dayStateOf carries the answer, and "no" for a day without a mark', async () => {
    const s = await marked()
    expect(await dayStateOf(s.f.repos, s.runId, s.day, '11:00')).toEqual({ limit: false, close: false, cancelled: true, again: 'yes' })
    const free = await marked({ by: null })
    expect(await dayStateOf(free.f.repos, free.runId, free.day, '11:00')).toEqual({ limit: false, close: false, cancelled: false, again: 'no' })
  })
})
