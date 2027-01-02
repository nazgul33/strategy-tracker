import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { NONE, JUMP, servedAndOpen, type TwoRuns } from './ib-two-runs-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** A later pass: no message and no row more. */
async function nothingMore({ s, b }: TwoRuns, hhmm = '07:30') {
  const before = { sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }
  await s.pass(hhmm, true)
  expect({ sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }).toEqual(before)
}

describe('two runs on one ticker: run A\'s orders out at 04:30, run B still open when a later pass stores the price', () => {
  // Run A's parts are an old day's (sent on the last close before this change), so the pass that finds them differing from the stored price tells it.
  // The case needs a served run with no price stored, which only such a day is.
  test.each(['07:00', '09:30'])('%s: B gets its orders once; A is sent no orders, is told once that they differ and reads differs', async (hhmm) => {
    const runs = await servedAndOpen()
    const { s, b } = runs
    s.price.value = 101_000n
    expect(await s.pass(hhmm, true)).toEqual({ ...NONE, sent: 1 })
    expect(s.kinds()).toEqual(['morning', 'changed'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toContain('T2  TQQQ')
    expect(s.sent[1]).toContain('no longer match the books')
    expect(await s.sentNow()).toBe('differs')
    await nothingMore(runs, '10:00')
  })

  test.each(['a', 'both'] as const)('a jump price, shares in %s: each run is paused with one message, only A is told to cancel, no orders go out', async (shares) => {
    const runs = await servedAndOpen({ shares })
    const { s, b } = runs
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    s.price.value = JUMP
    expect(await s.pass('07:00', true)).toEqual({ ...NONE, paused: 1 })
    for (const id of [s.runId, b]) expect((await s.f.repos.ibRunRepo.get(id))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'cancelled'])
    expect(s.kinds(b)).toEqual(['paused'])
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toContain(t('split-pause-filled', 'en'))
    expect(s.sent[1]).toContain('A price check compared TQQQ')
    expect(s.sent[1]).not.toContain(t('split-pause-filled', 'en'))
    await nothingMore(runs)
  })
})
