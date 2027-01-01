// The buttons of a pause message: Resume, Count the split, No split, I am sure, and the two of the question.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { PauseStrategy } from '../src/domain/split-open'
import type { TodayAnswer } from '../src/domain/today-answer'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { TODAY, buttons, tellWorld, type Sent } from './split-tell-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

const KINDS = ['mr', 'vr', 'ib'] as const
const LATE: TodayAnswer = { kind: 'none', why: 'after-close' }
const LATE_TEXT = 'Too late for today\'s orders: the market has closed. The next orders come tomorrow morning.'
const REFUSED = 'TQQQ split on 2027-02-10 is not answered. Answer it on the run page first.'
const STAYS = 'You had paused this run yourself. It stays paused until you resume it.'

function world(today: TodayAnswer = LATE, lang: 'en' | 'ko' = 'en') {
  const x = tellWorld()
  const calls: string[] = []
  const actions = makeSplitHoldActions({
    ...x.deps, lang,
    splitHooks: {
      look: async (ticker) => { calls.push(`look ${ticker}`) },
      sendToday: async (runId) => { calls.push(`sendToday ${runId}`); return today },
    },
  })
  const press = async (data: string): Promise<Sent[]> => {
    const before = x.sent.length
    await actions.onSplitHold('42', data)
    return x.sent.slice(before)
  }
  const reply = async (data: string) => (await press(data)).map((s) => s.text)
  const statusOf = async (id: number) => { const r = await x.runOf(id); return [r.status, r.pauseCause] }
  /** A run that a split of `found` paused, with its open event. */
  const stopped = async (kind: PauseStrategy, found: 'recorded' | 'due' = 'recorded') => {
    const run = await x.run(kind)
    if (found === 'recorded') x.w.recorded()
    else x.w.due()
    await x.open(run.id, { found })
    return run
  }
  /** IB, recorded after his "no split". */
  const denied = async () => {
    const run = await x.run('ib')
    x.w.correction(run.id, 'none', TODAY)
    x.w.recorded()
    await x.open(run.id)
    return run
  }
  return { x, calls, actions, press, reply, statusOf, stopped, denied }
}
const r = (runId: number) => `sp:r:${runId}:${TODAY}`
const k = (runId: number) => `sp:k:${runId}:${TODAY}`
const s = (runId: number) => `sp:s:${runId}:${TODAY}`

describe('Resume', () => {
  test.each(KINDS)('resumes a %s run and the reply ends with today\'s answer', async (kind) => {
    const w = world()
    const run = await w.x.run(kind)
    if (kind === 'ib') await w.x.w.repos.ibRunRepo.updateStatus(run.id, 'paused', null)
    else await (kind === 'mr' ? w.x.w.repos.runRepo : w.x.w.repos.vrRunRepo).updateStatus(run.id, 'paused')
    expect(await w.reply(r(run.id))).toEqual([`Run ${run.id} goes on.\n${LATE_TEXT}`])
    expect(await w.statusOf(run.id)).toEqual(['active', null])
    expect(w.calls).toEqual(['look TQQQ', `sendToday ${run.id}`])
  })

  test.each([
    [{ kind: 'sent', same: false }, ''], [{ kind: 'sent', same: true }, '\nNothing changed. Place again only what you cancelled.'],
    [{ kind: 'none', why: 'inactive' }, ''], [{ kind: 'none', why: 'prices-pending' }, '\nAnswered. The orders follow when the prices of TQQQ are corrected.'],
  ] as const)('after %o the reply adds %p', async (today, added) => {
    const w = world(today)
    const run = await w.stopped('ib')
    expect(await w.reply(r(run.id))).toEqual([`Run ${run.id} goes on.${added}`])
  })

  test.each(['mr', 'vr'] as const)('is refused on a %s run while the question is open', async (kind) => {
    const w = world()
    const run = await w.stopped(kind)
    expect(await w.reply(r(run.id))).toEqual([REFUSED])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
    expect(w.calls).toEqual(['look TQQQ'])
  })

  test('pressed twice, on a closed run and on no run', async () => {
    const w = world()
    const run = await w.stopped('ib')
    await w.press(r(run.id))
    expect(await w.reply(r(run.id))).toEqual([`Run ${run.id} is running already.`])
    await w.x.w.repos.ibRunRepo.updateStatus(run.id, 'closed', null)
    expect(await w.reply(r(run.id))).toEqual([`Run ${run.id} is closed.`])
    expect(await w.reply(r(987654))).toEqual([expect.stringContaining('This question is out of date')])
  })

  test('in Korean', async () => {
    const w = world(LATE, 'ko')
    const run = await w.stopped('ib')
    const [text] = await w.reply(r(run.id))
    expect(text).toStartWith(`런 ${run.id}`)
    expect(text).not.toMatch(/[{}]/)
  })
})

describe('the old buttons of a question', () => {
  test.each(['mr', 'vr'] as const)('No split answers, resumes a %s run and says what was sent', async (kind) => {
    const w = world()
    const run = await w.stopped(kind)
    const [text] = await w.reply(`sp:n:${run.id}:${TODAY}`)
    expect(text).toContain('answered: no split')
    expect(text).toEndWith(`\n${LATE_TEXT}`)
    expect(await w.statusOf(run.id)).toEqual(['active', null])
    expect(w.calls).toEqual([`sendToday ${run.id}`])
  })

  test.each(['mr', 'vr'] as const)('Confirm answers, resumes a %s run and says what was sent', async (kind) => {
    const w = world()
    const run = await w.stopped(kind)
    const [text] = await w.reply(`sp:c:${run.id}:${TODAY}:0`)
    expect(text).toContain('Shares after: 60 (from 30)')
    expect(text).toEndWith(`\n${LATE_TEXT}`)
    expect(await w.statusOf(run.id)).toEqual(['active', null])
    expect(w.calls).toEqual([`sendToday ${run.id}`])
  })

  test('an answer on a run he paused himself says that it stays paused, and sends nothing', async () => {
    const w = world()
    const run = await w.x.run('mr')
    await w.x.w.repos.runRepo.updateStatus(run.id, 'paused')
    w.x.w.recorded()
    await w.x.open(run.id, { was: 'paused' })
    const [text] = await w.reply(`sp:n:${run.id}:${TODAY}`)
    expect(text).toEndWith(`\n${STAYS}`)
    expect(w.calls).toEqual([])
  })

  test('a throw of sendToday is answered as failed', async () => {
    const x = tellWorld()
    const run = await x.run('mr')
    x.w.recorded()
    await x.open(run.id)
    const actions = makeSplitHoldActions({ ...x.deps, splitHooks: { look: async () => {}, sendToday: async () => { throw new Error('down') } } })
    await actions.onSplitHold('42', `sp:n:${run.id}:${TODAY}`)
    expect(x.sent[0]!.text).toEndWith('\nThe run goes on, but today\'s orders could not be sent. See the run page.')
  })

  test('an old confirm button stores nothing and names the question that is open', async () => {
    const w = world()
    const run = await w.stopped('mr', 'due')
    expect(await w.reply(`sp:c:${run.id}:2027-01-20:0`)).toEqual([REFUSED])
    expect(await w.reply(`sp:c:${run.id}:${TODAY}`)).toEqual([REFUSED])
    expect(w.x.w.f.runSplits.answers).toEqual([])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
  })

  test('a button of a closed run says so', async () => {
    const w = world()
    const run = await w.stopped('mr')
    await w.x.w.repos.runRepo.updateStatus(run.id, 'closed')
    expect(await w.reply(`sp:c:${run.id}:${TODAY}:0`)).toEqual([`Run ${run.id} is closed.`])
    expect(w.x.w.f.runSplits.answers).toEqual([])
  })

  test('Confirm over fills of the split\'s day is refused with the steps', async () => {
    const w = world()
    const run = await w.stopped('vr')
    await w.x.w.repos.vrFillRepo.insert({ runId: run.id, side: 'buy', shares: 1, price: 600_000n, fee: 0, filledOn: TODAY, source: 'manual' })
    expect(await w.reply(`sp:c:${run.id}:${TODAY}:0`)).toEqual([
      '1 fills are dated on or after the split: 1 on 2027-02-10. If it was a split: delete them on the run page, answer, then book them again. "No split" works at once.',
    ])
    expect(w.x.w.f.runSplits.answers).toEqual([])
  })
})

describe('IB, recorded after "no split"', () => {
  test('Count the split removes the "no split", says the count and offers Resume', async () => {
    const w = world()
    const run = await w.denied()
    const sent = await w.press(k(run.id))
    expect(sent.map((m) => m.text)).toEqual(['The run counts 60 shares now. Check the count, then resume.'])
    expect(buttons(sent[0]!)).toEqual([r(run.id)])
    expect(w.x.w.f.ib.corrections).toEqual([])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
    expect(await w.reply(k(run.id))).toEqual([expect.stringContaining('This question is out of date')])
    expect(await w.reply(s(run.id))).toEqual(['The run already counts this split: 60 shares. Check the count and resume.'])
  })

  test('Count the split is refused once the cycle has ended', async () => {
    const w = world()
    const run = await w.x.run('ib')
    const day = '2027-02-09'
    w.x.w.recorded(day)
    await w.x.open(run.id, { effectiveOn: day })
    w.x.w.correction(run.id, 'none', day)
    await w.press(`sp:r:${run.id}:${day}`)
    w.x.w.f.ib.cycles.push({ ...w.x.w.f.ib.cycles[0]!, id: 999, seq: 2, startDate: TODAY })
    expect(await w.reply(`sp:k:${run.id}:${day}`)).toEqual([
      'The cycle has ended since, so the "no split" cannot be removed. Enter today\'s shares and average by hand on the run page.',
    ])
    expect(w.x.w.f.ib.corrections).toHaveLength(1)
  })

  test('No split, I am sure resumes and stores nothing new', async () => {
    const w = world()
    const run = await w.denied()
    expect(await w.reply(s(run.id))).toEqual([`Run ${run.id} goes on.\n${LATE_TEXT}`])
    expect(await w.statusOf(run.id)).toEqual(['active', null])
    expect(w.x.w.f.ib.corrections).toHaveLength(1)
  })

  test('with a second denied record, the first press names the next one and offers its two buttons', async () => {
    const w = world()
    const run = await w.x.run('ib')
    for (const day of ['2027-01-20', TODAY]) {
      w.x.w.recorded(day)
      w.x.w.correction(run.id, 'none', day)
    }
    await w.x.open(run.id, { effectiveOn: '2027-01-20' })
    const sent = await w.press(`sp:s:${run.id}:2027-01-20`)
    expect(sent.map((m) => m.text)).toEqual([
      'Your "no split" stands. One more split waits for your answer: TQQQ 2 for 1 on 2027-02-10. The run stays paused.',
    ])
    expect(buttons(sent[0]!)).toEqual([k(run.id), s(run.id)])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
  })

  test('Resume is refused while the "no split" stands against the record', async () => {
    const w = world()
    const run = await w.denied()
    expect(await w.reply(r(run.id))).toEqual([REFUSED])
  })
})

describe('a chat that is not allowed', () => {
  test('changes nothing and hears nothing', async () => {
    const w = world()
    const run = await w.denied()
    for (const data of [r(run.id), k(run.id), s(run.id), `sp:n:${run.id}:${TODAY}`]) await w.actions.onSplitHold('intruder', data)
    expect(w.x.sent).toEqual([])
    expect(w.calls).toEqual([])
    expect(w.x.w.f.ib.corrections).toHaveLength(1)
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
  })
})
