// Parts B and C of the table of section 8 of the split pause design as far as the message goes: the time of day and the run's state.
import { describe, expect, test } from 'bun:test'
import type { SplitFound } from '../src/domain/run-split-types'
import {
  IB_BUY, IB_TAKE_PROFIT, JUMP, JUMP_TEXT, LIST, NOW, TODAY, buttons, cancelLines, epoch, head, labels, tellWorld, type TellWorld,
} from './split-tell-fixture'

const AT = epoch(NOW)
const ASK = 'You held 30 shares. How many do you hold now? Other numbers: on the run page.'
const NO_RATIO = 'If it was a split, enter the ratio and your share count on the run page. If not, press No split.'
const NO_SHARES_ASK = 'The run holds no shares. Enter the ratio on the run page, or press No split.'
const NO_SHARES = 'The run counts no shares now, so there is no count to check. Resume it when you want it to go on.'
const ENTER = 'Enter the split, or answer "no split", on the run page.'
const STAYS = 'You had paused this run yourself. It stays paused until you resume it.'
const counts = (n: number) => `The run counts ${n} shares now. Compare with the broker, then resume.`
type Kind = 'mr' | 'vr' | 'ib'
const only = (x: TellWorld) => {
  expect(x.sent).toHaveLength(1)
  return x.sent[0]!
}
const text = (...lines: string[]) => lines.join('\n')

// A recorded split and a jump: what follows the list of each run.
const FINDINGS = ['recorded', 'jump'] as const satisfies readonly SplitFound[]
const headOf = (found: 'recorded' | 'jump', id: number, kind: Kind) => (found === 'jump' ? JUMP_TEXT(id, `${kind}-TQQQ`) : head(id, kind))
const restOf = (found: 'recorded' | 'jump', kind: Kind) => (kind === 'ib' ? (found === 'jump' ? ENTER : counts(60)) : found === 'jump' ? NO_RATIO : ASK)

async function at(instant: string, kind: Kind, found: 'recorded' | 'jump', o: { rows?: boolean; shares?: number } = {}) {
  const x = tellWorld()
  x.clock.at = new Date(instant)
  const run = await x.run(kind, o.shares)
  if (o.rows !== false) await x.orders(kind, run.id)
  if (found === 'recorded') x.w.recorded()
  else x.w.jump()
  await x.open(run.id, {
    found, numerator: found === 'jump' ? null : 2, denominator: found === 'jump' ? null : 1, seen: found === 'jump' ? JUMP : null,
  })
  await x.tell(run.id)
  return { x, run, message: only(x) }
}

describe('part B: the time of day', () => {
  test.each(FINDINGS)('row 27: MR before 07:30, %s: no rows yet, no list', async (found) => {
    const { run, message } = await at('2027-02-10T11:00:00Z', 'mr', found, { rows: false })
    expect(message.text).toBe(text(headOf(found, run.id, 'mr'), restOf(found, 'mr')))
  })

  test.each(FINDINGS)('row 28: MR after the close, %s: the rows stay open and are not listed', async (found) => {
    const { run, message } = await at('2027-02-10T21:30:00Z', 'mr', found)
    expect(message.text).toBe(text(headOf(found, run.id, 'mr'), restOf(found, 'mr')))
  })

  test.each(FINDINGS)('row 29: MR on a closed day, %s: no list', async (found) => {
    const { run, message } = await at('2027-02-13T15:00:00Z', 'mr', found)
    expect(message.text).toBe(text(headOf(found, run.id, 'mr'), restOf(found, 'mr')))
  })

  test.each([
    ['row 30: before 07:30', '2027-02-10T11:00:00Z'], ['row 31: after the close', '2027-02-10T21:30:00Z'], ['row 32: a closed day', '2027-02-13T15:00:00Z'],
  ])('%s, VR: the rungs can stand at the broker', async (_name, instant) => {
    for (const found of FINDINGS) {
      const { run, message } = await at(instant, 'vr', found)
      expect(message.text).toBe(text(headOf(found, run.id, 'vr'), ...cancelLines(LIST.vr), restOf(found, 'vr')))
    }
  })

  test.each(FINDINGS)('row 33: IB before the day is fixed, %s: no list', async (found) => {
    const { run, message } = await at('2027-02-10T09:00:00Z', 'ib', found, { rows: false })
    expect(message.text).toBe(text(headOf(found, run.id, 'ib'), restOf(found, 'ib')))
  })

  const late = 'Your sell limit 30 @ 66.00 can be live until 19:50. If it fills, book the fill first.'
  async function ibAfter(instant: string, found: 'recorded' | 'jump', booked = false) {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id, [IB_BUY], [IB_TAKE_PROFIT])
    if (booked) {
      await x.w.repos.ibFillRepo.insert({ runId: run.id, side: 'sell', shares: 30, price: 660_000n, fee: 0, filledOn: TODAY, source: 'manual', orderKind: 'take-profit', orderPrice: 660_000n })
    }
    x.clock.at = new Date(instant)
    if (found === 'recorded') x.w.recorded()
    await x.open(run.id, { found, numerator: found === 'jump' ? null : 2, denominator: found === 'jump' ? null : 1, seen: found === 'jump' ? JUMP : null })
    await x.tell(run.id)
    return { run, message: only(x) }
  }

  test.each(FINDINGS)('row 34: IB after the close, %s: only the take-profit limit that can still fill', async (found) => {
    const { run, message } = await ibAfter('2027-02-10T21:30:00Z', found)
    expect(message.text).toBe(text(headOf(found, run.id, 'ib'), late, restOf(found, 'ib')))
  })

  test('row 34: no line when its fill is booked, nor from 19:50 on', async () => {
    const booked = await ibAfter('2027-02-10T21:30:00Z', 'jump', true)
    expect(booked.message.text).not.toContain('19:50')
    const night = await ibAfter('2027-02-11T00:50:00Z', 'jump')
    expect(night.message.text).toBe(text(JUMP_TEXT(night.run.id, 'ib-TQQQ'), ENTER))
  })

  test.each(FINDINGS)('row 35: IB on a closed day, %s: no list', async (found) => {
    const { run, message } = await at('2027-02-13T15:00:00Z', 'ib', found)
    expect(message.text).toBe(text(headOf(found, run.id, 'ib'), restOf(found, 'ib')))
  })
})

describe('part C: the run\'s state', () => {
  async function paused(kind: Kind, found: 'recorded' | 'jump') {
    const x = tellWorld()
    const run = await x.run(kind)
    await x.orders(kind, run.id)
    if (found === 'recorded') x.w.recorded()
    else x.w.jump()
    if (kind === 'ib') await x.w.repos.ibRunRepo.updateStatus(run.id, 'paused')
    else await (kind === 'mr' ? x.w.repos.runRepo : x.w.repos.vrRunRepo).updateStatus(run.id, 'paused')
    await x.open(run.id, {
      found, numerator: found === 'jump' ? null : 2, denominator: found === 'jump' ? null : 1, seen: found === 'jump' ? JUMP : null, was: 'paused',
      ...(kind === 'mr' ? { voidMrDay: TODAY } : {}),
    })
    await x.tell(run.id)
    return { x, run, message: only(x) }
  }

  test.each(FINDINGS)('rows 36 and 37: MR and VR paused by him, %s', async (found) => {
    for (const kind of ['mr', 'vr'] as const) {
      const { run, message } = await paused(kind, found)
      expect(message.text).toBe(text(headOf(found, run.id, kind), STAYS, ...cancelLines(LIST[kind], 'after'), restOf(found, kind)))
    }
  })

  test.each(FINDINGS)('row 38: IB paused by him, %s: no list', async (found) => {
    const { run, message } = await paused('ib', found)
    expect(message.text).toBe(text(headOf(found, run.id, 'ib'), STAYS, restOf(found, 'ib')))
    expect(buttons(message)).toEqual(found === 'jump' ? [] : [`sp:r:${run.id}:2027-02-10`])
  })

  test.each([['mr', LIST.mr], ['vr', 'BUY'] as const] as const)('row 42: %s with no shares, answered by itself: held no shares, Resume', async (kind) => {
    const x = tellWorld()
    const run = await x.run(kind, 0)
    if (kind === 'mr') await x.mrRows(run.id)
    x.w.recorded()
    await x.open(run.id, kind === 'mr' ? { voidMrDay: TODAY } : {})
    x.w.answer(run.id, { kind: 'auto', sharesBefore: 0, sharesAfter: 0 })
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'answered', at: AT })
    await x.tell(run.id)
    const list = kind === 'mr' ? cancelLines(LIST.mr, 'book') : []
    expect(only(x).text).toBe(text(head(run.id, kind), ...list, NO_SHARES))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
    expect(await x.eventOf(run.id)).toMatchObject({ toldAt: AT, askedAt: null })
  })

  test.each(FINDINGS.flatMap((found) => (['mr', 'vr'] as const).map((kind) => [kind, found] as const)))(
    'row 43: %s with no shares, %s without a ratio: asked for the ratio only', async (kind, found) => {
      const x = tellWorld()
      const run = await x.run(kind, 0)
      if (found === 'jump') x.w.jump()
      else x.w.due(TODAY, null, null)
      await x.open(run.id, { found: found === 'jump' ? 'jump' : 'due', numerator: null, denominator: null, seen: found === 'jump' ? JUMP : null })
      await x.tell(run.id)
      const first = found === 'jump' ? JUMP_TEXT(run.id, `${kind}-TQQQ`) : head(run.id, kind, '(ratio unknown)')
      expect(only(x).text).toBe(text(first, NO_SHARES_ASK))
      expect(buttons(x.sent[0]!)).toEqual([`sp:n:${run.id}:2027-02-10`])
    })

  test.each(FINDINGS)('row 44: IB with no shares, %s', async (found) => {
    const { run, message } = await at(NOW, 'ib', found, { shares: 0 })
    expect(message.text).toBe(text(headOf(found, run.id, 'ib'), ...cancelLines(LIST.ib), found === 'jump' ? ENTER : NO_SHARES))
  })

  test('IB whose 9 shares a 1 for 10 split rounds to none: it counts none now, which is not "held none"', async () => {
    const x = tellWorld()
    const run = await x.run('ib', 9)
    x.w.recorded(TODAY, 1, 10)
    await x.open(run.id, { numerator: 1, denominator: 10 })
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'ib', '1 for 10'), NO_SHARES))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
  })

  test.each(['mr', 'vr'] as const)('fills on the split\'s day add the steps, and "No split" stays (%s)', async (kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    x.w.recorded()
    for (const filledOn of [TODAY, '2027-02-11']) {
      if (kind === 'mr') await x.w.repos.fillRepo.insert({ runId: run.id, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 1, price: 600_000n, fee: 0, filledOn, source: 'manual' })
      else await x.w.repos.vrFillRepo.insert({ runId: run.id, side: 'buy', shares: 1, price: 600_000n, fee: 0, filledOn, source: 'manual' })
    }
    await x.open(run.id, { hadFills: true })
    await x.tell(run.id)
    expect(only(x).text).toBe(text(
      head(run.id, kind), ASK,
      'Fills dated on or after the split: 1 on 2027-02-10, 1 on 2027-02-11. If it was a split: delete each on the run page, answer, then book each again. "No split" works at once.',
    ))
    expect(buttons(x.sent[0]!)).toEqual([`sp:n:${run.id}:2027-02-10`])
  })
})
