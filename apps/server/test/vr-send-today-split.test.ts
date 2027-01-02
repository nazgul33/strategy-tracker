import { describe, expect, test } from 'bun:test'
import { quietConsole } from './split-events-fixture'
import { DUE, vrSplitFixture, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

const SPLIT_OPEN = { kind: 'none', why: 'split-open' } as const

/** The provider records the split inside a close request of the send; `ahead`: the requests answered before that one. */
function recordInsideFetch(x: VrSplitFixture, ahead = 0) {
  const fetch = x.deps.fetchLastClose
  let asked = 0
  x.deps.fetchLastClose = async (ticker) => {
    if (asked++ === ahead) x.w.recorded()
    return fetch(ticker)
  }
}

describe('a VR send on a run that is active while a split of it is open: split-open', () => {
  test('open from the start', async () => {
    const x = await vrSplitFixture()
    x.w.recorded()
    expect(await x.send()).toEqual(SPLIT_OPEN)
    expect(x.sent).toEqual([])
  })

  test('recorded while the ladder\'s close is fetched', async () => {
    const x = await vrSplitFixture()
    recordInsideFetch(x)
    expect(await x.send()).toEqual(SPLIT_OPEN)
    expect(x.sent).toEqual([])
  })

  test('recorded while a due step fetches its close: the step is not taken', async () => {
    const x = await vrSplitFixture({ start: DUE })
    recordInsideFetch(x, 1)
    expect(await x.send()).toEqual(SPLIT_OPEN)
    expect(x.f.vr.cycles).toHaveLength(1)
    expect(x.sent).toEqual([])
  })
})
