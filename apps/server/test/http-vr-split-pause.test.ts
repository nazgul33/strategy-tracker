import { describe, expect, test } from 'bun:test'
import type { SplitHooks } from '../src/wire/run-resume'
import { openSplitEvents } from '../src/wire/split-events'
import { vrStatusBlocks, vrOrdersBlocks } from '../src/wire/vr-status'
import { makeDeps } from './http-fakes'
import { DAY, TODAY, vrWorld } from './run-split-answer-fixture'

const OPEN = { effectiveOn: DAY, found: 'due', numerator: 1, denominator: 10, seen: null, question: true }
const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

/** A VR run with 45 shares of SOXL and a cycle, stopped by the due 1 for 10. */
async function stopped(hooks?: SplitHooks) {
  const v = await vrWorld(hooks === undefined ? {} : { splitHooks: hooks })
  await v.f.repos.vrCycleRepo.open({
    runId: v.runId, seq: 1, scheduledStart: '2026-12-01', startDate: '2026-12-01', vCents: 935000, bandMinCents: 794750, bandMaxCents: 1075250,
    openShares: 45, openPoolCents: 1_000_000, buyBudgetCents: 40000, buyLot: 3, sellLot: 2,
    prevClose: null, evalCents: null, poolBeforeCents: null, g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0,
  }, null)
  const pause = () => openSplitEvents({ ...makeDeps(v.f), lang: 'en', today: () => TODAY }, 'SOXL', async () => {})
  const run = () => v.f.vr.runs.find((r) => r.id === v.runId)!
  const patch = (status: string) => v.call('PATCH', `/vr/runs/${v.runId}`, { status })
  return { ...v, pause, run, patch }
}

describe('PATCH /api/vr/runs/:id with active, over a split', () => {
  test('is refused with the split while it has no answer', async () => {
    const v = await stopped()
    await v.pause()
    expect(await v.patch('active')).toEqual({ status: 409, body: { error: 'split-unanswered', split: OPEN } })
    expect(v.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  })

  test('after the answer it resumes and says what became of today\'s orders', async () => {
    const sent: number[] = []
    const v = await stopped({ look: async () => {}, sendToday: async (id) => { sent.push(id); return { kind: 'fill', fills: [{ side: 'buy', shares: 1, price: 756_600n, waiting: true }], voided: [], numerator: 1, denominator: 10 } } })
    v.run().status = 'paused'
    await v.pause()
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    sent.length = 0
    expect(await v.patch('active')).toEqual({
      status: 200, body: { ok: true, today: { kind: 'fill', fills: [{ side: 'buy', shares: 1, price: '756600', waiting: true }], voided: [], numerator: 1, denominator: 10 } },
    })
    expect(sent).toEqual([v.runId])
    expect(v.run()).toMatchObject({ status: 'active', pauseCause: null })
    expect(await v.patch('active')).toEqual({ status: 409, body: { error: 'invalid transition' } })
  })

  test('a closed run stays closed, and an unknown one is not found', async () => {
    const v = await stopped()
    v.run().status = 'closed'
    expect(await v.patch('active')).toEqual({ status: 409, body: { error: 'invalid transition' } })
    expect((await v.call('PATCH', '/vr/runs/999', { status: 'active' })).status).toBe(404)
  })

  test('without the hooks it resumes and says that nothing sends', async () => {
    const v = await stopped()
    v.run().status = 'paused'
    expect((await v.patch('active')).body).toMatchObject({ error: 'split-unanswered' })
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    v.run().status = 'paused'
    expect(await v.patch('active')).toEqual({ status: 200, body: { ok: true, today: { kind: 'none', why: 'inactive' } } })
  })
})

describe('the split on the VR list and detail', () => {
  const read = async (v: Awaited<ReturnType<typeof stopped>>) => {
    const list = (await v.call('GET', '/vr/runs')).body[0]
    const detail = (await v.call('GET', `/vr/runs/${v.runId}`)).body
    return { list: [list.splitHold, list.pauseCause], detail: [detail.splitHold, detail.run.pauseCause] }
  }

  test('both carry the open split and the cause, also for a run he paused himself, and neither after the answer', async () => {
    const v = await stopped()
    await v.pause()
    expect(await read(v)).toEqual({ list: [OPEN, 'split'], detail: [OPEN, 'split'] })
    v.run().pauseCause = null
    expect(await read(v)).toEqual({ list: [OPEN, null], detail: [OPEN, null] })
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    expect(await read(v)).toEqual({ list: [null, null], detail: [null, null] })
  })
})

describe('/orders and /status of a run with an open event', () => {
  test('no ladder and no split line', async () => {
    const v = await stopped()
    await v.pause()
    // Paused by the split: /orders lists active runs alone.
    expect(await vrOrdersBlocks(v.f.repos, 'en', TODAY)).toEqual([])
    v.run().status = 'active'
    expect(await vrOrdersBlocks(v.f.repos, 'en', TODAY)).toEqual([])
    const [block] = await vrStatusBlocks(v.f.repos, 'en')
    expect(block).not.toMatch(/split|held/i)
  })

})
