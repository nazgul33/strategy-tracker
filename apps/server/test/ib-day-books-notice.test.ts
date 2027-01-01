import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibFill, silence } from './ib-day-fixture'
import { fixedDay } from './ib-plan-fixture'

const CHANGED = 'no longer match the books'
const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const notices = (sent: readonly string[]) => sent.filter((s) => s.includes(CHANGED))

/** The day fixed at 04:30, then a late fill that moves the books. */
async function moved() {
  const day = await fixedDay()
  await ibFill(day.f, day.runId, 'buy', 5, 90_000n, IB_PREV)
  return day
}

describe('the passes raise the notice', () => {
  test('a notice that reached no chat is sent by the next pass once the chats work, and a pass after that sends none', async () => {
    const off = silence()
    try {
      const { f, deps, runId, chats, at, sent } = await moved()
      chats.down = true
      at('05:00')
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual(NONE)
      expect(notices(sent)).toEqual([])
      expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
      chats.down = false
      at('06:00')
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual(NONE)
      expect(notices(sent)).toHaveLength(1)
      at('07:00')
      expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
      expect(notices(sent)).toHaveLength(1)
      expect(f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
    } finally {
      off()
    }
  })

  test('a retry and a final pass with every run served tell it too', async () => {
    for (const [time, kind] of [['07:00', 'retry'], ['15:00', 'final']] as const) {
      const { deps, at, sent } = await moved()
      at(time)
      expect(await runIbMorning(deps, { kind })).toBe('idle')
      expect(notices(sent)).toHaveLength(1)
    }
  })

  test('a day whose books match the parts is told nothing', async () => {
    const { f, deps, at, sent } = await fixedDay()
    at('05:00')
    await runIbMorning(deps, { kind: 'early' })
    expect(notices(sent)).toEqual([])
    expect(f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })

  test('a day with a cancel mark is told nothing', async () => {
    const { f, deps, runId, at, sent } = await moved()
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'pause' })
    at('05:00')
    await runIbMorning(deps, { kind: 'early' })
    expect(notices(sent)).toEqual([])
  })

  test('a failure of the check is logged and changes nothing of the pass', async () => {
    const { f, deps, at, sent } = await moved()
    f.repos.ibDayNoticeRepo.has = async () => { throw new Error('database down') }
    at('05:00')
    const off = silence()
    try {
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual(NONE)
    } finally {
      off()
    }
    expect(notices(sent)).toEqual([])
  })
})
