import { describe, test, expect } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { makeIbActions } from '../src/wire/ib-actions'
import { makeFakes } from './http-fakes'
import { detail, heldRun, post } from './ib-corrections-fixture'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { openHeld } from './ib-held-fixture'
import { ibSetup, newIbRun } from './ib-http-fixture'
import { noHooks } from './no-hooks'

const manual = (effectiveOn: string) => ({ kind: 'manual', effectiveOn, shares: 4, avgPrice: '100' })
const paused = { status: 'paused', pauseCause: 'split' }
/** What a write that woke a run answers of today's orders when no split hooks are wired. */
const NOTHING = { kind: 'none', why: 'inactive' }

describe('an answer covers the hold or leaves it open (hold from 2026-12-08)', () => {
  test('a manual that answers no split and is dated before the hold\'s day: 422 ib-manual-not-split, nothing written, still held', async () => {
    const { s, id } = await heldRun()
    expect(await post(s, id, manual('2026-12-04'))).toEqual({ status: 422, body: { error: 'ib-manual-not-split' } })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject(paused)
    expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
  })

  test('a manual answering an older recorded split of the cycle is accepted and leaves the hold open', async () => {
    const { s, id } = await heldRun()
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-01', numerator: 2, denominator: 1 })
    expect((await post(s, id, manual('2026-12-01'))).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'manual', effectiveOn: '2026-12-01' }])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject(paused)
    expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
  })

  test('a dateless no split under a premarket hold is dated the hold\'s own day and releases it', async () => {
    const { s, id } = await heldRun(undefined, 'premarket')
    expect(await post(s, id, { kind: 'none' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, today: NOTHING } })
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'none', effectiveOn: '2026-12-08' })
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', pauseCause: null })
    expect(s.f.ib.holds).toMatchObject([{ toDate: '2026-12-08' }])
  })

  test('a dated no split that answers a recorded split before the hold\'s day stays an answer and leaves the hold', async () => {
    const { s, id } = await heldRun()
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-01', numerator: 2, denominator: 1 })
    expect((await post(s, id, { kind: 'none', effectiveOn: '2026-12-01' })).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: '2026-12-01' }])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject(paused)
    expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
  })

  /** Cycle 1 from 12-07 ends on 12-08, cycle 2 starts 12-09; the provider's split of 12-08 is recorded, before cycle 2's start. */
  async function olderSplit(held: boolean) {
    const s = await ibSetup('2026-12-07T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    const day = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
    await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 9, '110', '2026-12-07'))
    s.setNow('2026-12-08T15:00:00Z')
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...day('sell', 9, '120', '2026-12-08'), ...a }))
    s.setNow('2026-12-09T15:00:00Z')
    await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 1, '100', '2026-12-09'))
    expect(s.f.ib.cycles.map((c) => c.startDate)).toEqual(['2026-12-07', '2026-12-09'])
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    if (held) {
      await openHeld(s.f.repos, id, '2026-12-09')
    }
    return { s, id }
  }

  test('decision 9: a dateless no split on the day of an older cycle\'s recorded split stores no row, answers { id: null } and releases the hold', async () => {
    const { s, id } = await olderSplit(true)
    expect(await post(s, id, { kind: 'none' })).toEqual({ status: 201, body: { id: null, today: NOTHING } })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', pauseCause: null })
    expect(s.f.ib.holds).toMatchObject([{ toDate: '2026-12-09' }])
    expect((await detail(s, id)).splitHold).toBeNull()
  })

  test('decision 9, the dated form: a no split dated the older split\'s day stores no row, answers { id: null } and releases the hold it covers', async () => {
    const { s, id } = await olderSplit(true)
    expect(await post(s, id, { kind: 'none', effectiveOn: '2026-12-08' })).toEqual({ status: 201, body: { id: null, today: NOTHING } })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', pauseCause: null })
    expect(s.f.ib.holds).toMatchObject([{ toDate: '2026-12-09' }])
  })

  test('decision 9, the dated form on a run that is not held: 422 ib-none-not-hold and no row', async () => {
    const { s, id } = await olderSplit(false)
    expect(await post(s, id, { kind: 'none', effectiveOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-none-not-hold' } })
    expect(s.f.ib.corrections).toEqual([])
  })

  test('decision 9, the dated form that does not cover the hold: 422 ib-none-not-hold, no row, still held', async () => {
    const { s, id } = await olderSplit(false)
    // The event's day, 12-14, is more than three trading days from the older split: not the same split.
    await openHeld(s.f.repos, id, '2026-12-15')
    expect(await post(s, id, { kind: 'none', effectiveOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-none-not-hold' } })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject(paused)
    expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
  })

  test('with a newer split open, a "no split" of the shown one is stored on its day and the run stays paused', async () => {
    const { s, id } = await olderSplit(false)
    await openHeld(s.f.repos, id, '2026-12-01')
    await openHeld(s.f.repos, id, '2026-12-15')
    expect((await post(s, id, { kind: 'none', effectiveOn: '2026-12-01' })).status).toBe(201)
    expect(s.f.ib.corrections.map((c) => [c.kind, c.effectiveOn])).toEqual([['none', '2026-12-01']])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject(paused)
    expect(s.f.splitEvents.events.filter((e) => e.closedAt === null).map((e) => e.effectiveOn)).toEqual(['2026-12-14'])
  })
})

describe('the Telegram "Split as assumed" of an older split', () => {
  test('the Telegram "Split as assumed" of an older split leaves an unrelated hold open', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
    f.ib.cycles[0]!.startDate = '2026-11-27'
    await ibFill(f, runId, 'buy', 10, 500_000n, '2026-11-30')
    await seedCloses(f, 'TQQQ', [['2026-12-01', 500_000n], [IB_PREV, 500_000n]])
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-01', numerator: 2, denominator: 1 }, [])
    await openHeld(f.repos, runId, IB_TODAY)
    const sent: [string, string][] = []
    const actions = makeIbActions({
      splitHooks: noHooks,
      repos: f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: () => new Date(`${IB_TODAY}T09:15:00Z`),
      send: async (chatId, text) => { sent.push([chatId, text]) },
    })
    await actions.onIbAction('c1', `ib:s:${runId}:2026-12-01`)
    expect(f.ib.corrections).toMatchObject([{ kind: 'split', effectiveOn: '2026-12-01', ratioNum: 2, ratioDen: 1 }])
    // The hold's event was never told, so the press that leaves it open is followed by its pause message.
    expect(sent).toHaveLength(2)
    expect(sent[0]![1]).toContain('booked as assumed')
    expect(sent[1]![1]).toContain('is paused')
    expect(f.ib.runs.find((r) => r.id === runId)).toMatchObject(paused)
    expect(f.ib.holds).toMatchObject([{ toDate: null }])
  })
})
