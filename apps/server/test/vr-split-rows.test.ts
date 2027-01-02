import { describe, expect, test } from 'bun:test'
import { takeBackSplit, findSplitRun } from '../src/domain/run-split-answer'
import { DUE, TODAY, vrSplitFixture, type VrSplitFixture } from './vr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const SAME_LINE = 'Nothing changed. Place again only what you cancelled.'

const paused = (x: VrSplitFixture) => expect(x.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
const active = (x: VrSplitFixture) => expect(x.run()).toMatchObject({ status: 'active', pauseCause: null })
/** The one message of the test's send, with `shares` in its books line. */
const ladderWith = (x: VrSplitFixture, shares: number) => {
  expect(x.sent).toHaveLength(1)
  expect(x.sent[0]).toContain('VR cycle 1')
  expect(x.sent[0]).toContain(`Shares: ${shares}  Pool: $10000.00`)
}

describe('the fixture', () => {
  test('a mid-cycle run sends nothing by itself and its ladder has two rungs each way', async () => {
    const x = await vrSplitFixture()
    await x.morning()
    expect(x.sent).toEqual([])
    expect(await x.send()).toEqual(SENT)
    for (const price of ['$75.66', '$74.91', '$102.34', '$152.75']) expect(x.sent[0]).toContain(price)
    expect(x.sent[0]).not.toContain(SAME_LINE)
  })
})

describe('the VR rows of a split', () => {
  test('row 9: recorded', async () => {
    const x = await vrSplitFixture()
    x.w.recorded()
    await x.pause()
    paused(x)
    expect(await x.event()).toMatchObject({ found: 'recorded', voidedIds: [], ordersWait: false })
    expect(await x.send()).toEqual({ kind: 'none', why: 'inactive' })
    await x.confirm()
    active(x)
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
    expect(x.sent[0]).toContain('$37.83')
  })

  test('row 9 with a due step: the roll runs and sends', async () => {
    const x = await vrSplitFixture({ start: DUE })
    x.w.recorded()
    await x.pause()
    await x.confirm()
    // The fakes stamp every cycle row 2026-11-15: the answer is dated before the cycle the step opens, as it is in the database.
    x.f.runSplits.answers[0]!.createdAt = '2026-11-10 00:00:00'
    expect(await x.send()).toEqual(SENT)
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]).toContain('VR cycle 2')
    expect(x.sent[0]).toContain('Shares: 200')
  })

  test('row 10: pending, then recorded', async () => {
    const x = await vrSplitFixture()
    x.w.pending()
    await x.pause()
    paused(x)
    expect(await x.event()).toMatchObject({ found: 'pending' })
    await x.confirm()
    active(x)
    expect(await x.send()).toEqual({ kind: 'none', why: 'prices-pending' })
    expect(x.sent).toEqual([])
    expect((await x.event()).ordersWait).toBe(true)
    x.f.pendingSplits.length = 0
    x.w.recorded()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
    expect((await x.event()).ordersWait).toBe(false)
  })

  test('row 10 with a due step: the step waits for the record too', async () => {
    const x = await vrSplitFixture({ start: DUE })
    x.w.pending()
    await x.pause()
    await x.confirm()
    expect(await x.send()).toEqual({ kind: 'none', why: 'prices-pending' })
    expect([x.sent, x.f.vr.cycles.length]).toEqual([[], 1])
    expect((await x.event()).ordersWait).toBe(true)
  })

  test('row 11: due with a ratio', async () => {
    const x = await vrSplitFixture()
    x.w.due()
    await x.pause()
    expect(await x.event()).toMatchObject({ found: 'due', numerator: 2, denominator: 1 })
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
    // The provider has not recorded it: the old close is read through the answer.
    expect(x.sent[0]).toContain('Last close: $60.05')
  })

  test('row 11: due without a ratio', async () => {
    const x = await vrSplitFixture()
    x.w.due(TODAY, null, null)
    await x.pause()
    await expect(x.confirm()).rejects.toMatchObject({ kind: 'split-ratio-needed' })
    await x.edited()
    active(x)
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
  })

  test('row 12: the jump, answered with figures', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    paused(x)
    expect(await x.event()).toMatchObject({ found: 'jump', numerator: null, denominator: null })
    await expect(x.confirm()).rejects.toMatchObject({ kind: 'split-ratio-needed' })
    await x.edited()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
    expect(x.sent[0]).toContain('Last close: $60.05')
  })

  test('row 12: the jump, answered "no split"', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.noSplit()
    active(x)
    expect(await x.send()).toEqual(SAME)
    ladderWith(x, 100)
    expect(x.sent[0]!.startsWith(SAME_LINE + '\n')).toBe(true)
    expect(x.sent[0]).toContain('$75.66')
  })

  test('row 13: entered by him on an IB run', async () => {
    const x = await vrSplitFixture()
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pause()
    paused(x)
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
  })

  test('row 14: removed before he answered: the event is gone, and his Resume sends the ladder', async () => {
    const x = await vrSplitFixture()
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pause()
    x.f.priceSplits.length = 0
    await x.pause()
    expect(await x.event()).toMatchObject({ closedBy: 'gone' })
    paused(x)
    expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
    ladderWith(x, 100)
  })

  async function removedAfterAnswer() {
    const x = await vrSplitFixture()
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.pause()
    const answer = await x.confirm()
    x.f.priceSplits.length = 0
    await x.pause()
    paused(x)
    expect(await x.event()).toMatchObject({ found: 'removed', closedAt: null })
    return { x, answer }
  }

  test('row 14: removed after he answered: his answer stands, and his Resume sends the ladder', async () => {
    const { x } = await removedAfterAnswer()
    expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
    ladderWith(x, 200)
  })

  test('row 14: removed, the answer taken back, then resumed', async () => {
    const { x, answer } = await removedAfterAnswer()
    await takeBackSplit(x.repos, (await findSplitRun(x.repos, x.runId))!, answer.id, TODAY, Math.floor(x.clock.at.getTime() / 1000))
    paused(x)
    expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
    ladderWith(x, 100)
  })

  test('row 15: the ratio amended while the question is open', async () => {
    const x = await vrSplitFixture()
    x.w.recorded()
    await x.pause()
    x.f.priceSplits[0]!.numerator = 3
    await x.pause()
    expect(await x.event()).toMatchObject({ numerator: 3, denominator: 1, closedAt: null })
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 300)
  })

  test('row 15: the ratio amended after he answered: nothing changes', async () => {
    const x = await vrSplitFixture()
    x.w.recorded()
    await x.pause()
    await x.confirm()
    x.f.priceSplits[0]!.numerator = 3
    await x.pause()
    active(x)
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
  })

  /** The jump answered "no split", then the provider records the split. */
  async function recordedAfterNoSplit() {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.noSplit()
    return x
  }
  async function record(x: VrSplitFixture) {
    x.w.recorded()
    await x.pause()
    paused(x)
    expect(await x.events()).toHaveLength(1)
    expect(await x.event()).toMatchObject({ found: 'recorded', closedAt: null })
  }

  test('row 16: recorded after his "no split", answered with figures', async () => {
    const x = await recordedAfterNoSplit()
    await record(x)
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
  })

  test('row 16: recorded after his "no split", answered "no split" again', async () => {
    const x = await recordedAfterNoSplit()
    await record(x)
    await x.noSplit()
    expect(await x.send()).toEqual(SAME)
    ladderWith(x, 100)
  })

  test('row 16: with a cycle opened in between, shares and lots scale and V, band and Pool stay', async () => {
    const x = await recordedAfterNoSplit()
    await x.cycle({ seq: 2, scheduledStart: '2027-02-08', startDate: '2027-02-08' })
    await record(x)
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    const message = x.sent[0]!
    expect(message).toContain('VR cycle 2')
    expect(message).toContain('Shares: 200  Pool: $10000.00')
    expect(message).toContain('V: $8900.00  Band: $7566.00 – $10234.00')
    expect(message).toContain('$37.83')
    expect(message).toContain('66 sh')
  })

  test('row 30: before 07:30 the ladder goes at once', async () => {
    const x = await vrSplitFixture({ time: '06:00' })
    x.w.recorded()
    await x.pause()
    await x.confirm()
    expect(await x.send()).toEqual(SENT)
    ladderWith(x, 200)
  })

  const LATE: [string, { day?: string; time: string }][] = [
    ['row 30: before 07:30', { time: '06:00' }],
    ['row 31: after the close', { time: '16:05' }],
    ['row 32: a Saturday', { day: '2027-02-13', time: '10:45' }],
  ]
  for (const [name, when] of LATE) {
    test(`${name}, a due step waits for the morning`, async () => {
      const x = await vrSplitFixture({ ...when, start: DUE })
      x.w.recorded()
      await x.pause()
      await x.confirm()
      expect(await x.send()).toEqual({ kind: 'none', why: 'step-due' })
      expect([x.sent, x.f.vr.cycles.length]).toEqual([[], 1])
    })
  }

  for (const [name, when] of LATE.slice(1)) {
    test(`${name}, in mid-cycle the ladder goes`, async () => {
      const x = await vrSplitFixture(when)
      x.w.recorded()
      await x.pause()
      await x.confirm()
      expect(await x.send()).toEqual(SENT)
      ladderWith(x, 200)
    })
  }
})
