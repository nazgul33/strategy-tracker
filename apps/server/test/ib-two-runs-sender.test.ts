import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { referenceAfterCandles } from '../src/wire/ib-premarket'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { JUMP, STORED, replaced, servedAndSkipped } from './ib-two-runs-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

type Setup = Awaited<ReturnType<typeof servedAndSkipped>>

/** The sender again, a later pass and the candle run with the day's 04:00 candle: no message and no row more. */
async function nothingMore({ s, b, sender }: Setup) {
  const before = { sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }
  expect(await sendWaitingOrders(sender, 'TQQQ')).toEqual(new Set())
  await s.pass('10:00', true)
  s.candle(101_000n)
  s.at('10:03')
  expect(await referenceAfterCandles(s.deps, STORED)).toBe(0)
  expect({ sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }).toEqual(before)
}

describe('two runs on one ticker: the waiting orders\' sender stores the price after a dismissal', () => {
  test('at 05:10: A gets its replacement once, B its orders once', async () => {
    const runs = await servedAndSkipped()
    const { s, b, dismiss } = runs
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['skipped'])
    s.price.value = 101_000n
    expect((await dismiss('05:10')).status).toBe(200)
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
    expect(s.sent).toHaveLength(4)
    expect(replaced(s.sent[2]!)).toBe(true)
    expect(s.sent[2]).toContain('Tq  TQQQ')
    expect(replaced(s.sent[3]!)).toBe(false)
    expect(s.sent[3]).toContain('T2  TQQQ')
    expect(await s.sentNow()).toBe('same')
    await nothingMore(runs)
  })

  test('at 09:30: B gets its orders; A gets nothing by itself', async () => {
    const runs = await servedAndSkipped()
    const { s, b, dismiss } = runs
    s.price.value = 101_000n
    await dismiss('09:30')
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
    expect(s.sent).toHaveLength(3)
    expect(await s.sentNow()).toBe('differs')
    await nothingMore(runs)
  })

  test('a jump price: A is paused with the cancel line and no replacement; B, with no shares, gets its orders', async () => {
    const runs = await servedAndSkipped({ shares: 'a' })
    const { s, b, dismiss } = runs
    s.price.value = JUMP
    await dismiss('05:10')
    expect((await s.f.repos.ibRunRepo.get(s.runId))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
    expect(s.sent).toHaveLength(4)
    expect(s.sent[2]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(s.sent[3]).toContain('Infinite Buying orders for')
    await nothingMore(runs)
  })

  test('a jump price with shares in both: the waiting run is held too, with no cancel line, and no orders go out', async () => {
    const runs = await servedAndSkipped({ shares: 'both' })
    const { s, b, dismiss } = runs
    s.price.value = JUMP
    await dismiss('05:10')
    expect((await s.f.repos.ibRunRepo.get(b))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['skipped', 'paused'])
    expect(s.sent).toHaveLength(4)
    expect(s.sent[3]).toContain(t('ib-split-head-premarket', 'en', { name: 'T2', ticker: 'TQQQ' }))
    expect(s.sent[3]).not.toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    await nothingMore(runs)
  })

  test('a released run that the sender sends anyway is not also sent a replacement', async () => {
    const runs = await servedAndSkipped()
    const { s, b, sender, entryId } = runs
    await s.f.repos.splitCalendarRepo.dismiss(entryId)
    s.price.value = 101_000n
    s.at('05:10')
    const a = (await s.f.repos.ibRunRepo.get(s.runId))!
    expect(await sendWaitingOrders(sender, 'TQQQ', [a], 'a recorded split', new Set([a.id]))).toEqual(new Set([a.id, b]))
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
    expect(s.sent).toHaveLength(4)
  })

  test('the candle run and the sender at the same moment: each run is sent once', async () => {
    const runs = await servedAndSkipped()
    const { s, b, sender, entryId } = runs
    await s.f.repos.splitCalendarRepo.dismiss(entryId)
    s.price.value = 101_000n
    s.candle(101_000n)
    s.at('05:03')
    await Promise.all([referenceAfterCandles(s.deps, STORED), sendWaitingOrders(sender, 'TQQQ')])
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
    expect(s.sent).toHaveLength(4)
  })

  test('serving the other runs fails: the waiting run is sent all the same', async () => {
    const runs = await servedAndSkipped()
    const { s, b, sender, entryId } = runs
    await s.f.repos.splitCalendarRepo.dismiss(entryId)
    s.price.value = 101_000n
    s.at('05:10')
    const list = s.f.repos.ibRunRepo.list.bind(s.f.repos.ibRunRepo)
    let asked = 0
    s.f.repos.ibRunRepo.list = async () => {
      if (++asked > 1) throw new Error('db down')
      return list()
    }
    expect(await sendWaitingOrders(sender, 'TQQQ')).toEqual(new Set([b]))
    expect(s.kinds(b)).toEqual(['skipped', 'resend'])
  })
})
