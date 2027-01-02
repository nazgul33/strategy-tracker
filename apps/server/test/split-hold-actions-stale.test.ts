// A button pressed after what its message said has changed: it acts on nothing and says what is current.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { LATE_TEXT, actionsWorld as world, k, r, s } from './split-hold-actions-fixture'
import { TODAY, buttons } from './split-tell-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {})] })
afterEach(() => { for (const q of quiet) q.mockRestore() })

const JAN = '2027-01-20'
const CHANGED = 'The figures changed since this question was sent.'
const figures = (after: number) => `Current figures: shares after ${after} (from 30), cash in lieu $0.00. Press Confirm below to answer with them, or answer on the run's page.`
const ONE_MORE = 'Your "no split" stands. One more split waits for your answer: TQQQ 2 for 1 on 2027-02-10. The run stays paused.'
const KEPT = 'V, band and Pool of this cycle stay from the old count.'
const UNANSWERED = 'TQQQ split on 2027-02-10 is not answered. Answer it on the run page first.'

describe('an old share-count button', () => {
  test.each(['mr', 'vr'] as const)('[60 shares] of a %s run pressed after the ratio became 3 for 1 stores nothing and asks again', async (kind) => {
    const w = world()
    const run = await w.x.run(kind)
    w.x.w.recorded()
    await w.x.open(run.id)
    await w.x.tell(run.id)
    const [confirm] = buttons(w.x.sent[0]!)
    expect(confirm).toBe(`sp:c:${run.id}:${TODAY}:0:60`)
    w.x.w.f.priceSplits[0]!.numerator = 3
    await w.x.open(run.id, { numerator: 3 })

    const sent = await w.press(confirm!)
    expect(sent.map((m) => m.text)).toEqual([`${CHANGED}\n${figures(90)}`])
    expect(buttons(sent[0]!)).toEqual([`sp:c:${run.id}:${TODAY}:0:90`, `sp:n:${run.id}:${TODAY}`])
    expect(w.x.w.f.runSplits.answers).toEqual([])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
    expect(w.calls).toEqual([])

    await w.press(buttons(sent[0]!)[0]!)
    expect(w.x.w.f.runSplits.answers).toMatchObject([{ kind: 'confirmed', sharesAfter: 90 }])
    expect(await w.statusOf(run.id)).toEqual(['active', null])
  })

  test.each(['mr', 'vr'] as const)('the format without a count stores nothing on a %s run, also when its cash still holds', async (kind) => {
    const w = world()
    const run = await w.stopped(kind)
    expect(await w.reply(`sp:c:${run.id}:${TODAY}:0`)).toEqual(['TQQQ split on 2027-02-10 is not answered. Answer it on the run page first.'])
    expect(w.x.w.f.runSplits.answers).toEqual([])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
  })
})

describe('a button under the message of another split (IB)', () => {
  /** Two records the run said "no split" to, and the run stopped for the older. */
  async function twoDenied() {
    const w = world()
    const run = await w.x.run('ib')
    for (const day of [JAN, TODAY]) {
      w.x.w.recorded(day)
      w.x.w.correction(run.id, 'none', day)
    }
    await w.x.open(run.id, { effectiveOn: JAN })
    return { w, run, denied: () => w.x.w.f.ib.corrections.map((c) => c.effectiveOn) }
  }

  test('a second press of January\'s [No split, I am sure] does not confirm February', async () => {
    const { w, run, denied } = await twoDenied()
    expect(await w.reply(s(run.id, JAN))).toEqual([ONE_MORE])
    const events = JSON.stringify(w.x.w.f.splitEvents.events)
    const again = await w.press(s(run.id, JAN))
    expect(again.map((m) => m.text)).toEqual([ONE_MORE])
    expect(buttons(again[0]!)).toEqual([k(run.id), s(run.id)])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
    expect(JSON.stringify(w.x.w.f.splitEvents.events)).toBe(events)
    expect(denied()).toEqual([JAN, TODAY])
  })

  test('January\'s [Count the split] after January was confirmed leaves February\'s "no split"', async () => {
    const { w, run, denied } = await twoDenied()
    await w.press(s(run.id, JAN))
    const sent = await w.press(k(run.id, JAN))
    expect(sent.map((m) => m.text)).toEqual([ONE_MORE])
    expect(buttons(sent[0]!)).toEqual([k(run.id), s(run.id)])
    expect(denied()).toEqual([JAN, TODAY])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])

    // its own button acts
    expect(await w.reply(s(run.id))).toEqual([`Run ${run.id} goes on.\n${LATE_TEXT}`])
  })

  test.each([['Count the split', k], ['No split, I am sure', s]] as const)('[%s] after January was counted says nothing of a "no split" that is gone', async (_name, press) => {
    const { w, run, denied } = await twoDenied()
    await w.press(k(run.id, JAN))
    expect(denied()).toEqual([TODAY])
    const sent = await w.press(press(run.id, JAN))
    expect(sent.map((m) => m.text)).toEqual([UNANSWERED])
    expect(buttons(sent[0]!)).toEqual([k(run.id), s(run.id)])
    expect(denied()).toEqual([TODAY])
    expect(await w.statusOf(run.id)).toEqual(['paused', 'split'])
  })

  test('January\'s [Count the split] on an active run leaves February\'s "no split" that no event names yet', async () => {
    const w = world()
    const run = await w.x.run('ib')
    w.x.w.recorded()
    w.x.w.correction(run.id, 'none', TODAY)
    const sent = await w.press(k(run.id, JAN))
    expect(sent.map((m) => m.text)).toEqual([UNANSWERED])
    expect(buttons(sent[0]!)).toEqual([k(run.id), s(run.id)])
    expect(w.x.w.f.ib.corrections).toHaveLength(1)
    expect(await w.statusOf(run.id)).toEqual(['active', null])
  })

  test('an active run is not said to stay paused, also while January\'s "no split" stands', async () => {
    const { w, run, denied } = await twoDenied()
    await w.press(s(run.id, JAN))
    await w.x.w.repos.ibRunRepo.updateStatus(run.id, 'active', null)
    expect(await w.reply(k(run.id, JAN))).toEqual([UNANSWERED])
    expect(denied()).toEqual([JAN, TODAY])
  })

  test('the buttons of a record a few days off the asked one still act', async () => {
    const w = world()
    const run = await w.denied()
    expect(await w.reply(s(run.id, '2027-02-09'))).toEqual([`Run ${run.id} goes on.\n${LATE_TEXT}`])
  })

  test('"already counts this split" offers Resume', async () => {
    const w = world()
    const run = await w.denied()
    await w.press(k(run.id))
    const sent = await w.press(s(run.id))
    expect(sent.map((m) => m.text)).toEqual(['The run already counts this split: 60 shares. Check the count and resume.'])
    expect(buttons(sent[0]!)).toEqual([r(run.id)])
  })
})

describe('a VR answer that replaces a "no split"', () => {
  /** A record after his "no split", with the latest cycle started on `startDate`. */
  async function after(kind: 'mr' | 'vr', startDate: string, denied = true, createdAt = '2027-02-10 16:00:00') {
    const w = world()
    const run = await w.x.run(kind)
    if (denied) w.x.w.answer(run.id, { kind: 'none', sharesAfter: null })
    w.x.w.recorded()
    await w.x.open(run.id)
    if (kind === 'vr') {
      await w.x.vrLadder(run.id)
      Object.assign(w.x.w.f.vr.cycles.at(-1)!, { startDate, createdAt })
    }
    const [text] = await w.reply(`sp:c:${run.id}:${TODAY}:0:60`)
    return text!.split('\n')
  }

  test('a cycle of the split\'s day or later: V, band and Pool are said to stay', async () => {
    const lines = await after('vr', TODAY)
    expect(lines[0]).toContain('Shares after: 60 (from 30)')
    expect(lines.slice(1)).toEqual([KEPT, LATE_TEXT])
  })

  test.each([
    ['a cycle from before the split', 'vr', '2027-02-01', true], ['no "no split" replaced', 'vr', TODAY, false], ['a mean reversion run', 'mr', TODAY, true],
  ] as const)('%s: no such sentence', async (_name, kind, startDate, denied) => {
    expect(await after(kind, startDate, denied)).not.toContain(KEPT)
  })

  test('a cycle of the split\'s day opened before the "no split" (15:00) was: no such sentence; at the same moment it is', async () => {
    expect(await after('vr', TODAY, true, '2027-02-10 12:30:00')).not.toContain(KEPT)
    expect(await after('vr', TODAY, true, '2027-02-10 15:00:00')).toContain(KEPT)
  })

  test('"no split" again says nothing of the cycle', async () => {
    const w = world()
    const run = await w.x.run('vr')
    w.x.w.answer(run.id, { kind: 'none', sharesAfter: null })
    w.x.w.recorded()
    await w.x.open(run.id)
    await w.x.vrLadder(run.id)
    w.x.w.f.vr.cycles.at(-1)!.startDate = TODAY
    const [text] = await w.reply(`sp:n:${run.id}:${TODAY}`)
    expect(text).not.toContain(KEPT)
  })
})
