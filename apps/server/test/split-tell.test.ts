// Telling through the real passes: what is sent once, what is repeated, and what the send leaves marked.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { PauseStrategy } from '../src/domain/split-open'
import { cancelAgain } from '../src/wire/ib-day-cancel'
import { openSplitEvents } from '../src/wire/split-events'
import { tellSplitEvent } from '../src/wire/split-tell'
import { LIST, NOW, TODAY, buttons, cancelLines, epoch, head, plainHead, labels, tellWorld, type TellWorld } from './split-tell-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

const AT = epoch(NOW)
const KINDS = ['mr', 'vr', 'ib'] as const
const pass = (x: TellWorld) => openSplitEvents(x.deps)
const cancelRow = (x: TellWorld, runId: number) => x.w.repos.ibDayLogRepo.latestForDate(runId, TODAY, ['cancelled'])
const again = async (x: TellWorld, runId: number) => cancelAgain(x.deps as never, (await x.w.repos.ibRunRepo.get(runId))!, TODAY)

async function one(kind: PauseStrategy, shares = 30) {
  const x = tellWorld()
  const run = await x.run(kind, shares)
  await x.orders(kind, run.id)
  return { x, run }
}

describe('tellSplitEvent through the passes', () => {
  test.each(KINDS)('N5: a %s send that reaches no chat leaves told_at null, and the next openSplitEvents sends it again', async (kind) => {
    const { x, run } = await one(kind)
    x.w.recorded()
    x.failing.send = 1
    await pass(x)
    expect(x.sent).toEqual([])
    expect(await x.eventOf(run.id)).toMatchObject({ toldAt: null, askedAt: null })
    await pass(x)
    await pass(x)
    expect(x.sent).toHaveLength(1)
    expect((await x.eventOf(run.id)).toldAt).toBe(AT)
    expect((await x.eventOf(run.id)).askedAt).toBe(kind === 'ib' ? null : AT)
    expect(x.sent[0]!.text).toContain(`Cancel at the broker, if they are still there: ${LIST[kind]}.`)
  })

  test.each(KINDS)('with no chat allowed the %s message is recorded and counts as told', async (kind) => {
    const { x, run } = await one(kind)
    x.deps.allowedChatIds = []
    x.w.recorded()
    await pass(x)
    await pass(x)
    expect(x.sent).toEqual([])
    expect(x.w.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[run.id, 'web']])
    expect((await x.eventOf(run.id)).toldAt).toBe(AT)
  })

  test.each(KINDS)('two callers at once send one %s message', async (kind) => {
    const { x, run } = await one(kind)
    x.w.recorded()
    await Promise.all([pass(x), pass(x)])
    expect(x.sent).toHaveLength(1)
    const event = await x.eventOf(run.id)
    await Promise.all([1, 2].map(() => tellSplitEvent(x.deps, run, { ...event, toldAt: null }, 'pause', null)))
    expect(x.sent).toHaveLength(1)
  })

  test.each(['mr', 'vr'] as const)('a %s jump told first and a ratio later: the question alone', async (kind) => {
    const { x, run } = await one(kind)
    x.w.jump()
    await pass(x)
    x.w.recorded()
    await pass(x)
    await pass(x)
    expect(x.sent).toHaveLength(2)
    expect(x.sent[1]!.text).toBe(`${head(run.id, kind)}\nYou held 30 shares. How many do you hold now? Other numbers: on the run page.`)
    expect(labels(x.sent[1]!)).toEqual(['60 shares', 'No split'])
  })

  test.each(['mr', 'vr'] as const)('a %s open question with a new ratio is sent again with figures', async (kind) => {
    const { x, run } = await one(kind)
    x.w.recorded()
    await pass(x)
    x.w.f.priceSplits[0]!.numerator = 3
    await pass(x)
    await pass(x)
    expect(x.sent).toHaveLength(2)
    expect(x.sent[1]!.text).toBe([
      `The split of TQQQ on 2027-02-10 is 3 for 1 now, not 2 for 1. Run ${run.id} "${kind}-TQQQ" is paused.`, ...cancelLines(LIST[kind]),
      'You held 30 shares. How many do you hold now? Other numbers: on the run page.',
    ].join('\n'))
    expect(labels(x.sent[1]!)).toEqual(['90 shares', 'No split'])
  })

  test('IB: the message writes the delivery of the cancelled row, and cancelAgain sends nothing after it', async () => {
    const { x, run } = await one('ib')
    x.w.recorded()
    await pass(x)
    expect((await cancelRow(x, run.id))!.delivery).toBe('telegram')
    expect(await again(x, run.id)).toBe('nothing')
    expect(x.sent).toHaveLength(1)
  })

  test('IB: a failed one is repeated once, not twice, by the pass', async () => {
    const { x, run } = await one('ib')
    x.w.recorded()
    x.failing.send = 1
    await pass(x)
    expect((await cancelRow(x, run.id))!.delivery).toBe('none')
    await pass(x)
    expect((await cancelRow(x, run.id))!.delivery).toBe('telegram')
    expect(await again(x, run.id)).toBe('nothing')
    await pass(x)
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]!.text).toContain(LIST.ib)
  })

  test('IB: a cancel row that another sender holds is left to it', async () => {
    const { x, run } = await one('ib')
    x.w.recorded()
    x.failing.send = 1
    await pass(x)
    const row = (await cancelRow(x, run.id))!
    await x.w.repos.ibDayLogRepo.setDelivery(row.id, 'pending')
    x.w.f.ib.logs.find((l) => l.id === row.id)!.createdAt = '2027-02-10 15:45:00'
    await pass(x)
    expect(x.sent).toEqual([])
    expect((await x.eventOf(run.id)).toldAt).toBeNull()
  })

  test.each(KINDS)('a closed %s run with an open event is silent', async (kind) => {
    const { x, run } = await one(kind)
    await x.open(run.id)
    if (kind === 'ib') await x.w.repos.ibRunRepo.updateStatus(run.id, 'closed', null)
    else await (kind === 'mr' ? x.w.repos.runRepo : x.w.repos.vrRunRepo).updateStatus(run.id, 'closed')
    x.w.recorded()
    await x.tell(run.id)
    await pass(x)
    expect(x.sent).toEqual([])
  })

  test.each(KINDS)('gone is sent once and has no repeat (%s)', async (kind) => {
    const { x, run } = await one(kind)
    x.w.due()
    await pass(x)
    x.w.f.cal.rows.length = 0
    x.failing.send = 1
    await pass(x)
    await pass(x)
    expect(x.sent).toHaveLength(1)

    const other = await one(kind)
    other.x.w.due()
    await pass(other.x)
    other.x.w.f.cal.rows.length = 0
    await pass(other.x)
    await pass(other.x)
    expect(other.x.sent).toHaveLength(2)
    expect(other.x.sent[1]!.text).toBe(`${plainHead(other.run.id, kind)}\nThe expected split of TQQQ is gone. Resume the run.`)
    expect(buttons(other.x.sent[1]!)).toEqual([`sp:r:${other.run.id}:${TODAY}`])
  })

  test('recorded is sent once and has no repeat', async () => {
    const { x, run } = await one('ib')
    x.w.due()
    await pass(x)
    x.w.recorded()
    await pass(x)
    await pass(x)
    expect(x.sent).toHaveLength(2)
    expect(x.sent[1]!.text).toBe(`${head(run.id, 'ib')}\nThe split of TQQQ is recorded. Check the count and resume.`)
    expect(buttons(x.sent[1]!)).toEqual([`sp:r:${run.id}:${TODAY}`])
  })
})
