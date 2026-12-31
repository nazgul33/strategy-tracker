import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { holdSplitJumps } from '../src/wire/ib-split-jump'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, silence, type Fakes } from './ib-day-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'

const SPLIT = { ticker: 'TQQQ', effectiveOn: IB_TODAY }
const FROM = { numerator: 2, denominator: 1 }
const CANCEL = 'Cancel at your broker'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** An `n`-for-1 split dated today as the recorder writes it (a second call amends the ratio), with the stored closes put on its basis. */
const record = (f: Fakes, n: number) =>
  f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: n, denominator: 1 }], [], '2026-12-04')

type Day = Awaited<ReturnType<typeof holdingDay>>

/** The step that follows a record, taking the recorder's context as the recorder hands it. */
const stepOf = (d: Day): ((split: typeof SPLIT, ctx?: { amendedFrom: typeof FROM }) => Promise<void>) => makeIbAfterSplit(d.after)

/** The day fixed at 04:30, then a 2-for-1 split dated today recorded. */
async function splitDay() {
  const d = await fixedDay()
  await record(d.f, 2)
  return { ...d, afterSplit: stepOf(d) }
}

const cancels = (sent: string[]) => sent.filter((s) => s.includes(CANCEL))
const envOf = (d: Day) => ({
  repos: d.f.repos, today: d.deps.today, now: d.after.now,
  notify: { allowedChatIds: d.deps.allowedChatIds, send: d.deps.send, notificationRepo: d.f.repos.notificationRepo }, lang: 'en' as const,
})
const cancelRow = (f: Fakes) => f.ib.logs.find((l) => l.kind === 'cancelled')
/** Whether the run's next send turn goes at once. */
async function turnFree(f: Fakes, runId: number): Promise<boolean> {
  const turn = takeSendTurn(f.repos.ibDayLogRepo, runId)
  const free = await Promise.race([turn.wait().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 200))])
  turn.done()
  return free
}

describe('a split cancels the day', () => {
  test('a recorded split cancels the day: one message with the orders, a mark, a held day', async () => {
    const { f, runId, sent, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    expect(cancels(sent)).toHaveLength(1)
    expect(sent.at(-1)).toContain('11.50') // the take-profit of 115_000n
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate, h.toDate])).toEqual([['no-data', IB_TODAY, '2026-12-09']])
    expect(f.ib.plans).toHaveLength(2) // the parts are not touched
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', ordersJson: '[]', delivery: 'telegram' })
    const lines = sent.at(-1)!.split('\n')
    expect(lines[0]).toBe(t('ib-day-cancelled-split', 'en', { name: 'Tq', ticker: 'TQQQ', splitOn: IB_TODAY, date: IB_TODAY }))
    expect(lines.at(-1)).toBe(t('ib-day-cancelled-end', 'en'))
    expect(lines).toHaveLength(10) // every sent order, 8 lines
  })

  test('a second record, and an amended ratio, cancel nothing twice', async () => {
    const { f, sent, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    await afterSplit(SPLIT)
    await record(f, 3)
    await afterSplit(SPLIT, { amendedFrom: FROM })
    expect(cancels(sent)).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled')).toHaveLength(1)
  })

  test('an amended ratio after a day fixed on the old one cancels it', async () => {
    const d = await holdingDay({ premarket: 50_500n })
    await record(d.f, 2)
    await runIbMorning(d.deps, { kind: 'early' })
    const afterSplit = stepOf(d)
    await afterSplit(SPLIT)
    expect(d.f.ib.cancels).toEqual([]) // the day was fixed on 2-for-1
    await record(d.f, 3)
    await afterSplit(SPLIT, { amendedFrom: FROM })
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(cancels(d.sent)).toHaveLength(1)
  })

  test('a split the owner enters cancels every run on the ticker whose day it changes', async () => {
    const { f, deps, req, runId: one, sent } = await holdingDay()
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    await runIbMorning(deps, { kind: 'early' })
    expect((await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
    expect(cancels(sent)).toHaveLength(2)
  })

  test('removing an owner\'s split after the orders went out cancels the day', async () => {
    const { f, deps, req, runId: one, sent } = await holdingDay({ premarket: 50_500n })
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    const entered = await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(entered.status).toBe(201)
    // the stored closes stay: the runs read them halved through the split, beside today's price of 50_500n
    // only a split no run has answered can be removed: the answer the entry wrote is taken back, and both runs assume the split
    expect((await req('DELETE', `/api/ib/runs/${one}/corrections/${entered.body.id}`)).status).toBe(204)
    await runIbMorning(deps, { kind: 'early' })
    expect(sent.at(-1)).toContain('Assumed until you answer')
    expect(f.ib.cancels).toEqual([])
    expect((await req('DELETE', `/api/ib/runs/${one}/splits/${IB_TODAY}`)).status).toBe(204)
    expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
    expect(sent.filter((s) => s.includes('no longer match the books'))).toEqual([])
  })

  test('a cancel message that reached no chat is repeated by the passes until one gets it, then no more', async () => {
    const { f, run, runId, deps, after, chats, sent } = await splitDay()
    chats.down = true
    await cancelForSplit(after, SPLIT, 'a recorded split')
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
    expect(await servedToday(f.repos, run, IB_TODAY)).toBe(false)
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['telegram'])
    expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(f.ib.plans.filter((p) => p.runId === runId)).toHaveLength(2)
  })

  test('a process that dies between the mark and the send repeats the cancel after the next start', async () => {
    const { f, runId, deps, sent } = await splitDay()
    const logged = await markCancelled(f.repos, runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'pending' })
    logged!.turn.done() // the turns are in memory: they die with the process
    await f.repos.ibDayLogRepo.sweepPendingDelivery()
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a run that holds nothing and whose orders are the same keeps its day', async () => {
    const { f, after, sent } = await fixedDay({ held: false })
    expect(sent[0]).toContain('11.11')
    await record(f, 2)
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(0)
    expect(f.ib.cancels).toEqual([])
  })

  test('a split dated tomorrow, or an answered one that changes nothing, cancels nothing', async () => {
    const { f, runId, after, sent } = await fixedDay()
    expect((await cancelForSplit(after, { ticker: 'TQQQ', effectiveOn: '2026-12-09' }, 'x')).size).toBe(0)
    await f.repos.ibCorrectionRepo.insert({ runId, kind: 'none', effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
    await record(f, 2)
    expect((await cancelForSplit(after, SPLIT, 'x')).size).toBe(0)
    expect(f.ib.cancels).toEqual([])
    expect(cancels(sent)).toEqual([])
  })

  test('the message goes out behind an orders message still on its way, and no run lock is held while it waits', async () => {
    const { f, runId, after, sent } = await splitDay()
    const earlier = takeSendTurn(f.repos.ibDayLogRepo, runId)
    const done = cancelForSplit(after, SPLIT, 'a recorded split')
    await new Promise((r) => setTimeout(r, 10))
    expect(await withRunLock(runId, async () => f.ib.cancels.length)).toBe(1)
    expect(cancels(sent)).toEqual([])
    earlier.done()
    expect((await done).size).toBe(1)
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a cancel message that cannot be built lets the turn go and is sent by a later pass', async () => {
    const { f, runId, after, deps, sent } = await splitDay()
    const forDates = f.repos.ibDayPlanRepo.forDates.bind(f.repos.ibDayPlanRepo)
    let reads = 0
    // the first read is the comparison under the lock, the second the message's
    f.repos.ibDayPlanRepo.forDates = async (...a) => { if (++reads === 2) throw new Error('db down'); return forDates(...a) }
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(1)
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a jump found with orders out writes the mark with the split hold', async () => {
    const d = await fixedDay()
    const { f, run, runId, sent } = d
    f.ib.refs[0]!.price = 50_000n
    expect(await holdSplitJumps(envOf(d), 'TQQQ', [run])).toEqual([runId])
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await f.repos.ibRunRepo.get(runId))!.holdReason).toBe('split-suspected')
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(await turnFree(f, runId)).toBe(true)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('idle')
    expect(sent).toHaveLength(2)
  })

  test('a hold message that reached no chat leaves the cancel to the passes, which say the price moved', async () => {
    const d = await fixedDay()
    const { f, run, deps, chats, sent } = d
    f.ib.refs[0]!.price = 50_000n
    chats.down = true
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    expect(sent).toHaveLength(2)
    expect(sent[1]!.split('\n')[0]).toBe(t('ib-day-cancelled-jump', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    expect(sent[1]).toContain('11.50')
  })

  test('a hold message that cannot be built lets the turn go and leaves the cancel to the passes', async () => {
    const d = await fixedDay()
    const { f, run, runId } = d
    f.ib.refs[0]!.price = 50_000n
    f.repos.ibDayPlanRepo.forDates = async () => { throw new Error('db down') }
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
  })

  test('a pause row that cannot be written after the cancel lets the turn go and leaves the cancel to the passes', async () => {
    const d = await fixedDay()
    const { f, run, runId } = d
    f.ib.refs[0]!.price = 50_000n
    const insert = f.repos.ibDayLogRepo.insert.bind(f.repos.ibDayLogRepo)
    f.repos.ibDayLogRepo.insert = async (row) => { if (row.kind === 'paused') throw new Error('db down'); return insert(row) }
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
  })

  test('no plain notice follows a cancel', async () => {
    const { run, after, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    expect(await noticeBooksChanged(run, after)).toBe(false)
  })
})
