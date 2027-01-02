import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { openSplitEvents } from '../src/wire/split-events'
import { IB_TODAY, addIbRun, silence } from './ib-day-fixture'
import { cancelRows, pause, pauses, turnFree } from './ib-pause-fixture'
import { fixedDay } from './ib-plan-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** The day fixed and sent while the outside calendar said open; it says closed from `calendar.open = false` on. */
async function sentThenClosed() {
  const calendar = { open: true }
  const d = await fixedDay({ crossCheck: async () => ({ agree: calendar.open, remoteOpen: calendar.open }) })
  return { ...d, calendar }
}

describe('a closed answer and a cancelled day', () => {
  test('a cancel message that reached no chat is repeated for an unmarked run, until delivered, and nothing else is done for it', async () => {
    const d = await sentThenClosed()
    const { f, deps, runId, chats, sent, calendar } = d
    chats.down = true
    d.at('09:00')
    expect((await pause(d)).status).toBe(200)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    calendar.open = false
    const before = { plans: f.ib.plans.length, logs: f.ib.logs.length, holds: f.ib.holds.length }

    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    expect(await turnFree(f, runId)).toBe(true)

    chats.down = false
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    expect(pauses(sent)).toHaveLength(1)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])

    // Told, the run is served; no later pass says it again.
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    expect(await runIbMorning(deps, { kind: 'early' })).toBe('market-closed')
    expect(pauses(sent)).toHaveLength(1)
    expect({ plans: f.ib.plans.length, logs: f.ib.logs.length, holds: f.ib.holds.length }).toEqual(before)
  })

  test('a split that paused the run while the chat was down: its pause message is sent on the closed day, once', async () => {
    const d = await sentThenClosed()
    const { f, deps, runId, chats, sent, calendar } = d
    f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    await f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })
    chats.down = true
    d.at('10:40')
    await openSplitEvents(pauseDepsOf(deps))
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    calendar.open = false
    d.at('11:00')
    const before = sent.length
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')

    chats.down = false
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    expect(sent.slice(before)).toHaveLength(1)
    expect(sent.at(-1)).toContain('Cancel at the broker')
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])
    expect(await turnFree(f, runId)).toBe(true)
  })

  test('an unmarked run with no cancelled day gets nothing', async () => {
    const d = await sentThenClosed()
    const { f, deps, sent, calendar } = d
    const other = await addIbRun(f, 'TQQQ', 'Other')
    calendar.open = false
    const messages = sent.length
    const logs = f.ib.logs.length
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('market-closed')
    // The closed-market message, for the run not served yet, and no message of either run's own.
    expect(sent.slice(messages)).toHaveLength(1)
    expect(sent.at(-1)).not.toContain('Tq  TQQQ')
    expect(cancelRows(f)).toEqual([])
    expect(f.ib.logs).toHaveLength(logs)
    expect(f.ib.plans.filter((p) => p.runId === other && p.tradeDate === IB_TODAY)).toEqual([])
  })
})
