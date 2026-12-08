import { describe, expect, test } from 'bun:test'
import { DomainError } from '@st/core'
import { afterClose, asOfDay, isAfterClose, closedOnOf, countsOn, refuseAfterClose, refuseClosed, type ClosedRun } from '../src/domain/ib/closed'
import { IbClosedAfterError } from '../src/domain/ib/write-errors'

const closed = (closedOn: string | null): ClosedRun => ({ status: 'closed', closedOn })
const active: ClosedRun = { status: 'active', closedOn: null }
const paused: ClosedRun = { status: 'paused', closedOn: null }

describe('closed run helpers', () => {
  test('closedOnOf: the date of a closed run only; null for active, paused, and closed with no date', () => {
    expect(closedOnOf(closed('2026-12-09'))).toBe('2026-12-09')
    expect(closedOnOf(active)).toBeNull()
    expect(closedOnOf(paused)).toBeNull()
    expect(closedOnOf(closed(null))).toBeNull()
  })

  test('isAfterClose: the date alone; false on the close date and with none', () => {
    expect([isAfterClose('2026-12-08', '2026-12-08'), isAfterClose('2026-12-08', '2026-12-09'), isAfterClose(null, '2030-01-01')]).toEqual([false, true, false])
  })

  test('afterClose: false on the close date, true the day after (C2)', () => {
    const run = closed('2026-12-09')
    expect(afterClose(run, '2026-12-08')).toBe(false)
    expect(afterClose(run, '2026-12-09')).toBe(false)
    expect(afterClose(run, '2026-12-10')).toBe(true)
    expect(afterClose(active, '2030-01-01')).toBe(false)
    expect(afterClose(closed(null), '2030-01-01')).toBe(false)
  })

  test('asOfDay: the day itself for a run not closed; for one closed on 2026-12-09 (Wed): 2026-12-08 -> 2026-12-08, 2026-12-14 -> 2026-12-10; closed on Sat 2026-12-12: 2026-12-21 -> 2026-12-14', () => {
    expect(asOfDay(active, '2026-12-21')).toBe('2026-12-21')
    expect(asOfDay(paused, '2026-12-21')).toBe('2026-12-21')
    expect(asOfDay(closed(null), '2026-12-21')).toBe('2026-12-21')
    expect(asOfDay(closed('2026-12-09'), '2026-12-08')).toBe('2026-12-08')
    expect(asOfDay(closed('2026-12-09'), '2026-12-14')).toBe('2026-12-10')
    expect(asOfDay(closed('2026-12-12'), '2026-12-21')).toBe('2026-12-14')
  })

  test('refuseAfterClose throws IbClosedAfterError with closedOn for the day after only; refuseClosed throws ib-run-closed for a closed run only', () => {
    const run = closed('2026-12-09')
    expect(() => refuseAfterClose(run, '2026-12-09')).not.toThrow()
    expect(() => refuseAfterClose(active, '2030-01-01')).not.toThrow()
    expect(() => refuseAfterClose(closed(null), '2030-01-01')).not.toThrow()
    let thrown: unknown
    try { refuseAfterClose(run, '2026-12-10') } catch (e) { thrown = e }
    expect(thrown).toBeInstanceOf(IbClosedAfterError)
    expect(thrown).toMatchObject({ kind: 'ib-run-closed-after', closedOn: '2026-12-09' })
    expect(() => refuseClosed(active)).not.toThrow()
    expect(() => refuseClosed(paused)).not.toThrow()
    let refused: unknown
    try { refuseClosed(run) } catch (e) { refused = e }
    expect(refused).toBeInstanceOf(DomainError)
    expect(refused).toMatchObject({ kind: 'ib-run-closed' })
  })

  test('countsOn: active and paused always; closed on C: C true, C+1 false; closed with no date: false', () => {
    expect(countsOn(active, '2030-01-01')).toBe(true)
    expect(countsOn(paused, '2030-01-01')).toBe(true)
    expect(countsOn(closed('2026-12-09'), '2026-12-09')).toBe(true)
    expect(countsOn(closed('2026-12-09'), '2026-12-08')).toBe(true)
    expect(countsOn(closed('2026-12-09'), '2026-12-10')).toBe(false)
    expect(countsOn(closed(null), '2026-12-09')).toBe(false)
  })
})
