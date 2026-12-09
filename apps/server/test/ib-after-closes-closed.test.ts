import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { makeDailyChangedHook } from '../src/wire/ib-after-closes'
import { WED } from './ib-assumed-http-fixture'
import { closedScenario, reading, type SeededRun } from './ib-closed-as-of-fixture'
import { listIbLog } from './ib-http-fixture'
import { setup } from './vr-day-fixture'

const AFTER_CLOSE = '2026-12-09T22:05:00Z'
const THU = '2026-12-10'
const THU_AFTER_CLOSE = '2026-12-10T22:05:00Z'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

/** The hook of the daily writers over the scenario's repositories, with every message it would send recorded. */
async function hooked(s: SeededRun, clock: { iso: string }) {
  const sent: string[] = []
  const day = await setup({ repos: s.f.repos, send: async (_c, text) => { sent.push(text) }, now: () => new Date(clock.iso) })
  return { sent, hook: makeDailyChangedHook(day.deps) }
}

describe('a changed close of a closed run\'s ticker', () => {
  test("a changed close of a closed-only ticker's close day withdraws nothing, sends nothing, and the detail moves once", async () => {
    const s = await closedScenario()
    const clock = { iso: '2026-12-09T15:00:00Z' }
    const { sent, hook } = await hooked(s, clock)
    const logBefore = await listIbLog(s.req, s.runId)
    await s.close(WED, 300_000n, 301_000n)
    hook('TQQQ', [WED])
    await hook.idle()
    expect(sent).toEqual([])
    expect(await listIbLog(s.req, s.runId)).toEqual(logBefore)

    clock.iso = AFTER_CLOSE
    s.setNow(AFTER_CLOSE)
    const d = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
    expect(d.lastClose).toEqual({ date: WED, close: '300000' })
    expect(d.books).toMatchObject({ shares: 136, evalCents: 408_000, valueCents: 983_724 })
  })

  test('a change dated C + 1 moves nothing', async () => {
    const s = await closedScenario()
    await s.close(WED, 300_000n, 301_000n)
    const clock = { iso: THU_AFTER_CLOSE }
    s.setNow(THU_AFTER_CLOSE)
    const { sent, hook } = await hooked(s, clock)
    const before = await reading(s)
    await s.close(THU, 290_000n, 291_000n)
    hook('TQQQ', [THU])
    await hook.idle()
    expect(sent).toEqual([])
    expect(await reading(s)).toEqual(before)
  })
})
