import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { cancelDueDays } from '../src/wire/ib-due-cancels'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { IB_TODAY, silence } from './ib-day-fixture'
import { NEXT, PAUSED, cancelRows, pause, pauses, record, resume, runOf, turnFree, type Day } from './ib-pause-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

describe("the pause's cancel message", () => {
  test('one that reached no chat is repeated by the passes, the run still paused', async () => {
    const d = await fixedDay()
    const { f, deps, runId, chats, sent } = d
    chats.down = true
    d.at('09:00')
    expect((await pause(d)).status).toBe(200)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    expect(await turnFree(f, runId)).toBe(true)
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    await runIbMorning(deps, { kind: 'retry' })
    expect(pauses(sent)).toHaveLength(1)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])
    expect((await runOf(d)).status).toBe('paused')
  })

  test('a pass sends it from the stored rows alone, once', async () => {
    const d = await fixedDay()
    const { f, deps, runId, sent } = d
    await f.repos.ibDayCancelRepo.cancel({
      runId, tradeDate: IB_TODAY, by: { cause: 'pause' }, dayHoldTo: NEXT, pause: 'owner',
      row: { runId, tradeDate: IB_TODAY, kind: 'cancelled', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6, delivery: 'none' },
    })
    await runIbMorning(deps, { kind: 'retry' })
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(pauses(sent)).toHaveLength(1)
    expect(sent.at(-1)).toContain('11.34')
    expect(sent.at(-1)).toContain('11.50')
    expect(sent.at(-1)!.split('\n').slice(-2)).toEqual([t('ib-day-cancelled-filled', 'en'), t('ib-day-cancelled-end-pause', 'en')])
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])
  })

  test('one that cannot be built lets the turn go and is sent by a later pass', async () => {
    const d = await fixedDay()
    const { f, deps, runId, sent } = d
    const forDates = f.repos.ibDayPlanRepo.forDates.bind(f.repos.ibDayPlanRepo)
    let reads = 0
    // the first read is the pause's under the lock, the second the message's
    f.repos.ibDayPlanRepo.forDates = async (...a) => { if (++reads === 2) throw new Error('db down'); return forDates(...a) }
    expect((await pause(d)).status).toBe(200)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect(pauses(sent)).toHaveLength(1)
  })

  test('it goes out behind an orders message still on its way, and no run lock is held while it waits', async () => {
    const d = await fixedDay()
    const { f, runId, sent } = d
    const earlier = takeSendTurn(f.repos.ibDayLogRepo, runId)
    const done = pause(d)
    await new Promise((r) => setTimeout(r, 20))
    expect(await withRunLock(runId, async () => f.ib.cancels.length)).toBe(1)
    expect(pauses(sent)).toEqual([])
    earlier.done()
    expect((await done).status).toBe(200)
    expect(pauses(sent)).toHaveLength(1)
  })

  test('a pause that meets the pass is one or the other: no orders after the cancel', async () => {
    const d = await holdingDay()
    const { f, deps, sent } = d
    await Promise.all([runIbMorning(deps, { kind: 'early' }), pause(d)])
    const orders = sent.findIndex((s) => s.includes('11.34') && !s.includes(PAUSED))
    const cancel = sent.findIndex((s) => s.includes(PAUSED))
    expect([orders, cancel]).toEqual(f.ib.plans.length === 0 ? [-1, -1] : [0, 1])
  })

  test('a pause that arrives while the pass is sending the orders comes after them', async () => {
    const d = await holdingDay()
    const { f, deps, runId, sent } = d
    const send = deps.send
    let paused: ReturnType<typeof pause> | undefined
    let atSend: unknown
    // The pass's first send is the orders message: the pause starts inside it, and the message leaves only once the cancel is written.
    deps.send = async (...a) => {
      if (paused === undefined) {
        paused = pause(d)
        for (let i = 0; i < 100 && f.ib.cancels.length === 0; i++) await new Promise((r) => setTimeout(r, 2))
        await new Promise((r) => setTimeout(r, 20))
        atSend = { plans: f.ib.plans.length, cancels: f.ib.cancels.length, sent: sent.length }
      }
      await send(...a)
    }
    await runIbMorning(deps, { kind: 'early' })
    expect((await paused!).status).toBe(200)
    expect(atSend).toEqual({ plans: 2, cancels: 1, sent: 0 })
    expect(sent).toHaveLength(2)
    expect(sent[0]).not.toContain(PAUSED)
    const lines = sent[1]!.split('\n')
    expect(lines[0]).toBe(t('ib-day-cancelled-pause', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    expect(lines).toHaveLength(11) // every order of the message before it
    for (const line of lines.slice(1, -2)) expect(sent[0]).toContain(line)
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect((await runOf(d)).status).toBe('paused')
    await runIbMorning(deps, { kind: 'retry' })
    expect(sent).toHaveLength(2)
    expect(await turnFree(f, runId)).toBe(true)
  })
})

describe('the passes owe nothing more for a day the pause cancelled', () => {
  /** A split recorded and a stored price in its band: what would cancel or hold a run whose day has no mark. */
  async function splitShows(d: Day) {
    await record(d.f)
    d.f.ib.refs[0]!.price = 50_000n
  }

  test('a run the owner paused gets no second message, split cancel or hold', async () => {
    const d = await fixedDay()
    await pause(d)
    await splitShows(d)
    await cancelDueDays(pauseDepsOf(d.deps))
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toHaveLength(2)
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await runOf(d)).toMatchObject({ status: 'paused', holdReason: null })
  })

  test('nor does one resumed the same day', async () => {
    const d = await fixedDay()
    await pause(d)
    await resume(d)
    await splitShows(d)
    await cancelDueDays(pauseDepsOf(d.deps))
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toHaveLength(2)
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await runOf(d)).toMatchObject({ status: 'active', holdReason: null })
  })
})
