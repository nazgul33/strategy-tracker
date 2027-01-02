import { describe, expect, it } from 'bun:test'
import { openRunEvent } from '../src/wire/split-events'
import { quietConsole } from './split-events-fixture'
import { ibSplitWorld, PREV, SENT, TODAY, TWO_FOR_ONE, type IbSplitWorld } from './ib-split-pause-fixture'

quietConsole()

const patch = (s: IbSplitWorld, id: number, status: string) => s.req('PATCH', s.base(id), { status })
const correct = (s: IbSplitWorld, id: number, body: Record<string, unknown>) => s.req('POST', `${s.base(id)}/corrections`, body)
const enter = (s: IbSplitWorld, id: number) => s.req('POST', `${s.base(id)}/splits`, TWO_FOR_ONE)
const press = (s: IbSplitWorld, id: number, route: 'split-confirm-none' | 'split-count', body?: Record<string, unknown>) =>
  s.req('POST', `${s.base(id)}/${route}`, body)
const sendsOf = (s: IbSplitWorld) => s.calls.filter((c) => c.startsWith('sendToday'))
const refusedFor = (found: string) => ({ status: 409, body: { error: 'split-unanswered', split: { effectiveOn: TODAY, found, question: true } } })

async function pending() {
  const s = await ibSplitWorld()
  s.w.pending()
  await s.x.pass()
  return s
}

/** "No split" to the pending split, then the record. */
async function denied() {
  const s = await pending()
  await correct(s, s.run.id, { kind: 'none' })
  s.w.f.pendingSplits.length = 0
  s.record()
  await s.x.pass()
  s.calls.length = 0
  return s
}

describe('IB status routes with a split', () => {
  it('PATCH active resumes through the split look and answers what became of today\'s orders', async () => {
    const s = await ibSplitWorld()
    s.record()
    await s.x.pass()
    expect(await patch(s, s.run.id, 'active')).toEqual({ status: 200, body: { ok: true, today: SENT } })
    expect(s.calls).toEqual(['look TQQQ', `sendToday ${s.run.id}`])
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect(await s.openHolds(s.run.id)).toEqual([])
  })

  it('PATCH active is refused while the split has no answer', async () => {
    const s = await pending()
    expect(await patch(s, s.run.id, 'active')).toMatchObject(refusedFor('pending'))
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    expect(sendsOf(s)).toEqual([])
  })

  it('PATCH active of a run that is active or closed is an invalid transition', async () => {
    const s = await ibSplitWorld()
    const invalid = { status: 409, body: { error: 'invalid transition' } }
    expect(await patch(s, s.run.id, 'active')).toEqual(invalid)
    expect(await patch(s, s.run.id, 'closed')).toEqual({ status: 200, body: { ok: true } })
    expect(await patch(s, s.run.id, 'active')).toEqual(invalid)
  })

  it('PATCH pauses and resumes his own pause', async () => {
    const s = await ibSplitWorld()
    expect(await patch(s, s.run.id, 'paused')).toEqual({ status: 200, body: { ok: true } })
    expect(await s.state(s.run.id)).toEqual(['paused', null])
    expect((await patch(s, s.run.id, 'active')).status).toBe(200)
    expect(await s.openHolds(s.run.id)).toEqual([])
  })

  it('the two presses act on the day the page shows and on no other, and refuse a day that is none', async () => {
    const s = await denied()
    for (const route of ['split-count', 'split-confirm-none'] as const) {
      expect(await press(s, s.run.id, route, { effectiveOn: '2026-11-02' })).toMatchObject({ status: 409 })
      expect(await press(s, s.run.id, route, { effectiveOn: 'soon' })).toEqual({ status: 400, body: { error: 'effectiveOn' } })
    }
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    expect(sendsOf(s)).toEqual([])
    expect(await press(s, s.run.id, 'split-count', { effectiveOn: TODAY })).toEqual({ status: 200, body: { shares: 60 } })
  })

  it('split-confirm-none resumes a run whose record he denied, and split-count counts it', async () => {
    const s = await denied()
    expect(await patch(s, s.run.id, 'active')).toMatchObject(refusedFor('recorded'))
    expect(await press(s, s.run.id, 'split-confirm-none')).toEqual({ status: 200, body: { ok: true, today: SENT } })
    expect(await s.state(s.run.id)).toEqual(['active', null])

    const t = await denied()
    expect(await press(t, t.run.id, 'split-count')).toEqual({ status: 200, body: { shares: 60 } })
    expect(await t.state(t.run.id)).toEqual(['paused', 'split'])
    expect(await press(t, t.run.id, 'split-count')).toEqual({ status: 409, body: { error: 'split-not-held' } })
    // A "No split, I am sure" pressed after that: the run counts the split now.
    expect(await press(t, t.run.id, 'split-confirm-none')).toEqual({ status: 409, body: { error: 'split-counted', shares: 60 } })
    expect(await t.state(t.run.id)).toEqual(['paused', 'split'])
  })

  it('with a second denied record, split-confirm-none answers it and the next press resumes', async () => {
    const s = await denied()
    const later = '2027-02-02'
    s.w.f.ib.corrections.push({ id: 900, runId: s.run.id, kind: 'none', effectiveOn: later, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: '2027-02-10 15:00:00' })
    s.record(later)
    expect(await press(s, s.run.id, 'split-confirm-none')).toMatchObject({ status: 409, body: { error: 'split-unanswered', split: { found: 'recorded' } } })
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    expect((await press(s, s.run.id, 'split-confirm-none')).status).toBe(200)
  })

  it('split-count in an ended cycle is ib-cycle-closed', async () => {
    const s = await ibSplitWorld()
    await openRunEvent(s.deps, s.run, s.missing, s.x.tell)
    await correct(s, s.run.id, { kind: 'none' })
    s.record(PREV)
    await s.x.pass()
    s.w.f.ib.cycles.find((c) => c.runId === s.run.id)!.startDate = TODAY
    expect(await press(s, s.run.id, 'split-count')).toEqual({ status: 409, body: { error: 'ib-cycle-closed' } })
  })

  it('the new routes know IB runs only', async () => {
    const s = await ibSplitWorld()
    for (const route of ['split-confirm-none', 'split-count'] as const) {
      expect((await press(s, 999_999, route)).status).toBe(404)
    }
  })

  it('a correction or a split entry that wakes the run sends today\'s orders once and hands the answer on', async () => {
    for (const write of [(s: IbSplitWorld) => correct(s, s.run.id, { kind: 'none' }), (s: IbSplitWorld) => enter(s, s.run.id)]) {
      const s = await pending()
      const res = await write(s)
      expect([res.status, res.body.today]).toEqual([201, SENT])
      expect(sendsOf(s)).toEqual([`sendToday ${s.run.id}`])
    }
  })

  it('"Split as assumed" on a run its split paused answers it and resumes in one press', async () => {
    const s = await ibSplitWorld()
    s.record()
    await s.x.pass()
    expect(await s.state(s.run.id)).toEqual(['paused', 'split'])
    s.calls.length = 0
    const res = await correct(s, s.run.id, { kind: 'split', effectiveOn: TODAY })
    expect([res.status, res.body.today]).toEqual([201, SENT])
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect([await s.openEvents(s.run.id), await s.openHolds(s.run.id)]).toEqual([[], []])
    expect(sendsOf(s)).toEqual([`sendToday ${s.run.id}`])
  })

  it('"Split as assumed" on a run he paused himself answers the split and leaves his pause', async () => {
    const s = await ibSplitWorld()
    await patch(s, s.run.id, 'paused')
    s.record()
    await s.x.pass()
    s.calls.length = 0
    const res = await correct(s, s.run.id, { kind: 'split', effectiveOn: TODAY })
    expect([res.status, 'today' in res.body]).toEqual([201, false])
    expect(await s.state(s.run.id)).toEqual(['paused', null])
    expect(sendsOf(s)).toEqual([])
  })

  it('an entry that wakes nothing carries no today: a run he paused himself, and an active one', async () => {
    const paused = await ibSplitWorld()
    await patch(paused, paused.run.id, 'paused')
    paused.w.pending()
    await paused.x.pass()
    const res = await correct(paused, paused.run.id, { kind: 'none' })
    expect([res.status, 'today' in res.body]).toEqual([201, false])
    expect(await paused.state(paused.run.id)).toEqual(['paused', null])
    expect(sendsOf(paused)).toEqual([])

    const active = await ibSplitWorld()
    expect('today' in (await enter(active, active.run.id)).body).toBe(false)
    expect(sendsOf(active)).toEqual([])
  })

  it('a removal closes this run\'s event as gone, then pauses the others, and sends nothing for them', async () => {
    const s = await ibSplitWorld()
    const other = await s.sibling()
    await enter(s, s.run.id)
    await s.resume(other.id)
    const answer = (await s.w.repos.ibCorrectionRepo.listForRun(s.run.id))[0]!
    await s.req('DELETE', `${s.base(s.run.id)}/corrections/${answer.id}`)
    await s.x.fixIb(other.id)
    s.calls.length = 0
    s.sent.length = 0
    const order: string[] = []
    const events = s.w.f.splitEvents.splitEventRepo
    const { close, open } = events
    events.close = async (runId, day, c) => { order.push(`close ${runId} ${c.closedBy}`); return close(runId, day, c) }
    events.open = async (w) => { order.push(`open ${w.runId} ${w.found}`); return open(w) }
    expect((await s.req('DELETE', `${s.base(s.run.id)}/splits/${TODAY}`)).status).toBe(204)
    expect(order).toEqual([`close ${s.run.id} gone`, `open ${other.id} removed`])
    expect(await s.state(s.run.id)).toEqual(['active', null])
    expect(await s.state(other.id)).toEqual(['paused', 'split'])
    expect(sendsOf(s)).toEqual([])
    expect(s.sent.filter((text) => text.includes('Infinite Buying orders for'))).toEqual([])
  })

  it('list and detail say the open split and the pause cause', async () => {
    const s = await pending()
    const detail = (await s.req('GET', s.base(s.run.id))).body
    const [row] = (await s.req('GET', '/api/ib/runs')).body
    const split = { effectiveOn: TODAY, found: 'pending', numerator: 2, denominator: 1, seen: null, question: true }
    expect([detail.splitHold, row.splitHold]).toEqual([split, split])
    expect([detail.run.pauseCause, row.pauseCause]).toEqual(['split', 'split'])
  })

  it('the detail gives a jump its two prices, and nothing for a run with no split', async () => {
    const s = await ibSplitWorld()
    expect((await s.req('GET', s.base(s.run.id))).body.splitHold).toBeNull()
    s.w.jump()
    await s.x.pass()
    expect((await s.req('GET', s.base(s.run.id))).body.splitHold).toMatchObject({ found: 'jump', seen: { before: '1201000', after: '604000' } })
  })

  it('the IB page shows a pending or due split for a run he paused himself', async () => {
    for (const arrange of [(s: IbSplitWorld) => s.w.pending(), (s: IbSplitWorld) => s.w.due()]) {
      const s = await ibSplitWorld()
      await patch(s, s.run.id, 'paused')
      arrange(s)
      const detail = (await s.req('GET', s.base(s.run.id))).body
      expect([detail.run.pauseCause, detail.splitHold.effectiveOn, detail.splitHold.question]).toEqual([null, TODAY, true])
    }
  })
})
