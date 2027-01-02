// The line a run that a split paused gets once a trading weekday.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { sendPauseLines } from '../src/pipeline/split-hold-step'
import type { DayDeps } from '../src/pipeline/day'
import type { PauseStrategy } from '../src/domain/split-open'
import { NOW, TODAY, epoch, tellWorld, type TellWorld } from './split-tell-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

const KINDS = ['mr', 'vr', 'ib'] as const
/** 07:30 New York of TODAY (a Wednesday). */
const MORNING = '2027-02-10T12:30:00Z'

function world(instant: string = MORNING) {
  const x = tellWorld()
  x.clock.at = new Date(instant)
  const dayDeps = { ...x.deps, digestLang: x.deps.lang, repos: x.deps.repos } as unknown as DayDeps
  const lines = async (lang: 'en' | 'ko' = 'en') => {
    const before = x.sent.length
    await sendPauseLines({ ...dayDeps, digestLang: lang, today: x.deps.today, now: x.deps.now })
    return x.sent.slice(before).map((s) => s.text)
  }
  return { x, lines }
}
const line = (id: number, kind: PauseStrategy, what: string, since = TODAY) => `Run ${id} "${kind}-TQQQ" is paused since ${since}: ${what}`
/** The line of a run he paused himself: the day of his pause is not kept, so no day is named. */
const own = (id: number, kind: PauseStrategy, what: string) => `Run ${id} "${kind}-TQQQ" is paused: ${what}`

const ASK = 'TQQQ split 2 for 1. Answer on the run page how many shares you hold.'
const ASK_IB = 'TQQQ split 2 for 1. Enter the split, or answer "no split", on the run page.'
const DENIED_IB = 'TQQQ split 2 for 1 is recorded after your "no split". On the run page, press Count the split or No split, I am sure.'
const ask = (kind: PauseStrategy) => (kind === 'ib' ? ASK_IB : ASK)
const pause = async (x: TellWorld, kind: PauseStrategy) => (kind === 'ib'
  ? x.w.repos.ibRunRepo.updateStatus(x.w.f.ib.runs.at(-1)!.id, 'paused', null)
  : (kind === 'mr' ? x.w.repos.runRepo : x.w.repos.vrRunRepo).updateStatus((kind === 'mr' ? x.w.f.runs : x.w.f.vr.runs).at(-1)!.id, 'paused'))

describe('sendPauseLines', () => {
  test('one line for each run with the cause split, open or closed event, each strategy', async () => {
    const { x, lines } = world()
    x.w.recorded()
    const runs = []
    for (const kind of KINDS) {
      const open = await x.run(kind)
      await x.open(open.id, kind === 'ib' ? { found: 'pending' } : {})
      const closed = await x.run(kind)
      await x.open(closed.id)
      await x.w.repos.splitEventRepo.close(closed.id, TODAY, { closedBy: 'answered', at: 1 })
      runs.push({ kind, open, closed })
    }
    const answered = 'answered. Resume it when you want it to go on.'
    const sent = await lines()
    expect(sent).toHaveLength(6)
    expect(sent).toEqual(expect.arrayContaining(runs.flatMap(({ kind, open, closed }) => [line(open.id, kind, ask(kind)), line(closed.id, kind, answered)])))
    expect(x.w.f.notifications.map((n) => n.runId)).toEqual(expect.arrayContaining(runs.flatMap((r) => [r.open.id, r.closed.id])))
    expect(x.sent.every((s) => s.extra === undefined)).toBe(true)
  })

  test.each(KINDS)('a %s run he paused himself with an open question gets one, without one none', async (kind) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    await pause(x, kind)
    expect(await lines()).toEqual([])
    x.w.due()
    expect(await lines()).toEqual([own(run.id, kind, ask(kind))])
  })

  test('an active run and a closed run get none', async () => {
    const { x, lines } = world()
    x.w.due()
    await x.run('mr')
    const closed = await x.run('vr')
    await x.open(closed.id)
    await x.w.repos.vrRunRepo.updateStatus(closed.id, 'closed')
    expect(await lines()).toEqual([])
  })

  test.each([
    ['ask', 'mr', 'due', null, ASK],
    ['ask', 'ib', 'pending', null, ASK_IB],
    ['ask with no ratio', 'vr', 'due', 'no-ratio', 'TQQQ split (ratio unknown). Answer on the run page how many shares you hold.'],
    ['recorded', 'ib', 'recorded', null, 'the split is recorded: check the count and resume.'],
    ['removed', 'mr', 'removed', null, 'the split you entered was removed: check the count and resume.'],
    ['removed', 'ib', 'removed', null, 'the split you entered was removed: check the count and resume.'],
    ['jump', 'vr', 'jump', 'no-ratio', 'TQQQ moved like a split. Answer on the run page.'],
    ['missing (N6: it names the press)', 'ib', 'missing', 'no-ratio', 'the last closes of TQQQ are missing. Enter the split, or answer "no split", on the run page.'],
  ] as const)('%s, %s', async (_name, kind, found, ratio, what) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    await x.open(run.id, { found, numerator: ratio === null ? 2 : null, denominator: ratio === null ? 1 : null })
    expect(await lines()).toEqual([line(run.id, kind, what)])
  })

  test.each(KINDS)('gone (%s)', async (kind) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    await x.open(run.id, { found: 'due' })
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'gone', at: 1 })
    expect(await lines()).toEqual([line(run.id, kind, 'the expected split is gone: resume.')])
  })

  test('IB, recorded after his "no split": the two presses', async () => {
    const { x, lines } = world()
    const run = await x.run('ib')
    x.w.correction(run.id, 'none', TODAY)
    x.w.recorded()
    await x.open(run.id)
    expect(await lines()).toEqual([line(run.id, 'ib', DENIED_IB)])
  })

  test('IB he paused himself, recorded after his "no split": the two presses, and no day', async () => {
    const { x, lines } = world()
    const run = await x.run('ib')
    await pause(x, 'ib')
    x.w.correction(run.id, 'none', TODAY)
    x.w.recorded()
    expect(await lines()).toEqual([own(run.id, 'ib', DENIED_IB)])
  })

  test('the Korean line has no placeholder left', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due' })
    const [text] = await lines('ko')
    expect(text).toContain(`런 ${run.id}`)
    expect(text).not.toMatch(/[{}]/)
  })

  test.each([
    ['07:29', '2027-02-10T12:29:00Z', 0], ['07:30', MORNING, 1], ['15:00', '2027-02-10T20:00:00Z', 1],
    ['a Saturday', '2027-02-13T15:00:00Z', 0], ['a Sunday', '2027-02-14T15:00:00Z', 0], ['a market holiday on a Monday', '2027-02-15T15:00:00Z', 1],
  ] as const)('%s: %s, %i', async (_name, instant, count) => {
    const { x, lines } = world(instant)
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due' })
    expect(await lines()).toHaveLength(count)
  })

  test('twice on one day: one; the next day: one again', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due' })
    expect(await lines()).toHaveLength(1)
    expect(await lines()).toHaveLength(0)
    x.clock.at = new Date('2027-02-11T12:30:00Z')
    expect(await lines()).toHaveLength(1)
  })

  test('a line that was not recorded puts the old day back, and the next call sends it', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due' })
    const real = x.w.repos.notificationRepo.insert
    x.w.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    x.failing.send = 1
    expect(await lines()).toEqual([])
    expect(x.w.f.splitEvents.lines.get(run.id) ?? null).toBeNull()
    x.w.repos.notificationRepo.insert = real
    expect(await lines()).toHaveLength(1)
  })

  test('a run that fails does not stop the next', async () => {
    const { x, lines } = world()
    const first = await x.run('mr')
    const second = await x.run('mr')
    for (const run of [first, second]) await x.open(run.id, { found: 'due' })
    const real = x.w.repos.splitEventRepo.listForRun
    x.w.repos.splitEventRepo.listForRun = async (id) => { if (id === first.id) throw new Error('db down'); return real(id) }
    expect(await lines()).toEqual([line(second.id, 'mr', ASK)])
  })

  test('since is the New York day of the pause', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    // 20:00 New York of 2027-02-08
    await x.open(run.id, { found: 'due', at: Date.parse('2027-02-09T01:00:00Z') / 1000 })
    expect(await lines()).toEqual([line(run.id, 'mr', ASK, '2027-02-08')])
  })
})

describe('the message of a pause is that day\'s line', () => {
  const nextDay = (x: TellWorld) => { x.clock.at = new Date('2027-02-11T12:30:00Z') }
  const yesterday = Date.parse('2027-02-09T15:00:00Z') / 1000

  test.each(KINDS)('a %s pause message: no line that day, one the next morning', async (kind) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    await x.open(run.id, { found: 'due' })
    await x.tell(run.id)
    expect(x.sent).toHaveLength(1)
    expect(await lines()).toEqual([])
    nextDay(x)
    expect(await lines()).toEqual([line(run.id, kind, ask(kind))])
  })

  test('also one sent before 07:30', async () => {
    const { x, lines } = world('2027-02-10T09:30:00Z')
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due' })
    await x.tell(run.id)
    x.clock.at = new Date(MORNING)
    expect(await lines()).toEqual([])
  })

  test('a run told yesterday gets today\'s line', async () => {
    const { x, lines } = world('2027-02-09T15:00:00Z')
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due', at: yesterday })
    await x.tell(run.id)
    x.clock.at = new Date(MORNING)
    expect(await lines()).toEqual([line(run.id, 'mr', ASK, '2027-02-09')])
  })

  test.each(KINDS)('a %s pause message that no chat got leaves the line to be sent', async (kind) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    await x.open(run.id, { found: 'due' })
    x.failing.send = 1
    await x.tell(run.id)
    expect((await x.eventOf(run.id)).toldAt).toBeNull()
    expect(await lines()).toEqual([line(run.id, kind, ask(kind))])
  })

  test.each(['mr', 'vr'] as const)('the question alone, sent to a %s run later, is that day\'s line', async (kind) => {
    const { x, lines } = world()
    const run = await x.run(kind)
    x.w.due()
    await x.open(run.id, { found: 'due', at: yesterday })
    await x.w.repos.splitEventRepo.setTold(run.id, TODAY, yesterday)
    await x.tell(run.id)
    expect(x.sent).toHaveLength(1)
    expect(await lines()).toEqual([])
  })

  test('a new ratio that is told is that day\'s line', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due', numerator: 3, at: yesterday })
    await x.w.repos.splitEventRepo.setTold(run.id, TODAY, yesterday)
    await x.tell(run.id, 'pause', { numerator: 2, denominator: 1 })
    expect(x.sent).toHaveLength(1)
    expect(await lines()).toEqual([])
  })

  test('the message that the split is gone is that day\'s line', async () => {
    const { x, lines } = world()
    const run = await x.run('mr')
    await x.open(run.id, { found: 'due', at: yesterday })
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'gone', at: epoch(NOW) })
    await x.tell(run.id, 'gone')
    expect(x.sent).toHaveLength(1)
    expect(await lines()).toEqual([])
  })

  test('the message that the split is recorded is that day\'s line', async () => {
    const { x, lines } = world()
    const run = await x.run('vr')
    x.w.recorded()
    await x.open(run.id, { at: yesterday })
    await x.tell(run.id, 'recorded')
    expect(x.sent).toHaveLength(1)
    expect(await lines()).toEqual([])
  })
})
