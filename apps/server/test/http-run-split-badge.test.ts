import { describe, expect, test } from 'bun:test'
import { DAY, mrWorld, vrWorld } from './run-split-answer-fixture'

const BADGE = { effectiveOn: DAY, numerator: 1, denominator: 10 }
const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

describe('the split hold on the run lists', () => {
  test('an MR run held for a split carries the split; a run of another ticker carries null', async () => {
    const m = await mrWorld()
    const other = await m.call('POST', '/mr/runs', { name: 'tqqq', ticker: 'TQQQ', poolCents: 100_000 })
    expect(other.status).toBe(201)
    const { body } = await m.call('GET', '/mr/runs')
    expect(body.find((r: { id: number }) => r.id === m.runId).splitHold).toEqual(BADGE)
    expect(body.find((r: { id: number }) => r.id === other.body.id).splitHold).toBeNull()
  })

  test('an answered MR run, and a run with no splitHoldFrom, carry null', async () => {
    const m = await mrWorld()
    await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    expect((await m.call('GET', '/mr/runs')).body[0].splitHold).toBeNull()
    const none = await mrWorld()
    delete none.f.settings.splitHoldFrom
    expect((await none.call('GET', '/mr/runs')).body[0].splitHold).toBeNull()
  })

  test('a VR summary carries the split while held and null after the answer', async () => {
    const v = await vrWorld()
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toEqual(BADGE)
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toBeNull()
  })

  test('a closed run carries null', async () => {
    const m = await mrWorld()
    await m.call('PATCH', `/mr/runs/${m.runId}`, { status: 'closed' })
    expect((await m.call('GET', '/mr/runs')).body[0].splitHold).toBeNull()
  })
})
