import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { nyNowOf } from '../src/domain/ib/order-day'
import { enterIbSplit } from '../src/domain/ib/owner-split'
import { loadIbDetail, setIbStatus } from '../src/domain/ib/runs'
import type { RunPauseCause } from '../src/domain/run-split-types'
import { runIbSlot } from '../src/pipeline/ib-startup'
import { sendDayCancelled } from '../src/wire/ib-day-cancel'
import { openSplitEvents } from '../src/wire/split-events'
import type { NoOrdersWhy } from '../src/domain/today-answer'
import { IB_TODAY, silence } from './ib-day-fixture'
import { HALVED, pausingSetup, slotsFrom } from './ib-split-pass-fixture'

const SENT = { kind: 'resumed', today: { kind: 'sent', same: false } } as const
const none = (why: NoOrdersWhy) => ({ kind: 'resumed', today: { kind: 'none', why } }) as const
const MARK = { cause: 'split', splitOn: IB_TODAY } as const
const SATURDAY = '2026-12-12'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type Setup = Awaited<ReturnType<typeof pausingSetup>>

/** The owner's own pause at `hhmm`, with the cancel message of the orders it voids, as the route sends it. */
async function ownerPauses(s: Setup, hhmm: string): Promise<void> {
  s.at(hhmm)
  const answer = await setIbStatus(await s.run(), 'paused', { repos: s.f.repos, now: nyNowOf(s.deps) })
  if (typeof answer === 'object') await sendDayCancelled(s.pauseDeps(), await s.run(), answer.cancelled)
}

describe('a split on an IB day, by the time it is found', () => {
  test('row 17, recorded in a pass after the orders went out: voided at 10:45 with one message, and the later passes send nothing', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    expect(s.sent).toHaveLength(1)
    await s.split()
    await s.slot('10:45')
    expect((await s.mark())?.by).toEqual(MARK)
    expect((await s.run()).status).toBe('paused')
    // The split's hold, and the day hold of the cancelled day.
    expect(await s.holds()).toEqual([['owner', IB_TODAY, null], ['no-data', IB_TODAY, '2026-12-09']])
    expect(s.sent).toHaveLength(2)
    for (const hhmm of slotsFrom('11:00')) await s.slot(hhmm)
    expect(s.sent).toHaveLength(2)
    expect((await s.events()).map((e) => [e.effectiveOn, e.found, e.closedAt])).toEqual([[IB_TODAY, 'recorded', null]])
  })

  test('row 33, at 04:30 before the day is fixed: nothing voided; Resume at 06:00 with a price sends the orders', async () => {
    const s = await pausingSetup({ price: null })
    await s.split()
    await s.pass('04:30')
    expect([await s.mark(), await s.parts()]).toEqual([null, 0])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).not.toContain('Cancel at the broker')
    s.price.value = HALVED
    s.at('06:00')
    expect(await s.resume()).toEqual(SENT)
    expect(await s.parts()).toBe(2)
  })

  test('row 33, with no price at the Resume: no-price, and the next pass sends the orders', async () => {
    const s = await pausingSetup({ price: null })
    await s.split()
    await s.pass('04:30')
    s.at('06:00')
    expect(await s.resume()).toEqual(none('no-price'))
    expect(await s.parts()).toBe(0)
    s.price.value = HALVED
    expect(await s.slot('07:00')).toMatchObject({ sent: 1, failed: 0 })
    expect(await s.parts()).toBe(2)
  })

  test('row 34, found at 16:05: a hold from the next trading day, no mark, and nothing after his Resume', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    await s.split()
    s.at('16:05')
    await openSplitEvents(s.pauseDeps())
    expect(await s.mark()).toBeNull()
    expect(await s.holds()).toEqual([['owner', '2026-12-09', null]])
    expect(await s.resume()).toEqual(none('after-close'))
    expect(s.sent).toHaveLength(2)
  })

  test('row 35, found on a Saturday: a hold from Monday, no mark, and nothing after his Resume', async () => {
    const s = await pausingSetup()
    await s.split('2026-12-11')
    s.deps.today = () => SATURDAY
    s.at('11:00', SATURDAY)
    await openSplitEvents(s.pauseDeps())
    expect(s.f.ib.cancels).toEqual([])
    expect(await s.holds()).toEqual([['owner', '2026-12-14', null]])
    expect(await s.resume()).toEqual(none('not-trading'))
  })

  test('row 38, he had paused before the orders went out: after his Resume they go out', async () => {
    const s = await pausingSetup({ price: null })
    await ownerPauses(s, '04:00')
    await s.split()
    await s.pass('04:30')
    expect((await s.events()).map((e) => [e.was, e.closedAt])).toEqual([['paused', null]])
    expect(await s.mark()).toBeNull()
    s.price.value = HALVED
    s.at('06:00')
    expect(await s.resume()).toEqual(SENT)
    expect(await s.parts()).toBe(2)
  })

  test('row 38, he paused after the orders went out: own-pause, and nothing more today', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    await ownerPauses(s, '09:00')
    await s.split()
    s.at('09:10')
    await openSplitEvents(s.pauseDeps())
    const sent = s.sent.length
    s.at('09:20')
    expect(await s.resume()).toEqual(none('own-pause'))
    await s.slot('10:00')
    expect(s.sent).toHaveLength(sent)
    expect((await s.mark())?.by).toEqual({ cause: 'pause' })
  })

  test('row 41, a run paused for another cause keeps that cause, and its unmarked day is voided', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    const row = s.f.ib.runs.find((r) => r.id === s.runId)!
    row.status = 'paused'
    row.pauseCause = 'other' as RunPauseCause
    await s.split()
    s.at('09:00')
    await openSplitEvents(s.pauseDeps())
    expect((await s.run()).pauseCause).toBe('other' as RunPauseCause)
    expect((await s.mark())?.by).toEqual(MARK)
  })

  test('row 44, a jump on a run with no shares pauses it; after the ratio the next pass plans in the new terms', async () => {
    const s = await pausingSetup({ shares: 0, price: HALVED })
    expect(await s.pass('04:30')).toMatchObject({ sent: 0, paused: 1 })
    expect((await s.run()).status).toBe('paused')
    expect((await s.events()).map((e) => [e.found, e.seen?.ratioNum, e.seen?.ratioDen])).toEqual([['jump', 2, 1]])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(t('split-pause-ib-enter', 'en'))
    s.at('04:45')
    await enterIbSplit(await s.run(), { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 }, { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect((await s.run()).status).toBe('active')
    s.at('05:00')
    expect(await runIbSlot(s.deps)).toMatchObject({ failed: 0 })
    const { plan } = await loadIbDetail(await s.run(), { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect([plan.lastClose, plan.blocked]).toEqual([HALVED, null])
    expect(await s.parts()).toBe(2)
  })
})
