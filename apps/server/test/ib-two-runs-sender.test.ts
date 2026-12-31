import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { JUMP, replaced, servedAndSkipped } from './ib-two-runs-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

type Setup = Awaited<ReturnType<typeof servedAndSkipped>>

/** The sender again and a later pass: no message and no row more. */
async function nothingMore({ s, b, sender }: Setup, hhmm = '10:00') {
  const before = { sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }
  expect(await sendWaitingOrders(sender, 'TQQQ')).toEqual(new Set())
  await s.pass(hhmm, true)
  expect({ sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }).toEqual(before)
}

describe('two runs on one ticker: the waiting orders\' sender stores the price after a dismissal', () => {
  // Run A's parts are an old day's (sent on the last close before this change), so the pass that finds them differing from the stored price tells it.
  // The case needs a served run with no price stored, which only such a day is.
  test.each(['05:10', '09:30'])('at %s: B gets its orders once; A is sent no orders, the next pass tells it once that they differ', async (hhmm) => {
    const runs = await servedAndSkipped()
    const { s, b, dismiss } = runs
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['skipped'])
    s.price.value = 101_000n
    expect((await dismiss(hhmm)).status).toBe(200)
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['skipped', 'morning'])
    expect(s.sent).toHaveLength(2)
    expect(replaced(s.sent[1]!)).toBe(false)
    expect(s.sent[1]).toContain('T2  TQQQ')
    expect(await s.sentNow()).toBe('differs')
    await s.pass('10:00', true)
    expect(s.kinds()).toEqual(['morning', 'changed'])
    expect(s.sent).toHaveLength(3)
    expect(s.sent[2]).toContain('no longer match the books')
    await nothingMore(runs, '10:30')
  })

  test('a jump price: A is paused with the cancel line and no replacement; B, with no shares, gets its orders', async () => {
    const runs = await servedAndSkipped({ shares: 'a' })
    const { s, b, dismiss } = runs
    s.price.value = JUMP
    await dismiss('05:10')
    expect((await s.f.repos.ibRunRepo.get(s.runId))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['skipped', 'morning'])
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(s.sent[2]).toContain('Infinite Buying orders for')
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
    expect(s.sent).toHaveLength(3)
    expect(s.sent[2]).toContain(t('ib-split-head-premarket', 'en', { name: 'T2', ticker: 'TQQQ' }))
    expect(s.sent[2]).not.toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    await nothingMore(runs)
  })

  test('a released run whose orders are out gets nothing; `only` limits the runs looked at', async () => {
    const runs = await servedAndSkipped()
    const { s, b, sender, entryId } = runs
    await s.f.repos.splitCalendarRepo.dismiss(entryId)
    s.price.value = 101_000n
    s.at('05:10')
    const a = (await s.f.repos.ibRunRepo.get(s.runId))!
    expect(await sendWaitingOrders(sender, 'TQQQ', [a], 'a recorded split', new Set([a.id]))).toEqual(new Set())
    expect(s.kinds(b)).toEqual(['skipped'])
    expect(await sendWaitingOrders(sender, 'TQQQ', [a], 'a recorded split')).toEqual(new Set([b]))
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['skipped', 'morning'])
    expect(s.sent).toHaveLength(2)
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
    expect(s.kinds(b)).toEqual(['skipped', 'morning'])
  })
})
