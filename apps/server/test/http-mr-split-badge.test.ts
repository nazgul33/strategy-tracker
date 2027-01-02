import { describe, expect, test } from 'bun:test'
import type { TodayAnswer } from '../src/domain/today-answer'
import type { HttpDeps } from '../src/http/app'
import { openSplitEvents } from '../src/wire/split-events'
import { DAY, TODAY, mrWorld, type World } from './run-split-answer-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SPLIT = { effectiveOn: DAY, found: 'due', numerator: 1, denominator: 10, seen: null, question: true }
const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

/** One pass of the split check over the fixture's repositories: the held run is paused with an open event. */
const pass = (w: World) => openSplitEvents({ repos: w.f.repos, allowedChatIds: ['42'], lang: 'en', today: () => TODAY, send: async () => {} })

async function otherRun(w: World, name: string): Promise<number> {
  const res = await w.call('POST', '/mr/runs', { name, ticker: 'TQQQ', poolCents: 100_000 })
  expect(res.status).toBe(201)
  return res.body.id
}

const listed = async (w: World, id: number) => (await w.call('GET', '/mr/runs')).body.find((r: { id: number }) => r.id === id)
const detail = async (w: World, id: number) => (await w.call('GET', `/mr/runs/${id}`)).body

describe('the split and the pause cause on the run list and page', () => {
  test('a run a split stopped carries both; a run of another ticker carries null', async () => {
    const m = await mrWorld()
    const other = await otherRun(m, 'tqqq')
    await pass(m)
    for (const read of [listed, detail]) {
      expect(await read(m, m.runId)).toMatchObject({ status: 'paused', pauseCause: 'split', splitHold: SPLIT })
      expect(await read(m, other)).toMatchObject({ status: 'active', pauseCause: null, splitHold: null })
    }
  })

  test('a run he paused himself shows the split too', async () => {
    const m = await mrWorld()
    await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'paused' })
    expect(await listed(m, m.runId)).toMatchObject({ pauseCause: null, splitHold: SPLIT })
  })

  test('a jump\'s two prices are sent as strings', async () => {
    const m = await mrWorld()
    const id = await otherRun(m, 'tqqq')
    m.f.splitEvents.events.push({
      runId: id, effectiveOn: TODAY, found: 'jump', numerator: null, denominator: null, was: 'active', openedAt: 1, toldAt: null, askedAt: null,
      voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
      seen: { before: 1_201_000n, beforeOn: '2026-12-09', after: 604_000n, afterOn: TODAY, afterAt: null, ratioNum: 2, ratioDen: 1 },
    })
    for (const read of [listed, detail]) {
      expect((await read(m, id)).splitHold).toMatchObject({ found: 'jump', question: true, seen: { before: '1201000', after: '604000' } })
    }
  })

  test('an answered run, a run with no splitHoldFrom and a closed run carry null', async () => {
    const answered = await mrWorld()
    await answered.call('POST', `/runs/${answered.runId}/split-answers`, confirm)
    const unset = await mrWorld()
    delete unset.f.settings.splitHoldFrom
    const closed = await mrWorld()
    await closed.call('PATCH', `/mr/runs/${closed.runId}`, { status: 'closed' })
    for (const w of [answered, unset, closed]) {
      expect((await listed(w, w.runId)).splitHold).toBeNull()
      expect((await detail(w, w.runId)).splitHold).toBeNull()
    }
  })
})

describe('resuming a mean reversion run', () => {
  /** A Resume that records its calls and answers a fill of today for the orders. */
  function hooks() {
    const calls: string[] = []
    const splitHooks: HttpDeps['splitHooks'] = {
      look: async (ticker) => { calls.push(`look ${ticker}`) },
      sendToday: async (runId) => {
        calls.push(`send ${runId}`)
        return { kind: 'fill', fills: [{ side: 'sell', shares: 1, price: 10_000n, waiting: false }], voided: [], numerator: null, denominator: null }
      },
    }
    return { calls, splitHooks }
  }

  test('PATCH active looks at the price, resumes and answers today\'s orders', async () => {
    const h = hooks()
    const m = await mrWorld({ splitHooks: h.splitHooks })
    await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'paused' })
    await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    const res = await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'active' })
    expect(res).toEqual({ status: 200, body: { ok: true, today: { kind: 'fill', fills: [{ side: 'sell', shares: 1, price: '10000', waiting: false }], voided: [], numerator: null, denominator: null } } })
    expect(h.calls).toEqual(['look SOXL', `send ${m.runId}`])
    expect((await listed(m, m.runId)).status).toBe('active')
  })

  test('PATCH active is refused while the split has no answer', async () => {
    const h = hooks()
    const m = await mrWorld({ splitHooks: h.splitHooks })
    await pass(m)
    expect(await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'split-unanswered', split: SPLIT } })
    expect((await listed(m, m.runId)).status).toBe('paused')
    expect(h.calls).toEqual(['look SOXL'])
  })

  test('PATCH active is an invalid transition for an active or closed run, and no run of another strategy', async () => {
    const h = hooks()
    const m = await mrWorld({ splitHooks: h.splitHooks })
    const invalid = { status: 409, body: { error: 'invalid transition' } }
    expect(await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'active' })).toEqual(invalid)
    await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'closed' })
    expect(await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'active' })).toEqual(invalid)
    const vr = (await m.call('POST', '/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 100_000 })).body.id
    await m.f.repos.vrRunRepo.updateStatus(vr, 'paused')
    expect(await m.call('PATCH', `/mr/runs/${vr}`, { status: 'active' })).toEqual({ status: 404, body: { error: 'not found' } })
    expect(h.calls).toEqual([])
  })

  test('bulk active counts the resumed and names the refused, which stay paused', async () => {
    const m = await mrWorld()
    const plain = await otherRun(m, 'plain')
    const running = await otherRun(m, 'running')
    await m.call('PATCH', `/mr/runs/${plain}`, { status: 'paused' })
    await pass(m)
    const res = await m.call('POST', '/mr/runs/bulk-status', { ids: [running, plain, m.runId, 999], status: 'active' })
    expect(res).toEqual({ status: 200, body: { updated: 1, refused: [{ id: m.runId, name: 'mr', split: SPLIT }] } })
    expect((await listed(m, plain)).status).toBe('active')
    expect((await listed(m, m.runId)).status).toBe('paused')
  })

  test('bulk active names each resumed run that got no orders, with what became of them', async () => {
    const answers = new Map<number, TodayAnswer>()
    const m = await mrWorld({ splitHooks: { look: async () => {}, sendToday: async (id) => answers.get(id)! } })
    const [blocked, listedAgain, gone] = [await otherRun(m, 'out'), await otherRun(m, 'sent'), await otherRun(m, 'gone')]
    answers.set(blocked, { kind: 'none', why: 'already-out' })
    answers.set(listedAgain, { kind: 'sent', same: false })
    answers.set(gone, { kind: 'none', why: 'inactive' })
    const ids = [blocked, listedAgain, gone]
    for (const id of ids) await m.call('PATCH', `/mr/runs/${id}`, { status: 'paused' })
    const res = await m.call('POST', '/mr/runs/bulk-status', { ids, status: 'active' })
    expect(res.body).toEqual({ updated: 3, refused: [], noOrders: [{ id: blocked, name: 'out', ticker: 'TQQQ', today: { kind: 'none', why: 'already-out' } }] })
  })

  test('bulk active goes on past a resume that throws, and names that run', async () => {
    const m = await mrWorld()
    const broken = await otherRun(m, 'broken')
    const plain = await otherRun(m, 'plain')
    for (const id of [broken, plain]) await m.call('PATCH', `/mr/runs/${id}`, { status: 'paused' })
    const { splitEventRepo } = m.f.repos
    const list = splitEventRepo.listForRun
    splitEventRepo.listForRun = async (id) => {
      if (id === broken) throw new Error('db down')
      return list(id)
    }
    const res = await m.call('POST', '/mr/runs/bulk-status', { ids: [broken, plain], status: 'active' })
    splitEventRepo.listForRun = list
    expect(res).toEqual({ status: 200, body: { updated: 1, refused: [], failed: [{ id: broken, name: 'broken' }] } })
    expect((await listed(m, plain)).status).toBe('active')
    expect((await listed(m, broken)).status).toBe('paused')
  })

  test('single and bulk pause and close answer as before', async () => {
    const m = await mrWorld()
    const other = await otherRun(m, 'other')
    expect(await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'paused' })).toEqual({ status: 200, body: { ok: true } })
    expect(await m.call('POST', '/mr/runs/bulk-status', { ids: [other], status: 'paused' })).toEqual({ status: 200, body: { updated: 1 } })
    expect(await m.call('POST', '/mr/runs/bulk-status', { ids: [other, m.runId], status: 'closed' })).toEqual({ status: 200, body: { updated: 2, cancelledOrders: 0 } })
  })
})
