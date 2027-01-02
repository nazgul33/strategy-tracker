import { describe, expect, test } from 'bun:test'
import { DAY, vrWorld } from './run-split-answer-fixture'

const OPEN = { effectiveOn: DAY, found: 'due', numerator: 1, denominator: 10, seen: null, question: true }
const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

describe('the open split on the VR run list', () => {
  test('a VR summary carries the open split and null after the answer', async () => {
    const v = await vrWorld()
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toEqual(OPEN)
    await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toBeNull()
  })
})
