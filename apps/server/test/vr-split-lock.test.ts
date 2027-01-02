import { describe, expect, test } from 'bun:test'
import { makeCaptureInflight } from '../src/wire/capture-inflight'
import { quietConsole } from './split-events-fixture'
import { DUE, vrSplitFixture, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

const nothingDone = (x: VrSplitFixture) => {
  expect(x.f.vr.cycles).toHaveLength(1)
  expect(x.sent).toEqual([])
  expect(x.f.notifications).toEqual([])
}

describe('the VR check under the run lock', () => {
  test('N4: the pause write fails: processVrRuns neither rolls nor sends', async () => {
    const x = await vrSplitFixture({ start: DUE })
    x.w.recorded()
    x.repos.splitEventRepo.open = async () => { throw new Error('db down') }
    await x.pause()
    expect(x.run().status).toBe('active')
    await x.morning()
    nothingDone(x)
    expect(await x.send()).toEqual({ kind: 'none', why: 'split-open' })
    nothingDone(x)
  })

  test('a split recorded inside the close fetch stops the step under the lock', async () => {
    const x = await vrSplitFixture({ start: DUE })
    const fetch = x.deps.fetchLastClose
    x.deps.fetchLastClose = async (ticker) => {
      x.w.recorded()
      return fetch(ticker)
    }
    await x.morning()
    nothingDone(x)
  })

  test('an unanswered split holds the wait for late reads as before', async () => {
    const x = await vrSplitFixture({ start: DUE })
    const inflight = makeCaptureInflight()
    inflight.begin()
    const slept: number[] = []
    x.deps.captureInflight = inflight
    x.deps.sleep = async (ms) => { slept.push(ms); throw new Error('stop waiting') }
    x.w.recorded()
    await x.morning()
    expect(slept).toEqual([])
    x.f.priceSplits.length = 0
    await x.morning()
    expect(slept).toHaveLength(1)
  })
})
