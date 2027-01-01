import { describe, expect, test } from 'bun:test'
import { DAY, vrWorld } from './run-split-answer-fixture'

const BADGE = { effectiveOn: DAY, numerator: 1, denominator: 10 }
const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

describe('the split hold on the run lists', () => {
  test('a VR summary carries the split while held and null after the answer', async () => {
    const v = await vrWorld()
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toEqual(BADGE)
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toBeNull()
  })
})
