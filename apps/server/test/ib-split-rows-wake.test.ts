import { describe, expect, it } from 'bun:test'
import { addDays } from '@st/calendar'
import { t } from '@st/telegram/i18n'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { makeIbActions } from '../src/wire/ib-actions'
import { sendDayCancelled } from '../src/wire/ib-day-cancel'
import { openRunEvent } from '../src/wire/split-events'
import { IB_TODAY } from './ib-day-fixture'
import { fixedDay } from './ib-plan-fixture'
import { quietConsole } from './split-events-fixture'
import { correct, enter, expectGoing, expectStopped, ibSplitWorld, PREV, TODAY, type IbSplitWorld } from './ib-split-pause-fixture'

quietConsole()

/** More than three trading days before TODAY, so another split than one of TODAY. */
const EARLY = '2027-02-02'

const openDays = async (s: IbSplitWorld, id: number) => (await s.openEvents(id)).map((e) => [e.effectiveOn, e.found])
const press = async (s: IbSplitWorld, day: string) => {
  const replies: string[] = []
  const { onIbAction } = makeIbActions({
    repos: s.w.repos, allowedChatIds: ['42'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today: s.deps.today, now: s.deps.now,
    splitHooks: s.splitHooks,
  })
  await onIbAction('42', `ib:s:${s.run.id}:${day}`)
  return replies
}
const sends = (s: IbSplitWorld) => s.calls.filter((c) => c.startsWith('sendToday'))

/** The run paused for missing closes of EARLY, and a 2:1 split of TODAY that no pass has seen yet. */
async function missingThenRecorded() {
  const s = await ibSplitWorld()
  await openRunEvent(s.deps, s.run, { ...s.missing, effectiveOn: EARLY }, s.x.tell)
  s.record()
  return s
}

describe('IB split pause: an answer wakes a run only when nothing else stops it', () => {
  it('"no split" to missing closes leaves the run paused for a later record, and opens its event', async () => {
    const s = await missingThenRecorded()
    const res = await correct(s, s.run.id, { kind: 'none' })
    expect(res).toEqual({ status: 201, body: { id: expect.any(Number) } })
    await expectStopped(s, s.run.id, 'recorded')
    expect(sends(s)).toEqual([])
  })

  it('an entered split leaves the run paused for a later pending split, and opens its event', async () => {
    const s = await ibSplitWorld()
    await openRunEvent(s.deps, s.run, { ...s.missing, effectiveOn: EARLY }, s.x.tell)
    s.w.pending()
    const res = await enter(s, s.run.id, { effectiveOn: EARLY, ratioNum: 2, ratioDen: 1 })
    expect(res.status).toBe(201)
    expect(res.body).not.toHaveProperty('today')
    await expectStopped(s, s.run.id, 'pending')
    expect(sends(s)).toEqual([])
  })

  /** "No split" to the pending split of EARLY, then its record, which opens the event again; then a jump of TODAY beside it. */
  async function deniedRecordAndJump() {
    const s = await ibSplitWorld()
    s.w.pending(EARLY)
    await s.x.pass()
    await correct(s, s.run.id, { kind: 'none' })
    s.w.f.pendingSplits.length = 0
    s.record(EARLY)
    await s.x.pass()
    s.w.jump()
    const jump = { ...s.missing, effectiveOn: TODAY, found: 'jump' as const, seen: { before: 1_201_000n, beforeOn: PREV, after: 604_000n, afterOn: TODAY, afterAt: null, ratioNum: 2, ratioDen: 1 } }
    await openRunEvent(s.deps, s.run, jump, s.x.tell)
    expect(await openDays(s, s.run.id)).toEqual([[EARLY, 'recorded'], [TODAY, 'jump']])
    return s
  }

  it('"no split" to a jump leaves a denied record of an earlier day open', async () => {
    const s = await deniedRecordAndJump()
    expect((await correct(s, s.run.id, { kind: 'none', effectiveOn: TODAY })).status).toBe(201)
    await expectStopped(s, s.run.id, 'recorded', EARLY)
    expect(await s.resume(s.run.id)).toMatchObject({ kind: 'refused', code: 'split-unanswered', split: { effectiveOn: EARLY } })
  })

  it('a "no split" of an older cycle leaves an unrelated pending split open, and its record still stops the run', async () => {
    const s = await ibSplitWorld()
    s.w.pending(EARLY)
    await s.x.pass()
    await openRunEvent(s.deps, s.run, s.missing, s.x.tell)
    s.record(PREV)
    s.w.f.ib.cycles.find((c) => c.runId === s.run.id)!.startDate = TODAY
    expect((await correct(s, s.run.id, { kind: 'none', effectiveOn: PREV })).body).toEqual({ id: null })
    expect(await openDays(s, s.run.id)).toContainEqual([EARLY, 'pending'])
    s.w.f.pendingSplits.length = 0
    s.record(EARLY)
    await s.x.pass()
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    expect(await openDays(s, s.run.id)).toContainEqual([EARLY, 'recorded'])
  })
})

describe('IB split pause: "Split as assumed" on Telegram', () => {
  const confirmed = (s: IbSplitWorld, date: string) => t('ib-split-confirmed', 'en', { name: s.run.name, ticker: 'TQQQ', num: 2, den: 1, date })

  it('a press that wakes the run sends today\'s orders once and says that the run goes on', async () => {
    const s = await ibSplitWorld()
    s.record()
    await s.x.pass()
    const replies = await press(s, TODAY)
    await expectGoing(s, s.run.id)
    expect(sends(s)).toEqual([`sendToday ${s.run.id}`])
    expect(replies[0]).toStartWith(`${confirmed(s, TODAY)}\n${t('ib-split-goes-on', 'en')}\n`)
  })

  it('a press on a run with a later split leaves it paused, opens that event and says no more', async () => {
    const s = await ibSplitWorld()
    s.record(EARLY)
    await s.x.pass()
    s.w.pending()
    const replies = await press(s, EARLY)
    await expectStopped(s, s.run.id, 'pending')
    expect(sends(s)).toEqual([])
    expect(replies[0]).toBe(confirmed(s, EARLY))
  })
})

describe('the cancel message of a split one or two days off the event', () => {
  it('still ends by asking for his answer, as for the event\'s own day', async () => {
    const d = await fixedDay()
    await d.f.repos.splitEventRepo.put({
      runId: d.runId, effectiveOn: IB_TODAY, found: 'jump', numerator: 2, denominator: 1, seen: null, was: 'active', openedAt: 1_796_749_200,
      toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
    })
    const logged = (await markCancelled(d.f.repos, d.runId, IB_TODAY, { cause: 'split', splitOn: addDays(IB_TODAY, 1) }))!
    await sendDayCancelled(d.after, d.run, logged)
    expect(d.sent.at(-1)!.split('\n').at(-1)).toBe(t('ib-split-answer', 'en'))
  })
})
