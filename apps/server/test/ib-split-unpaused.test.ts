import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { nyNowOf } from '../src/domain/ib/order-day'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { IB_PREV, IB_TODAY, seedCloses, silence } from './ib-day-fixture'
import { HALVED, pausingSetup } from './ib-split-pass-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type Setup = Awaited<ReturnType<typeof pausingSetup>>

const eventsDown = (s: Setup) => { s.f.repos.splitEventRepo.open = async () => { throw new Error('event down') } }

/** The 04:30 orders reach no chat; the chat is back for what follows. */
async function undelivered(): Promise<Setup> {
  const s = await pausingSetup()
  const send = s.deps.send
  s.deps.send = async () => { throw new Error('chat down') }
  await s.pass('04:30')
  s.deps.send = send
  expect([s.sent.length, await s.parts()]).toEqual([0, 2])
  return s
}

describe('orders that reached no chat, a split open and its pause not written', () => {
  test.each([
    ['a recorded split', (s: Setup) => s.split()],
    // A close that arrives late: the two stored closes now fit a 2-for-1 split.
    ['a jump', (s: Setup) => seedCloses(s.f, 'TQQQ', [['2026-12-04', 200_000n]])],
  ])('%s: the passes do not send them again', async (_name, find) => {
    const s = await undelivered()
    await find(s)
    eventsDown(s)
    expect(await s.slot('10:30')).toMatchObject({ sent: 0 })
    await s.slot('11:00')
    expect(s.sent).toEqual([])
    expect([(await s.run()).status, await s.mark()]).toEqual(['active', null])
  })
})

/** Each leaves the plan blocked by a jump on a run no event will pause: the split, the price of now and what stands for them. */
const WAYS: [string, (s: Setup) => Promise<unknown>][] = [
  ['resumed after a removal, before the price showed the jump', async (s) => {
    await s.f.repos.splitEventRepo.put({
      runId: s.runId, effectiveOn: IB_TODAY, found: 'removed', numerator: 2, denominator: 1, seen: null, was: 'active', openedAt: 1,
      toldAt: 1, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: 2, closedBy: 'resumed',
    })
    s.price.value = HALVED
  }],
  ['a jump dated the day before the split pause\'s first day', async (s) => {
    s.f.settings[SPLIT_PAUSE_FROM] = IB_TODAY
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 200_000n], [IB_PREV, 100_000n]])
  }],
  ['the split pause not started', async (s) => {
    delete s.f.settings[SPLIT_PAUSE_FROM]
    s.price.value = HALVED
  }],
]

const noSplit = async (s: Setup, body: object = { kind: 'none' }) =>
  addIbCorrection(await s.run(), body, { repos: s.f.repos, now: nyNowOf(s.deps) })

describe('a run a jump blocks and nothing pauses', () => {
  test.each(WAYS)('%s: one message a day, "no split" is accepted and the next pass plans', async (_name, arrange) => {
    const s = await pausingSetup()
    await arrange(s)
    expect(await s.pass('04:30')).toMatchObject({ sent: 0, paused: 0, failed: 1 })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain('No orders today (2026-12-08): prices moved like a stock split')
    expect(s.sent[0]).toContain('(Corrections, "Split")')
    expect(s.sent[0]).toContain('"No split"')
    await s.slot('10:00')
    await s.slot('15:00')
    expect(s.sent).toHaveLength(1)

    s.at('10:15')
    expect(await noSplit(s)).toBeGreaterThan(0)
    expect(await s.slot('10:30')).toMatchObject({ sent: 1, failed: 0 })
    expect(await s.parts()).toBe(2)
  })

  test('a dated "no split" near the jump is accepted, and one far from it is not', async () => {
    const s = await pausingSetup()
    delete s.f.settings[SPLIT_PAUSE_FROM]
    s.price.value = HALVED
    await s.pass('04:30')
    await expect(noSplit(s, { kind: 'none', effectiveOn: '2026-11-02' })).rejects.toMatchObject({ kind: 'ib-no-split-hold' })
    expect(await noSplit(s, { kind: 'none', effectiveOn: IB_PREV })).toBeGreaterThan(0)
  })

  test('without a jump and with no open event "no split" is still refused', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    await expect(noSplit(s)).rejects.toMatchObject({ kind: 'ib-no-split-hold' })
  })

  test('another split whose pause could not be written says so, once', async () => {
    const s = await pausingSetup({ price: HALVED })
    await s.split()
    eventsDown(s)
    await s.pass('04:30')
    await s.slot('10:00')
    expect(s.sent).toEqual([t('ib-no-orders-split', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })])
  })
})

describe('a voided day whose orders cannot be read', () => {
  test('the pause message says to cancel every open order, and no second cancel message follows', async () => {
    const s = await pausingSetup()
    await s.pass('04:30')
    for (const part of s.f.ib.plans) part.ordersJson = 'unreadable'
    await s.split()
    await s.slot('10:45')
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]).toContain(t('ib-day-cancelled-unreadable', 'en'))
    await s.slot('11:00')
    await s.slot('15:00')
    expect(s.sent).toHaveLength(2)
  })
})
