import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { dayStateOf } from '../src/domain/ib/day-plan'
import { loadIbDetail } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { skippedDay } from '../src/pipeline/ib-day-skip'
import { afterWrite } from '../src/wire/ib-after-write'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { testJumpNow } from '../src/wire/split-jump'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { IB_TODAY, silence } from './ib-day-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'

const BY = { cause: 'split', splitOn: IB_TODAY } as const

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** The mark, its row, told: the state a day is in once the owner has the cancel message. */
async function cancelled(d: Awaited<ReturnType<typeof holdingDay>>) {
  const logged = (await markCancelled(d.f.repos, d.runId, IB_TODAY, BY))!
  logged.turn!.done()
  await d.f.repos.ibDayLogRepo.setDelivery(logged.logId, 'telegram')
}

describe('a cancelled day', () => {
  test('nothing is fixed after a cancel: a pass, a settle and a waiting send write nothing', async () => {
    const { f, runId, run, deps, after, sent } = await holdingDay()
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, BY)
    await runIbMorning(deps, { kind: 'early' })
    await afterWrite(run, after, 'a settle')
    await sendWaitingOrders(after, 'TQQQ')
    expect(await skippedDay(deps, runId, IB_TODAY, 'no-data')).toBe('nothing')
    expect([f.ib.plans, f.ib.logs, f.ib.holds, sent]).toEqual([[], [], [], []])
  })

  test('a day with no fixed part gets no mark', async () => {
    const { f, runId } = await holdingDay()
    expect(await markCancelled(f.repos, runId, IB_TODAY, BY)).toBeNull()
    expect([f.ib.cancels, f.ib.logs, f.ib.holds]).toEqual([[], [], []])
  })

  test('the mark is written once, and the day reads its parts and its mark', async () => {
    const d = await fixedDay()
    const { f, runId, view, run } = d
    expect(await dayStateOf(f.repos, runId, IB_TODAY, '11:00')).toEqual({ limit: true, close: true, cancelled: false, again: 'no' })
    await cancelled(d)
    expect(await markCancelled(f.repos, runId, IB_TODAY, { cause: 'pause' })).toBeNull()
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled')).toHaveLength(1)
    expect(f.ib.holds).toHaveLength(1)
    expect(await dayStateOf(f.repos, runId, IB_TODAY, '11:00')).toEqual({ limit: true, close: true, cancelled: true, again: 'no' })
    const detail = await loadIbDetail(run, view)
    expect([detail.plan.blocked, detail.plan.orders, detail.undelivered]).toEqual(['cancelled', [], false])
  })

  test('an undelivered day with a cancel mark is not sent again', async () => {
    const d = await holdingDay()
    const { f, deps, chats } = d
    chats.down = true
    await runIbMorning(deps, { kind: 'early' })
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'morning', delivery: 'none' })
    await cancelled(d)
    chats.down = false
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
  })

  test('Resend of a cancelled day answers 409 ib-nothing-to-send', async () => {
    const d = await fixedDay()
    await cancelled(d)
    expect(await d.req('POST', `/api/ib/runs/${d.runId}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
  })

  test('a recorded split on a premarket hold raised today leaves the run paused, cancels once and sends no orders', async () => {
    const d = await fixedDay()
    const { f, runId, after, deps, sent } = d
    f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    f.ib.refs[0]!.price = 50_000n
    await testJumpNow(pauseDepsOf(deps), 'TQQQ')
    await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }], [], '2026-12-04')
    await makeIbAfterSplit(after)({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
    expect((await f.repos.ibRunRepo.get(runId))!.status).toBe('paused')
    expect(f.ib.logs.filter((l) => l.kind === 'morning')).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled')).toHaveLength(1)
    expect(f.ib.cancels).toHaveLength(1)
    // the orders of 04:30 and the pause message that lists them to cancel, nothing after
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain('Cancel at the broker')
  })
})
