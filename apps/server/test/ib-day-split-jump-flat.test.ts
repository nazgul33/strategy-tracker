import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { IB_PREV, addIbRun, ibFill } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const JUMP = 50_500n // $5.05 against the last close of $10.00

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** Two active runs on TQQQ: A holds 10 shares (bought at the last close), B holds none. */
async function twoRuns() {
  const s = await premarketSetup()
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  const b = await addIbRun(s.f, 'TQQQ', 'T2')
  return { s, a: s.runId, b }
}
const pauseMessages = (sent: string[]) => sent.filter((m) => m.includes('A price check compared TQQQ'))
const pausing = async () => {
  const runs = await twoRuns()
  runs.s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
  return runs
}

describe('a jump morning with a run that holds shares and one with none', () => {
  test('at 04:30: both are paused with one message each, and neither is sent orders', async () => {
    const { s, a, b } = await pausing()
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual({ ...NONE, paused: 2 })
    expect(s.f.ib.holds.map((h) => h.runId)).toEqual([a, b])
    for (const id of [a, b]) {
      expect((await s.f.repos.ibRunRepo.get(id))!.status).toBe('paused')
      expect(s.kinds(id)).toEqual(['paused'])
    }
    expect(s.sent).toHaveLength(2)
    expect(pauseMessages(s.sent)).toHaveLength(2)
  })

  test('no price at 04:30: both wait; the price at 05:00 pauses both, with no orders to cancel', async () => {
    const { s, a, b } = await pausing()
    expect(await s.pass('04:30')).toEqual({ ...NONE, skipped: 2 })
    expect(s.sent).toHaveLength(2)
    s.price.value = JUMP
    expect(await s.pass('05:00')).toEqual({ ...NONE, paused: 2 })
    expect(s.f.ib.holds.filter((h) => h.reason === 'split-suspected').map((h) => h.runId)).toEqual([a, b])
    expect([s.kinds(a), s.kinds(b)]).toEqual([['skipped', 'paused'], ['skipped', 'paused']])
    expect(s.sent).toHaveLength(4)
    expect(pauseMessages(s.sent)).toHaveLength(2)
    for (const message of pauseMessages(s.sent)) expect(message).not.toContain(t('split-pause-filled', 'en'))
    expect(await s.pass('06:00')).toEqual({ ...NONE, paused: 2 })
    expect(s.sent).toHaveLength(4)
  })
})
