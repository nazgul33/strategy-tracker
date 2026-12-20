import { expect, test } from 'bun:test'
import { takeSendTurn } from '../src/domain/send-turns'
import { skippedDay } from '../src/pipeline/ib-day-skip'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { deferred, tick } from './deferred'

const settled = async (p: Promise<unknown>): Promise<boolean> => {
  let done = false
  void p.then(() => { done = true })
  await tick(0)
  return done
}

test('the send turns of a run follow the day log, so a copy of the repositories object shares them (#240.5)', async () => {
  const restore = silence()
  try {
    const s = await ibDaySetup({}, { close: 'throw' })
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
    const { promise: gate, release } = deferred()
    const { promise: reached, release: inSend } = deferred()
    s.deps.send = async () => { inSend(); await gate }
    s.deps.repos = { ...s.f.repos }
    const skipping = skippedDay(s.deps, s.runId, IB_TODAY, 'no-data')
    await reached
    const next = takeSendTurn(s.f.repos.ibDayLogRepo, s.runId).wait()
    expect(await settled(next)).toBe(false)
    release()
    expect(await skipping).toBe('skipped')
    expect(await settled(next)).toBe(true)
  } finally {
    restore()
  }
})
