// The table of section 8 of the split pause design as far as the message goes: one test per row of part A. Parts B and C: `split-tell-parts.test.ts`.
import { describe, expect, test } from 'bun:test'
import {
  JUMP, JUMP_TEXT, LIST, NOW, PREV, TODAY, buttons, cancelLines, epoch, head, labels, plainHead, tellWorld, type TellWorld,
} from './split-tell-fixture'

const AT = epoch(NOW)
const ASK = 'You held 30 shares. How many do you hold now? Other numbers: on the run page.'
const NO_RATIO = 'If it was a split, enter the ratio and your share count on the run page. If not, press No split.'
const NO_SHARES_ASK = 'The run holds no shares. Enter the ratio on the run page, or press No split.'
const NO_SHARES = 'The run counts no shares now, so there is no count to check. Resume it when you want it to go on.'
const ENTER = 'Enter the split, or answer "no split", on the run page.'
const STAYS = 'You had paused this run yourself. It stays paused until you resume it.'
const counts = (n: number) => `The run counts ${n} shares now. Compare with the broker, then resume.`
const afterNone = (ratio: string, n: number) => `The provider now records TQQQ ${ratio} on 2027-02-10. Your "no split" still stands: the run counts ${n} shares.`

type Kind = 'mr' | 'vr' | 'ib'

/** A run with its orders out, the split known the way `found` says and the run's event opened. */
async function seeded(kind: Kind, found: 'recorded' | 'pending' | 'due' | 'jump' | 'missing', x: TellWorld = tellWorld(), shares = 30) {
  const run = await x.run(kind, shares)
  await x.orders(kind, run.id)
  if (found === 'recorded') x.w.recorded()
  if (found === 'pending') x.w.pending()
  if (found === 'due') x.w.due()
  if (found === 'jump') x.w.jump()
  const guess = found === 'jump' || found === 'missing'
  await x.open(run.id, {
    found, numerator: guess ? null : 2, denominator: guess ? null : 1, seen: found === 'jump' ? JUMP : null,
    ...(kind === 'mr' ? { voidMrDay: TODAY } : {}),
  })
  return { x, run }
}
const only = (x: TellWorld) => {
  expect(x.sent).toHaveLength(1)
  return x.sent[0]!
}
const text = (...lines: string[]) => lines.join('\n')

describe('part A: MR and VR', () => {
  test('row 1: MR, recorded', async () => {
    const { x, run } = await seeded('mr', 'recorded')
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'mr'), ...cancelLines(LIST.mr), ASK))
    expect(buttons(x.sent[0]!)).toEqual([`sp:c:${run.id}:2027-02-10:0:60`, `sp:n:${run.id}:2027-02-10`])
    expect(labels(x.sent[0]!)).toEqual(['60 shares', 'No split'])
    expect(await x.eventOf(run.id)).toMatchObject({ toldAt: AT, askedAt: AT })
  })

  // Rows 2, 3, 5, and 9 to 11 and 13: the same message whatever found it.
  test.each([
    ['row 2: MR, pending', 'mr', 'pending'], ['row 3: MR, calendar entry due', 'mr', 'due'], ['row 9: VR, recorded', 'vr', 'recorded'],
    ['row 10: VR, pending', 'vr', 'pending'], ['row 11: VR, calendar entry due', 'vr', 'due'],
  ] as const)('%s', async (_name, kind, found) => {
    const { x, run } = await seeded(kind, found)
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, kind), ...cancelLines(LIST[kind]), ASK))
    expect(buttons(x.sent[0]!)).toEqual([`sp:c:${run.id}:2027-02-10:0:60`, `sp:n:${run.id}:2027-02-10`])
  })

  test.each([['row 3', 'mr'], ['row 11', 'vr']] as const)('%s: a calendar entry whose ratio cannot be read has no figures', async (_row, kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    x.w.due(TODAY, null, null)
    await x.open(run.id, { found: 'due', numerator: null, denominator: null })
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, kind, '(ratio unknown)'), NO_RATIO))
    expect(buttons(x.sent[0]!)).toEqual([`sp:n:${run.id}:2027-02-10`])
  })

  test.each([['row 4: MR, jump', 'mr'], ['row 12: VR, jump', 'vr']] as const)('%s', async (_name, kind) => {
    const { x, run } = await seeded(kind, 'jump')
    await x.tell(run.id)
    expect(only(x).text).toBe(text(JUMP_TEXT(run.id, `${kind}-TQQQ`), ...cancelLines(LIST[kind]), NO_RATIO))
    expect(buttons(x.sent[0]!)).toEqual([`sp:n:${run.id}:2027-02-10`])
    expect(await x.eventOf(run.id)).toMatchObject({ toldAt: AT, askedAt: AT })
  })

  test.each([['row 5: MR, entered by him on an IB run', 'mr'], ['row 13: VR, entered by him on an IB run', 'vr']] as const)('%s', async (_name, kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    await x.orders(kind, run.id)
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.open(run.id, kind === 'mr' ? { voidMrDay: TODAY } : {})
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, kind), ...cancelLines(LIST[kind]), ASK))
    expect(buttons(x.sent[0]!)).toEqual([`sp:c:${run.id}:2027-02-10:0:60`, `sp:n:${run.id}:2027-02-10`])
  })

  test.each([['row 6: MR', 'mr'], ['row 14: VR', 'vr']] as const)('%s, his split removed before it was answered: gone', async (_name, kind) => {
    const { x, run } = await seeded(kind, 'due')
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'gone', at: AT })
    await x.tell(run.id, 'gone')
    expect(only(x).text).toBe(text(plainHead(run.id, kind), 'The expected split of TQQQ is gone. Resume the run.'))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
    expect(labels(x.sent[0]!)).toEqual(['Resume'])
  })

  test.each([['row 6: MR', 'mr'], ['row 14: VR', 'vr']] as const)('%s, his split removed after an answer', async (_name, kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    await x.orders(kind, run.id)
    x.w.answer(run.id)
    await x.open(run.id, { found: 'removed', ...(kind === 'mr' ? { voidMrDay: TODAY } : {}) })
    await x.tell(run.id)
    // VR: the ladder read through the answer of 60 shares, with both lots doubled
    const list = kind === 'mr' ? LIST.mr : 'BUY limit 10 @ 33.00, SELL limit 30 @ 35.00'
    expect(only(x).text).toBe(text(
      plainHead(run.id, kind), ...cancelLines(list, 'book'),
      'The split of 2027-02-10 that you entered on another run was removed. This run counted it. Your answer of 60 shares stands. If it is right, resume. If not, take the answer back on the run page.',
    ))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
    expect((await x.eventOf(run.id)).askedAt).toBeNull()
  })

  test.each([['rows 7: MR', 'mr'], ['row 15: VR', 'vr']] as const)('%s, the ratio amended while the question is open', async (_name, kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    await x.orders(kind, run.id)
    x.w.recorded(TODAY, 3, 1)
    await x.open(run.id, { numerator: 3, ...(kind === 'mr' ? { voidMrDay: TODAY } : {}) })
    await x.tell(run.id, 'pause', { numerator: 2, denominator: 1 })
    expect(only(x).text).toBe(text(
      `The split of TQQQ on 2027-02-10 is 3 for 1 now, not 2 for 1. Run ${run.id} "${kind}-TQQQ" is paused.`, ...cancelLines(LIST[kind]), ASK,
    ))
    expect(labels(x.sent[0]!)).toEqual(['90 shares', 'No split'])
  })

  test.each([['row 8: MR', 'mr'], ['row 16: VR', 'vr']] as const)('%s, recorded after his "no split"', async (_name, kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    await x.orders(kind, run.id)
    x.w.answer(run.id, { kind: 'none', sharesAfter: null })
    x.w.recorded()
    await x.open(run.id, kind === 'mr' ? { voidMrDay: TODAY } : {})
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, kind), ...cancelLines(LIST[kind]), afterNone('2 for 1', 30), ASK))
    expect(labels(x.sent[0]!)).toEqual(['60 shares', 'No split'])
    expect(buttons(x.sent[0]!)).toEqual([`sp:c:${run.id}:2027-02-10:0:60`, `sp:n:${run.id}:2027-02-10`])
  })
})

describe('the question of an MR or VR run', () => {
  /** A VR run that bought its first 7 shares on the split's day. */
  async function boughtOnTheDay(denied: boolean) {
    const x = tellWorld()
    const run = await x.run('vr', 0)
    await x.w.repos.vrFillRepo.insert({ runId: run.id, side: 'buy', shares: 7, price: 600_000n, fee: 0, filledOn: TODAY, source: 'manual' })
    if (denied) x.w.answer(run.id, { kind: 'none', sharesAfter: null, sharesBefore: 0 })
    x.w.recorded()
    await x.open(run.id)
    await x.tell(run.id)
    return { x, run }
  }
  const FILLS = 'Fills dated on or after the split: 1 on 2027-02-10. If it was a split: delete each on the run page, answer, then book each again. "No split" works at once.'

  test('no shares before the split but fills on its day: the fills and their steps, not "holds no shares"', async () => {
    const { x, run } = await boughtOnTheDay(false)
    expect(only(x).text).toBe(text(head(run.id, 'vr'), FILLS))
    expect(labels(x.sent[0]!)).toEqual(['No split'])
  })

  test('the same after "no split": the run counts the shares of those fills', async () => {
    const { x, run } = await boughtOnTheDay(true)
    expect(only(x).text).toBe(text(head(run.id, 'vr'), afterNone('2 for 1', 7), FILLS))
  })

  test.each(['mr', 'vr'] as const)('cash in lieu that the button of a %s run books is said before the press', async (kind) => {
    const x = tellWorld()
    const run = await x.run(kind)
    x.w.close(PREV, 1_000_000n)
    x.w.recorded(TODAY, 1, 4)
    await x.open(run.id, { numerator: 1, denominator: 4 })
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, kind, '1 for 4'), ASK, 'With 7 shares, an estimated $50.00 cash in lieu is booked too.'))
    expect(labels(x.sent[0]!)).toEqual(['7 shares', 'No split'])
    expect(buttons(x.sent[0]!)[0]).toBe(`sp:c:${run.id}:2027-02-10:5000:7`)
  })
})

describe('part A: IB', () => {
  test('row 17: recorded', async () => {
    const { x, run } = await seeded('ib', 'recorded')
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'ib'), ...cancelLines(LIST.ib), counts(60)))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
    expect(await x.eventOf(run.id)).toMatchObject({ toldAt: AT, askedAt: null })
  })

  test.each([['row 18: pending', 'pending'], ['row 19: calendar entry due', 'due']] as const)('%s', async (_name, found) => {
    const { x, run } = await seeded('ib', found)
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'ib'), ...cancelLines(LIST.ib), ENTER))
    expect(buttons(x.sent[0]!)).toEqual([])
  })

  test('row 20: jump', async () => {
    const { x, run } = await seeded('ib', 'jump')
    await x.tell(run.id)
    expect(only(x).text).toBe(text(JUMP_TEXT(run.id, 'ib-TQQQ'), ...cancelLines(LIST.ib), ENTER))
    expect(buttons(x.sent[0]!)).toEqual([])
  })

  test('row 21: closes missing', async () => {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id)
    await x.open(run.id, { effectiveOn: '2027-02-09', found: 'missing', numerator: null, denominator: null })
    await x.tell(run.id, 'pause', null, '2027-02-09')
    expect(only(x).text).toBe(text(
      `The last closes of TQQQ (2027-02-08, 2027-02-09) are missing. That happens around a split. Run ${run.id} "ib-TQQQ" is paused.`,
      ...cancelLines(LIST.ib), ENTER,
    ))
    expect(buttons(x.sent[0]!)).toEqual([])
  })

  test('row 22: entered by him on this run: the event is answered and says nothing', async () => {
    const { x, run } = await seeded('ib', 'recorded')
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'answered', at: AT, activate: true })
    await x.tell(run.id)
    expect(x.sent).toEqual([])
  })

  test('row 23: entered by him on another IB run', async () => {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id)
    x.w.recorded(TODAY, 2, 1, 'owner')
    await x.open(run.id)
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'ib'), ...cancelLines(LIST.ib), counts(60)))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
  })

  test('row 24: removed on the run he acts on, which goes on: nothing', async () => {
    const { x, run } = await seeded('ib', 'recorded')
    await x.w.repos.splitEventRepo.close(run.id, TODAY, { closedBy: 'gone', at: AT, activate: true })
    await x.tell(run.id, 'gone')
    expect(x.sent).toEqual([])
  })

  test('row 24: removed on another run: 60 shares counted, 30 now', async () => {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id)
    await x.open(run.id, { found: 'removed' })
    await x.tell(run.id)
    expect(only(x).text).toBe(text(
      plainHead(run.id, 'ib'), ...cancelLines(LIST.ib),
      'The split of 2027-02-10 that you entered on another run was removed. This run counted it: 60 shares. It counts 30 shares now. Check the count.',
    ))
    expect(buttons(x.sent[0]!)).toEqual([`sp:r:${run.id}:2027-02-10`])
    expect(x.w.f.priceSplits).toEqual([])
  })

  test('row 25: the ratio amended: old and new ratio, and the head of any pause without the old one', async () => {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id)
    x.w.recorded(TODAY, 3, 1)
    await x.open(run.id, { numerator: 3 })
    await x.tell(run.id, 'pause', { numerator: 2, denominator: 1 })
    expect(only(x).text).toBe(text(
      `The split of TQQQ on 2027-02-10 is 3 for 1 now, not 2 for 1. Run ${run.id} "ib-TQQQ" is paused.`, ...cancelLines(LIST.ib), counts(90),
    ))
    await x.w.repos.splitEventRepo.setTold(run.id, TODAY, null)
    await x.tell(run.id)
    expect(x.sent[1]!.text).toBe(text(head(run.id, 'ib', '3 for 1'), ...cancelLines(LIST.ib), counts(90)))
  })

  test('row 26: recorded after his "no split": count it, or stand by it', async () => {
    const x = tellWorld()
    const run = await x.run('ib')
    await x.fixIb(run.id)
    x.w.correction(run.id, 'none', TODAY)
    x.w.recorded()
    await x.open(run.id)
    await x.tell(run.id)
    expect(only(x).text).toBe(text(head(run.id, 'ib'), ...cancelLines(LIST.ib), afterNone('2 for 1', 30)))
    expect(buttons(x.sent[0]!)).toEqual([`sp:k:${run.id}:2027-02-10`, `sp:s:${run.id}:2027-02-10`])
    expect(labels(x.sent[0]!)).toEqual(['Count the split', 'No split, I am sure'])
  })
})

describe('the words', () => {
  test('the message is in Korean when so set, with no placeholder left', async () => {
    const { x, run } = await seeded('mr', 'jump')
    x.deps.lang = 'ko'
    await x.tell(run.id)
    expect(only(x).text).toContain('증권사')
    expect(x.sent[0]!.text).toContain('매수 LOC 14 @ 61.20')
    expect(x.sent[0]!.text).not.toMatch(/[{}]/)
    expect(labels(x.sent[0]!)).toEqual(['분할 없음'])
  })
})
