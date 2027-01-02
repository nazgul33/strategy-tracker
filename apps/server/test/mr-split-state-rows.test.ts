import { describe, expect, test } from 'bun:test'
import { NEW, TODAY, mrSplit, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const EDITED = { kind: 'edited', sharesAfter: 60, cashInLieuCents: 0, numerator: 2, denominator: 1 } as const

const FOUND = [
  ['recorded', (m: MrSplit) => { m.w.recorded(); m.market.close = NEW }],
  ['a jump', (m: MrSplit) => { m.w.price(TODAY, NEW) }],
] as const

describe.each(FOUND)('a run that was not active when the split was %s', (_name, split) => {
  test('row 36: he had paused it: status and cause stay, the answer does not wake it, and his Resume plans', async () => {
    const m = await mrSplit()
    await m.w.repos.runRepo.updateStatus(m.id, 'paused')
    split(m)
    await m.pass()
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: null })
    expect(await m.events()).toMatchObject([{ was: 'paused', closedAt: null }])
    expect(await m.resume()).toMatchObject({ kind: 'refused', code: 'split-unanswered' })
    await m.answer(EDITED)
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: null })
    expect(await m.send()).toEqual({ kind: 'none', why: 'inactive' })
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('row 39: a pause for another cause stays through the event and the answer', async () => {
    const m = await mrSplit()
    Object.assign(m.run(), { status: 'paused', pauseCause: 'broker' })
    split(m)
    await m.pass()
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'broker' })
    expect(await m.events()).toMatchObject([{ was: 'paused' }])
    await m.answer(EDITED)
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'broker' })
    expect(await m.send()).toEqual({ kind: 'none', why: 'inactive' })
  })
})

describe('a run with no shares', () => {
  test('row 42: the ratio is known: answered by itself, still paused, and his Resume plans in the new terms', async () => {
    const m = await mrSplit({ shares: 0, rows: 'none' })
    m.w.recorded()
    m.market.close = NEW
    await m.pass()
    expect(m.w.f.runSplits.answers).toMatchObject([{ kind: 'auto', sharesAfter: 0 }])
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(m.openOf('buy_loc').map((o) => o[1])).toEqual([309_900n])
  })

  /** Asked, since a jump has no ratio: nothing is stored until he answers. */
  async function askedForJump() {
    const m = await mrSplit({ shares: 0, rows: 'none' })
    m.w.price(TODAY, NEW)
    await m.pass()
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(m.w.f.runSplits.answers).toEqual([])
    expect(await m.w.dto({ ...m.run(), strategy: 'mr' })).toMatchObject({ found: 'jump', question: true })
    return m
  }

  test('row 43: the jump, a ratio with 0 shares: the next plan buys at the price of the new terms', async () => {
    const m = await askedForJump()
    await m.answer({ ...EDITED, sharesAfter: 0 })
    expect(m.run()).toMatchObject({ status: 'active', pauseCause: null })
    expect(await m.send()).toEqual(SENT)
    expect(m.openOf('buy_loc').map((o) => o[1])).toEqual([309_900n])
  })

  test('row 43: the jump, "no split": the next plan buys at the close as it is', async () => {
    const m = await askedForJump()
    await m.answer({ kind: 'none' })
    expect(await m.send()).toEqual(SENT)
    expect(m.openOf('buy_loc').map((o) => o[1])).toEqual([619_900n])
  })
})
