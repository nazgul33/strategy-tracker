import { describe, expect, test } from 'bun:test'
import type { RunPauseCause } from '../src/domain/run-split-types'
import { quietConsole } from './split-events-fixture'
import { TODAY, vrSplitFixture, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const

interface Found { name: string; find(x: VrSplitFixture): void; figures(x: VrSplitFixture, shares: number): Promise<unknown>; close: bigint }
// A recorded split comes with the provider's close in the new terms; a jump's close is still the old one.
const FOUND: Found[] = [
  { name: 'the recorded split', find: (x) => { x.w.recorded() }, figures: (x, shares) => x.answer({ kind: 'confirmed', sharesBefore: shares }), close: 604_000n },
  { name: 'the jump', find: (x) => { x.w.jump() }, figures: (x, shares) => x.edited(shares * 2, shares), close: 1_201_000n },
]

for (const found of FOUND) {
  describe(`the VR run's states: ${found.name}`, () => {
    /** Paused by someone else before the split was found. */
    async function alreadyPaused(cause: RunPauseCause | null) {
      const x = await vrSplitFixture()
      x.market.close = found.close
      x.run().status = 'paused'
      x.run().pauseCause = cause
      found.find(x)
      await x.pause()
      expect(x.run()).toMatchObject({ status: 'paused', pauseCause: cause })
      expect(await x.event()).toMatchObject({ was: 'paused', closedAt: null })
      expect(await x.resume()).toMatchObject({ kind: 'refused', code: 'split-unanswered' })
      return x
    }

    async function staysPausedThenResumes(cause: RunPauseCause | null) {
      const x = await alreadyPaused(cause)
      await found.figures(x, 100)
      expect(x.run()).toMatchObject({ status: 'paused', pauseCause: cause })
      expect(await x.send()).toEqual({ kind: 'none', why: 'inactive' })
      expect(x.sent).toEqual([])
      expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
      expect(x.sent).toHaveLength(1)
      expect(x.sent[0]).toContain('Shares: 200')
    }

    test('row 37: he had paused: the status stays, and after his Resume the ladder goes', async () => {
      await staysPausedThenResumes(null)
    })

    test('row 40: a cause other than split stays through event and answer', async () => {
      await staysPausedThenResumes('other' as RunPauseCause)
    })

    async function noShares() {
      const x = await vrSplitFixture({ shares: 0 })
      x.market.close = found.close
      found.find(x)
      await x.pause()
      return x
    }
    // $8,900.00 of V at the close of the new terms: 60.40 as the provider answers it, or 120.10 read through the answer as 60.05.
    const inNewTerms = (x: VrSplitFixture) => {
      expect(x.sent).toHaveLength(1)
      expect(x.sent[0]).toContain(found.close === 604_000n ? 'Buy 147 sh' : 'Buy 148 sh')
    }

    if (found.name === 'the recorded split') {
      test('row 42: no shares and a known ratio: answered by itself, still paused, and Resume sends in the new terms', async () => {
        const x = await noShares()
        expect(x.f.runSplits.answers).toMatchObject([{ kind: 'auto' }])
        expect(x.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
        expect(x.sent).toEqual([])
        expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
        inNewTerms(x)
      })
    } else {
      test('row 43: no shares and no ratio: asked, and the ratio wakes the run', async () => {
        const x = await noShares()
        expect(x.f.runSplits.answers).toEqual([])
        await found.figures(x, 0)
        expect(x.run()).toMatchObject({ status: 'active', pauseCause: null })
        expect(await x.send()).toEqual(SENT)
        inNewTerms(x)
      })

      test('row 43: no shares and "no split": the instruction stays in the old terms', async () => {
        const x = await noShares()
        await x.noSplit(0)
        expect(x.run()).toMatchObject({ status: 'active', pauseCause: null })
        expect(await x.send()).toEqual({ kind: 'sent', same: true })
        expect(x.sent[0]).toContain('Buy 74 sh')
      })
    }
  })
}

describe('a fill typed after the close of the split\'s day', () => {
  const AFTER_CLOSE: [string, (x: VrSplitFixture) => void, (x: VrSplitFixture) => Promise<unknown>][] = [
    ['the recorded split', (x) => { x.w.recorded() }, (x) => x.confirm()],
    ['the jump', (x) => { x.w.jump() }, (x) => x.edited()],
  ]
  for (const [name, find, answer] of AFTER_CLOSE) {
    test(`after the close a fill of the split's day is refused until he answers, then it books: ${name}`, async () => {
      const x = await vrSplitFixture({ time: '16:30' })
      find(x)
      await x.pause()
      const book = () => x.bookFill('buy', 1, '75.66', TODAY)
      expect(await book()).toEqual({ status: 409, body: { error: 'split-held' } })
      expect(x.f.vr.fills).toHaveLength(1)
      await answer(x)
      expect((await book()).status).toBe(201)
      expect(x.f.vr.fills).toHaveLength(2)
    })
  }
})
