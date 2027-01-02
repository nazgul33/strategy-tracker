import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { nyNowOf } from '../src/domain/ib/order-day'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { createApp } from '../src/http/app'
import { sendIbToday } from '../src/wire/ib-send-today'
import type { SplitHooks } from '../src/wire/run-resume'
import { json, loginAs, makeDeps } from './http-fakes'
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
    expect(s.sent[0]).toContain('No orders yet today (2026-12-08): prices moved like a stock split')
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

describe('the daily message while the chat is down', () => {
  test('is sent by the next pass that has a chat, once, and has one Alerts row whatever the tries', async () => {
    const s = await pausingSetup({ price: HALVED })
    delete s.f.settings[SPLIT_PAUSE_FROM]
    const send = s.deps.send
    s.deps.send = async () => { throw new Error('chat down') }
    await s.pass('04:30')
    await s.slot('05:00')
    s.deps.send = send
    await s.slot('10:00')
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain('prices moved like a stock split')
    expect(s.f.notifications.filter((n) => n.text === s.sent[0])).toHaveLength(1)
    await s.slot('15:00')
    expect(s.sent).toHaveLength(1)
  })
})

/** A run a jump blocks with no split pause to stop it, told at 04:30, and the web app over it; `hooks` false is a server with none wired. */
async function blockedOnTheWeb(hooks = true) {
  const s = await pausingSetup({ price: HALVED })
  delete s.f.settings[SPLIT_PAUSE_FROM]
  await s.pass('04:30')
  const splitHooks: SplitHooks = { look: async () => {}, sendToday: (id) => sendIbToday(s.pauseDeps(), id) }
  const app = createApp({
    ...makeDeps(s.f), today: s.deps.today, now: s.deps.now, send: s.deps.send, allowedChatIds: s.deps.allowedChatIds,
    fetchPriceOfToday: s.deps.fetchPriceOfToday, ...(hooks ? { splitHooks } : {}),
  })
  const auth = await loginAs(app)
  const post = async (path: string, body: object) => {
    const res = await app.request(`/api/ib/runs/${s.runId}/${path}`, { method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as { today?: unknown } }
  }
  const lists = () => [s.sent.length - 1, s.kinds().filter((k) => k === 'morning' || k === 'resend').length]
  return { ...s, post, lists }
}

const ANSWERS: [string, string, object][] = [
  ['"No split"', 'corrections', { kind: 'none', effectiveOn: IB_TODAY }],
  ['an entered split', 'splits', { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 }],
]

describe('his answer on a run a jump blocks', () => {
  test.each(ANSWERS)('%s sends today\'s orders by the press, one list, also after the last pass', async (_name, path, body) => {
    const s = await blockedOnTheWeb()
    await s.slot('15:00')
    s.at('15:20')
    const res = await s.post(path, body)
    expect([res.status, res.body.today]).toEqual([201, { kind: 'sent', same: false }])
    expect(s.lists()).toEqual([1, 1])
    expect(await s.parts()).toBe(2)
  })

  test('after the close the press says nothing of today: the plan is the next day\'s', async () => {
    const s = await blockedOnTheWeb()
    s.at('16:30')
    const res = await s.post('corrections', { kind: 'none', effectiveOn: IB_TODAY })
    expect([res.status, res.body.today, s.lists()]).toEqual([201, undefined, [0, 0]])
  })

  test('with no hooks the reply says no orders went out, and the next pass sends them', async () => {
    const s = await blockedOnTheWeb(false)
    s.at('10:15')
    expect((await s.post('corrections', { kind: 'none', effectiveOn: IB_TODAY })).body.today).toEqual({ kind: 'none', why: 'inactive' })
    expect(s.lists()).toEqual([0, 0])
    await s.slot('10:30')
    expect(s.lists()).toEqual([1, 1])
  })

  test('the answer of a run the split paused sends one list too', async () => {
    const s = await blockedOnTheWeb()
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    await s.slot('10:00')
    expect((await s.run()).status).toBe('paused')
    const before = s.sent.length
    s.at('10:15')
    expect((await s.post('corrections', { kind: 'none' })).body.today).toEqual({ kind: 'sent', same: false })
    expect([s.sent.length - before, s.kinds().filter((k) => k === 'morning' || k === 'resend').length]).toEqual([1, 1])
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
