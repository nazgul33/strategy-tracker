import { describe, expect, test } from 'bun:test'
import type { NyNow } from '../src/domain/ib/order-day'
import { logStoredDay } from '../src/wire/ib-stored-send'
import { sendChangedOrders, sendIbOrders } from '../src/wire/ib-orders'
import { takeSendTurn } from '../src/domain/send-turns'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { deferred } from './deferred'
import { fixSent } from './ib-plan-fixture'

const TUE_10H: NyNow = nyNow(IB_TODAY, '10:00')

/** A run on TQQQ since Monday with Monday's close and Tuesday's reference price stored, read on Tuesday at 10:00 New York. */
async function setup() {
  const s = await ibDaySetup()
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  const notify = (over: { allowedChatIds?: string[]; send?: typeof s.deps.send } = {}) => ({
    allowedChatIds: over.allowedChatIds ?? ['c1'], send: over.send ?? s.deps.send, notificationRepo: s.f.repos.notificationRepo,
  })
  /** The day's orders logged as the resend route logs them: a row, `pending`, and the message's turn. */
  const logged = async () => {
    if (s.f.ib.plans.length === 0) await fixSent(s.f.repos, s.runId)
    return (await logStoredDay((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now: TUE_10H }))!
  }
  const delivery = (id: number) => s.f.ib.logs.find((l) => l.id === id)!.delivery
  const waits = async (p: Promise<unknown>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 20))])
  return { ...s, notify, logged, delivery, waits }
}

describe('sendIbOrders writes the delivery of its row', () => {
  test('sendIbOrders writes telegram when a chat got it', async () => {
    const s = await setup()
    const l = await s.logged()
    expect(await sendIbOrders(s.notify(), s.f.repos.ibDayLogRepo, s.runId, l, l.plan, 'en')).toEqual({ delivery: 'telegram', recorded: 1 })
    expect(s.delivery(l.logId)).toBe('telegram')
    expect(s.sent).toHaveLength(1)
  })

  test('every chat throws: none', async () => {
    const restore = silence()
    try {
      const s = await setup()
      const l = await s.logged()
      const send = async () => { throw new Error('telegram down') }
      expect(await sendIbOrders(s.notify({ send }), s.f.repos.ibDayLogRepo, s.runId, l, l.plan, 'en')).toEqual({ delivery: 'none', recorded: 1 })
      expect(s.delivery(l.logId)).toBe('none')
    } finally {
      restore()
    }
  })

  test('no allowed chat: web', async () => {
    const s = await setup()
    const l = await s.logged()
    expect(await sendIbOrders(s.notify({ allowedChatIds: [] }), s.f.repos.ibDayLogRepo, s.runId, l, l.plan, 'en')).toEqual({ delivery: 'web', recorded: 1 })
    expect(s.delivery(l.logId)).toBe('web')
    expect(s.sent).toEqual([])
  })

  test('a send that throws before it ends writes none, and lets the next turn of the run go', async () => {
    const restore = silence()
    try {
      const s = await setup()
      const l = await s.logged()
      const broken = { ...l.plan, assumedSplits: 'not a list' } as never
      expect(await sendIbOrders(s.notify(), s.f.repos.ibDayLogRepo, s.runId, l, broken, 'en')).toEqual({ delivery: 'none', recorded: 0 })
      expect(s.delivery(l.logId)).toBe('none')
      expect(s.sent).toEqual([])
      expect(await s.waits(takeSendTurn(s.f.repos.ibDayLogRepo, s.runId).wait())).toBe(true) // the turn of the failed send is done
    } finally {
      restore()
    }
  })

  test('the row is pending between the insert and the send', async () => {
    const s = await setup()
    const l = await s.logged()
    expect(s.delivery(l.logId)).toBe('pending')
    const { promise: gate, release } = deferred()
    const sending = sendIbOrders(s.notify({ send: async () => { await gate } }), s.f.repos.ibDayLogRepo, s.runId, l, l.plan, 'en')
    for (let i = 0; i < 50; i++) await Promise.resolve()
    expect(s.delivery(l.logId)).toBe('pending')
    release()
    expect(await sending).toEqual({ delivery: 'telegram', recorded: 1 })
    expect(s.delivery(l.logId)).toBe('telegram')
  })

  test('a send waits for the turn before it, and marks its own turn done', async () => {
    const s = await setup()
    const first = await s.logged()
    const second = await s.logged()
    const sending = sendIbOrders(s.notify(), s.f.repos.ibDayLogRepo, s.runId, second, second.plan, 'en')
    expect(await s.waits(sending)).toBe(false)
    expect(s.sent).toEqual([])
    first.turn.done()
    await sending
    expect(s.sent).toHaveLength(1)
    expect(await s.waits(takeSendTurn(s.f.repos.ibDayLogRepo, s.runId).wait())).toBe(true)
  })
})

describe('sendChangedOrders', () => {
  test('sendChangedOrders answers the delivery, and null when nothing is logged', async () => {
    const s = await setup()
    const deps = { repos: s.f.repos, now: TUE_10H, notify: s.notify() }
    const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
    expect(await sendChangedOrders(await run(), 'en', deps)).toBe('telegram')
    expect(s.f.ib.logs.map((l) => [l.kind, l.delivery])).toEqual([['resend', 'telegram']])
    expect(await sendChangedOrders(await run(), 'en', deps)).toBeNull() // the same orders: nothing is logged
    expect(s.f.ib.logs).toHaveLength(1)
    await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
    expect(await sendChangedOrders(await run(), 'en', deps)).toBe('telegram')
    expect(s.f.ib.logs.map((l) => [l.kind, l.delivery])).toEqual([['resend', 'telegram'], ['resend', 'telegram']])
    expect(s.sent).toHaveLength(2)
  })

  test('a changed plan whose every send throws answers none, the row none', async () => {
    const restore = silence()
    try {
      const s = await setup()
      const send = async () => { throw new Error('telegram down') }
      const deps = { repos: s.f.repos, now: TUE_10H, notify: s.notify({ send }) }
      expect(await sendChangedOrders((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', deps)).toBe('none')
      expect(s.f.ib.logs.map((l) => [l.kind, l.delivery])).toEqual([['resend', 'none']])
    } finally {
      restore()
    }
  })
})
