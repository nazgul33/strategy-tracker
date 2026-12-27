import { describe, expect, test } from 'bun:test'
import { DomainError } from '@st/core'
import {
  checkTicks, clearedSameLines, DayAsks, DayRefused, DayStale, heldBy, namedByPrefix, PressAborted, pressDays, readPressBody, PRESS_MAX_GROUPS, PRESS_MAX_KEYS,
  type DayCounts, type IbAsk, type PressBody, type PressGroup,
} from '../src/domain/pending-press'
import type { ViewGroup, ViewLine, ViewSide } from '../src/domain/pending-view'

const V = 'abcdef0123456789'
const grp = (over: Partial<PressGroup> = {}): PressGroup => ({ day: '2026-12-08', side: 'buy', version: V, take: [], delete: [], settle: null, keep: [], ...over })
const wire = (over: Record<string, unknown> = {}) => ({ day: '2026-12-08', side: 'buy', version: V, take: [], delete: [], keep: [], ...over })
const code = (fn: () => unknown): string | null => {
  try { fn() } catch (e) { return e instanceof DomainError ? e.kind : `other:${String(e)}` }
  return null
}

describe('readPressBody', () => {
  const invalid: [string, unknown, 'mr' | 'vr' | 'ib'][] = [
    ['not an object', 'x', 'vr'],
    ['null', null, 'vr'],
    ['an array', [], 'vr'],
    ['groups not an array', { groups: {} }, 'vr'],
    ['a group that is not an object', { groups: [1] }, 'vr'],
    ['a day that is not an ISO date', { groups: [wire({ day: '2026-02-30' })] }, 'vr'],
    ['a version of the wrong length', { groups: [wire({ version: 'abc' })] }, 'vr'],
    ['an upper-case version', { groups: [wire({ version: 'ABCDEF0123456789' })] }, 'vr'],
    ['no side for VR', { groups: [wire({ side: undefined })] }, 'vr'],
    ['a side other than buy or sell for MR', { groups: [wire({ side: 'both' })] }, 'mr'],
    ['a side for IB', { groups: [wire({ side: 'buy' })] }, 'ib'],
    ['a group twice', { groups: [wire(), wire()] }, 'vr'],
    ['take not an array', { groups: [wire({ take: 'L1' })] }, 'vr'],
    ['a take key that is not L<digits>', { groups: [wire({ take: [{ key: 'R1' }] })] }, 'vr'],
    ['a correction key outside MR', { groups: [wire({ take: [{ key: 'C1' }] })] }, 'vr'],
    ['a take that is not an object', { groups: [wire({ take: ['L1'] })] }, 'vr'],
    ['a delete key that is not R<digits>', { groups: [wire({ delete: ['L1'] })] }, 'vr'],
    ['a keep key that is not L<digits>', { groups: [wire({ keep: ['R1'] })] }, 'vr'],
    ['a take key twice', { groups: [wire({ take: [{ key: 'L1' }, { key: 'L1' }] })] }, 'vr'],
    ['a take key in two groups', { groups: [wire({ take: [{ key: 'L1' }] }), wire({ side: 'sell', take: [{ key: 'L1' }] })] }, 'vr'],
    ['a delete key twice', { groups: [wire({ delete: ['R1', 'R1'] })] }, 'vr'],
    ['a keep key twice', { groups: [wire({ keep: ['L1', 'L1'] })] }, 'vr'],
    ['bucketIdx outside MR', { groups: [wire({ take: [{ key: 'L1', bucketIdx: 1 }] })] }, 'vr'],
    ['bucketIntent outside MR', { groups: [wire({ take: [{ key: 'L1', bucketIntent: 'add' }] })] }, 'ib'],
    ['a bucketIdx that is not a whole number', { groups: [wire({ take: [{ key: 'L1', bucketIdx: 1.5 }] })] }, 'mr'],
    ['a bucketIntent that is not start or add', { groups: [wire({ take: [{ key: 'L1', bucketIntent: 'x' }] })] }, 'mr'],
    ['settle outside IB', { groups: [wire({ settle: { filled: [] } })] }, 'vr'],
    ['settle.filled not an array', { groups: [{ ...wire({ side: null }), settle: { filled: 1 } }] }, 'ib'],
    ['settle.filled with a negative', { groups: [{ ...wire({ side: null }), settle: { filled: [-1] } }] }, 'ib'],
    ['settle.filled with a fraction', { groups: [{ ...wire({ side: null }), settle: { filled: [1.5] } }] }, 'ib'],
    ['settle.filled with a repeat', { groups: [{ ...wire({ side: null }), settle: { filled: [1, 1] } }] }, 'ib'],
    ['accept outside IB', { groups: [], accept: { day: '2026-12-08' } }, 'vr'],
    ['accept with no ISO day', { groups: [], accept: { day: 'today' } }, 'ib'],
    ['accept that is not an object', { groups: [], accept: 'yes' }, 'ib'],
    [`${PRESS_MAX_GROUPS + 1} groups`, {
      groups: Array.from({ length: PRESS_MAX_GROUPS + 1 }, (_, i) => wire({ day: `2027-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + Math.floor(i / 12)).padStart(2, '0')}` })),
    }, 'vr'],
    [`${PRESS_MAX_KEYS + 1} keys`, { groups: [wire({ take: Array.from({ length: PRESS_MAX_KEYS + 1 }, (_, i) => ({ key: `L${i + 1}` })) })] }, 'vr'],
  ]
  test('every malformed body is refused invalid-body', () => {
    expect(invalid.map(([name, raw, strategy]) => [name, code(() => readPressBody(raw, strategy))])).toEqual(invalid.map(([name]) => [name, 'invalid-body']))
  })

  test('takes exactly the key maximum', () => {
    const take = Array.from({ length: PRESS_MAX_KEYS }, (_, i) => ({ key: `L${i + 1}` }))
    expect(readPressBody({ groups: [wire({ take })] }, 'vr').groups[0]!.take).toHaveLength(PRESS_MAX_KEYS)
  })

  test('counts take, delete, keep and settle keys together', () => {
    const half = Array.from({ length: PRESS_MAX_KEYS / 2 }, (_, i) => ({ key: `L${i + 1}` }))
    const del = Array.from({ length: PRESS_MAX_KEYS / 2 }, (_, i) => `R${i + 1}`)
    expect(() => readPressBody({ groups: [wire({ take: half, delete: del })] }, 'vr')).not.toThrow()
    expect(code(() => readPressBody({ groups: [wire({ take: half, delete: del, keep: ['L1'] })] }, 'vr'))).toBe('invalid-body')
  })

  test('accepts the D19 shape and reads accept with its day', () => {
    const body = readPressBody({
      groups: [
        { day: '2026-12-08', version: V, take: [{ key: 'L1' }], delete: ['R7'], settle: { filled: [0, 2] }, keep: ['L1'] },
        { day: '2026-12-09', side: null, version: V, take: [], delete: [], settle: { filled: [] }, keep: [] },
      ],
      accept: { day: '2026-12-08', acceptCycleEnd: 'abcdef012345', acceptEarlyLoss: true, rebookLater: true, acceptCycleEndOn: '2026-12-08' },
    }, 'ib')
    expect(body).toEqual({
      groups: [
        { day: '2026-12-08', side: null, version: V, take: [{ key: 'L1' }], delete: ['R7'], settle: { filled: [0, 2] }, keep: ['L1'] },
        { day: '2026-12-09', side: null, version: V, take: [], delete: [], settle: { filled: [] }, keep: [] },
      ],
      accept: { day: '2026-12-08', acceptCycleEnd: 'abcdef012345', acceptEarlyLoss: true, rebookLater: true },
    })
  })

  test('reads accept as readAccept does: a bare true or a short token accepts no cycle end', () => {
    const accept = (a: unknown) => readPressBody({ groups: [], accept: a }, 'ib').accept
    expect(accept({ day: '2026-12-08', acceptCycleEnd: true, acceptEarlyLoss: 'yes' })).toEqual({ day: '2026-12-08' })
    expect(accept({ day: '2026-12-08', acceptCycleEnd: 'abc' })).toEqual({ day: '2026-12-08' })
    expect(accept(null)).toBeNull()
  })

  test('accepts MR bucket picks and correction keys, and VR sides, with absent lists as empty', () => {
    const mr = readPressBody({
      groups: [wire({ take: [{ key: 'L1', bucketIdx: 2, bucketIntent: 'start' }, { key: 'C3' }, { key: 'L4', bucketIdx: null, bucketIntent: null }] })],
    }, 'mr')
    expect(mr.groups[0]!.take).toEqual([{ key: 'L1', bucketIdx: 2, bucketIntent: 'start' }, { key: 'C3' }, { key: 'L4', bucketIdx: null, bucketIntent: null }])
    const vr = readPressBody({ groups: [{ day: '2026-12-08', side: 'sell', version: V }] }, 'vr')
    expect(vr.groups[0]).toEqual({ day: '2026-12-08', side: 'sell', version: V, take: [], delete: [], settle: null, keep: [] })
    expect(vr.accept).toBeNull()
  })

  test('the same key may be taken and kept', () => {
    expect(() => readPressBody({ groups: [wire({ take: [{ key: 'L1' }], keep: ['L1'] })] }, 'vr')).not.toThrow()
  })
})

const left = (key: string, over: Partial<ViewSide> = {}): ViewSide => ({
  key, side: 'buy', filledOn: '2026-12-08', orderPrice: null, orderType: null, shares: 1, orderedShares: null, price: 1n, fee: null, shot: null,
  badge: null, source: null, bucket: null, captureId: null, hasImage: false, imageKept: false, edited: false, tags: [], handOnly: null,
  disabled: null, notAlone: null, ...over,
})
const viewGroup = (lines: ViewLine[], over: Partial<ViewGroup> = {}): ViewGroup => ({
  key: '2026-12-08:buy', runId: 1, day: '2026-12-08', side: 'buy', version: V, shots: [], lines, why: [], beforeCycle: false, assumed: null,
  replaced: [], unmatched: [], ...over,
})
const ln = (l: ViewSide | null, r: ViewSide | null, kind: ViewLine['kind'] = 'differs'): ViewLine => ({ kind, left: l, right: r, note: null })

describe('clearedSameLines', () => {
  test('a same line is cleared only when its left is greyed same; one greyed for another reason stays waiting', () => {
    const g = viewGroup([
      ln(left('L1', { disabled: 'same' }), left('R1', { disabled: 'same' }), 'same'),
      ln(left('L2', { disabled: 'cycle-closed' }), left('R2', { disabled: 'cycle-closed' }), 'same'),
      ln(left('L3', { disabled: 'ticker-mismatch' }), left('R3'), 'same'),
      ln(left('L4'), left('R4'), 'update'),
    ])
    expect(clearedSameLines([g])).toEqual([{ rowKey: 'L1', fillKey: 'R1' }])
  })
})

describe('checkTicks', () => {
  const shown = viewGroup([
    ln(left('L1'), null, 'new'),
    ln(left('L2', { disabled: 'after-today' }), null, 'new'),
    ln(null, left('R3'), 'booked-only'),
    ln(left('L4'), left('R5', { notAlone: 'not-last' }), 'update'),
    ln(null, left('R6', { disabled: 'not-last' }), 'booked-only'),
    ln(left('A0'), null, 'new'),
    ln(left('A1', { disabled: 'no-fill-price' }), null, 'new'),
  ])

  test('passes ticks that the rebuilt group shows', () => {
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'L1' }, { key: 'L4' }], delete: ['R3', 'R5'], keep: ['L1'] })])).not.toThrow()
    expect(() => checkTicks([shown], [grp({ take: [], delete: [] })])).not.toThrow()
  })

  test('a version that differs makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ version: '0000000000000000' })])).toThrow(DayStale)
  })

  test('a group the rebuild does not have makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ side: 'sell' })])).toThrow(DayStale)
    expect(() => checkTicks([], [grp()])).toThrow(DayStale)
  })

  test('an unknown key, a key on the wrong side of its line or a key of another group makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'L99' }] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ delete: ['R1'] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'R3' }] })])).toThrow(DayStale)
    const other = viewGroup([ln(left('L50'), null, 'new')], { key: '2026-12-08:sell', side: 'sell' })
    expect(() => checkTicks([shown, other], [grp({ take: [{ key: 'L50' }] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ keep: ['L99'] })])).toThrow(DayStale)
  })

  test('a greyed key makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'L2' }] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ delete: ['R6'] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ keep: ['L2'] })])).toThrow(DayStale)
  })

  test('a notAlone right without its left makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ delete: ['R5'] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'L1' }], delete: ['R5'] })])).toThrow(DayStale)
  })

  test('settle.filled indexes are the A<i> keys: out of range or greyed makes the day stale (PF8)', () => {
    const day = (settle: { filled: number[] } | null) => grp({ side: null, settle })
    const head = { close: 1n, high: 1n, flag: null, notCountedYet: false, nothing: { handOnly: null, byNew: false } }
    const ib = viewGroup(shown.lines, { key: '2026-12-08', side: null, assumed: head })
    expect(() => checkTicks([ib], [day({ filled: [0] })])).not.toThrow()
    expect(() => checkTicks([ib], [day({ filled: [] })])).not.toThrow()
    expect(() => checkTicks([ib], [day({ filled: [1] })])).toThrow(DayStale)
    expect(() => checkTicks([ib], [day({ filled: [7] })])).toThrow(DayStale)
  })

  test('a settle on a group with no assumed head, "Nothing filled" included, makes the day stale', () => {
    const plain = viewGroup(shown.lines, { key: '2026-12-08', side: null, assumed: null })
    expect(() => checkTicks([plain], [grp({ side: null, settle: { filled: [] } })])).toThrow(DayStale)
    expect(() => checkTicks([plain], [grp({ side: null, settle: { filled: [0] } })])).toThrow(DayStale)
  })

  test('a keep key that is not in take makes the day stale', () => {
    expect(() => checkTicks([shown], [grp({ keep: ['L1'] })])).toThrow(DayStale)
    expect(() => checkTicks([shown], [grp({ take: [{ key: 'L1' }], keep: ['L1'] })])).not.toThrow()
  })
})

describe('heldBy', () => {
  test('names carry their codes and the rest are held by the first named key in ticked order', () => {
    expect(heldBy(new Map([['L3', 'x'], ['L2', 'y']]), ['L1', 'L2', 'L3'])).toEqual([
      { key: 'L1', error: 'pending-day-held', by: 'L2' },
      { key: 'L2', error: 'y' },
      { key: 'L3', error: 'x' },
    ])
  })
})

describe('namedByPrefix', () => {
  type Op = { key: string; bad?: string }
  const ops: Op[] = [{ key: 'a' }, { key: 'b' }, { key: 'c' }]
  const keyOf = (o: Op) => o.key

  test('a parse failure names its own line', () => {
    const parse = (o: Op) => { if (o.bad) throw new DomainError(o.bad) }
    const out = namedByPrefix([{ key: 'a' }, { key: 'b', bad: 'bad-row' }, { key: 'c' }], keyOf, parse, () => { throw new DomainError('never') }, 'day')
    expect(out).toEqual([
      { key: 'a', error: 'pending-day-held', by: 'b' },
      { key: 'b', error: 'bad-row' },
      { key: 'c', error: 'pending-day-held', by: 'b' },
    ])
  })

  test('with no parse failure the last op of the shortest refused prefix is named', () => {
    const lengths: number[] = []
    const check = (prefix: readonly Op[]) => { lengths.push(prefix.length); if (prefix.length >= 2) throw new DomainError('too-many') }
    expect(namedByPrefix(ops, keyOf, null, check, 'day')).toEqual([
      { key: 'a', error: 'pending-day-held', by: 'b' },
      { key: 'b', error: 'too-many' },
      { key: 'c', error: 'pending-day-held', by: 'b' },
    ])
    expect(lengths).toEqual([1, 2])
  })

  test("with none every key carries the day's code", () => {
    expect(namedByPrefix(ops, keyOf, () => {}, () => {}, 'day-code')).toEqual([
      { key: 'a', error: 'day-code' }, { key: 'b', error: 'day-code' }, { key: 'c', error: 'day-code' },
    ])
  })

  test('an error that is not a DomainError is not swallowed', () => {
    expect(() => namedByPrefix(ops, keyOf, () => { throw new Error('boom') }, () => {}, 'd')).toThrow('boom')
    expect(() => namedByPrefix(ops, keyOf, null, () => { throw new Error('boom') }, 'd')).toThrow('boom')
  })
})

describe('pressDays', () => {
  const counts = (booked = 0): DayCounts => ({ booked, deleted: 0, cleared: 0, applied: 0, settled: 0 })
  const body = (groups: PressGroup[]): PressBody => ({ groups, accept: null })
  const ask: IbAsk = { day: '2026-12-09', kind: 'early-loss', dates: ['2026-12-01'] }

  test('runs days oldest first, the groups of one day together, buys before sells', async () => {
    const calls: [string, string[]][] = []
    const result = await pressDays(
      body([
        grp({ day: '2026-12-09', side: 'sell' }),
        grp({ day: '2026-12-08', side: 'sell' }),
        grp({ day: '2026-12-09', side: 'buy' }),
        grp({ day: '2026-12-08', side: 'buy' }),
      ]),
      async (day, groups) => { calls.push([day, groups.map((g) => g.side!)]); return counts(1) },
      { stopAfterFailure: false },
    )
    expect(calls).toEqual([['2026-12-08', ['buy', 'sell']], ['2026-12-09', ['buy', 'sell']]])
    expect(result.ask).toBeNull()
    expect(result.days.map((d) => [d.day, d.status, d.booked, d.groups])).toEqual([
      ['2026-12-08', 'done', 1, ['2026-12-08:buy', '2026-12-08:sell']],
      ['2026-12-09', 'done', 1, ['2026-12-09:buy', '2026-12-09:sell']],
    ])
  })

  test('uses the day as the group key for IB', async () => {
    const result = await pressDays(body([grp({ side: null })]), async () => counts(), { stopAfterFailure: true })
    expect(result.days[0]!.groups).toEqual(['2026-12-08'])
  })

  test('a refused day names its line and holds the others with pending-day-held and by; later days go on', async () => {
    const days: string[] = []
    const result = await pressDays(
      body([
        grp({ day: '2026-12-08', take: [{ key: 'L1' }, { key: 'L2' }], delete: ['R3'] }),
        grp({ day: '2026-12-09', take: [{ key: 'L4' }] }),
      ]),
      async (day) => {
        days.push(day)
        if (day === '2026-12-08') throw new DayRefused([{ key: 'L2', error: 'too-many' }, { key: 'L1', error: 'pending-day-held', by: 'L2' }])
        return counts(1)
      },
      { stopAfterFailure: false },
    )
    expect(days).toEqual(['2026-12-08', '2026-12-09'])
    expect(result.days[0]).toMatchObject({ status: 'refused', error: 'too-many', booked: 0, refused: [{ key: 'L2', error: 'too-many' }, { key: 'L1', error: 'pending-day-held', by: 'L2' }] })
    expect(result.days[1]).toMatchObject({ status: 'done', booked: 1 })
  })

  test('a stale day lists every ticked key as pending-view-changed and later days go on', async () => {
    const result = await pressDays(
      body([
        grp({ day: '2026-12-08', take: [{ key: 'L1' }], delete: ['R3'], settle: { filled: [] } }),
        grp({ day: '2026-12-09' }),
      ]),
      async (day) => { if (day === '2026-12-08') throw new DayStale(); return counts() },
      { stopAfterFailure: false },
    )
    expect(result.days[0]).toMatchObject({
      status: 'stale',
      refused: [{ key: 'L1', error: 'pending-view-changed' }, { key: 'R3', error: 'pending-view-changed' }, { key: 'N', error: 'pending-view-changed' }],
    })
    expect(result.days[1]!.status).toBe('done')
  })

  test('with stopAfterFailure a refused, stale or asking day marks every later day not-run', async () => {
    for (const fail of [new DayRefused([{ key: 'L1', error: 'x' }]), new DayStale(), new DayAsks(ask)]) {
      const ran: string[] = []
      const result = await pressDays(
        body([grp({ day: '2026-12-07' }), grp({ day: '2026-12-08', take: [{ key: 'L1' }] }), grp({ day: '2026-12-09' }), grp({ day: '2026-12-10' })]),
        async (day) => { ran.push(day); if (day === '2026-12-08') throw fail; return counts(2) },
        { stopAfterFailure: true },
      )
      expect(ran).toEqual(['2026-12-07', '2026-12-08'])
      expect(result.days.map((d) => d.status)).toEqual(['done', fail instanceof DayAsks ? 'not-run' : fail instanceof DayStale ? 'stale' : 'refused', 'not-run', 'not-run'])
      expect(result.days.slice(2).every((d) => d.booked === 0 && d.refused.length === 0)).toBe(true)
    }
  })

  test('an ask stops the press with result.ask and the asking day not-run', async () => {
    const ran: string[] = []
    const result = await pressDays(
      body([grp({ day: '2026-12-08' }), grp({ day: '2026-12-09' }), grp({ day: '2026-12-10' })]),
      async (day) => { ran.push(day); if (day === '2026-12-09') throw new DayAsks(ask); return counts(1) },
      { stopAfterFailure: false },
    )
    expect(ran).toEqual(['2026-12-08', '2026-12-09'])
    expect(result.ask).toEqual(ask)
    expect(result.days.map((d) => d.status)).toEqual(['done', 'not-run', 'not-run'])
    expect(result.days[1]).toMatchObject({ booked: 0, refused: [] })
  })

  test('an error that is not a refusal raises PressAborted with the days done before it', async () => {
    const boom = new Error('db down')
    const err = await pressDays(
      body([grp({ day: '2026-12-08' }), grp({ day: '2026-12-09' }), grp({ day: '2026-12-10' })]),
      async (day) => { if (day === '2026-12-09') throw boom; return counts(3) },
      { stopAfterFailure: false },
    ).catch((e) => e)
    expect(err).toBeInstanceOf(PressAborted)
    expect(err.cause).toBe(boom)
    expect(err.message).toBe('db down')
    expect(err.result.days.map((d: { day: string; booked: number }) => [d.day, d.booked])).toEqual([['2026-12-08', 3]])
    expect(err.result.ask).toBeNull()
  })

  test('a DomainError that is no refusal of the day refuses it: the first ticked key carries the code (PF17)', async () => {
    const result = await pressDays(
      body([
        grp({ day: '2026-12-08', take: [{ key: 'L1' }, { key: 'L2' }], delete: ['R3'] }),
        grp({ day: '2026-12-09', take: [{ key: 'L4' }] }),
      ]),
      async (day) => { if (day === '2026-12-08') throw new DomainError('run-closed'); return counts(1) },
      { stopAfterFailure: false },
    )
    expect(result.days[0]).toMatchObject({
      status: 'refused',
      error: 'run-closed',
      booked: 0,
      refused: [
        { key: 'L1', error: 'run-closed' },
        { key: 'L2', error: 'pending-day-held', by: 'L1' },
        { key: 'R3', error: 'pending-day-held', by: 'L1' },
      ],
    })
    expect(result.days[1]!.status).toBe('done')
  })

  test('a refused day with no ticked key still carries its code in error', async () => {
    const result = await pressDays(
      body([grp({ day: '2026-12-08' }), grp({ day: '2026-12-09' }), grp({ day: '2026-12-10' })]),
      async (day) => {
        if (day === '2026-12-08') throw new DomainError('run-closed')
        if (day === '2026-12-09') throw new DayRefused([], 'day-code')
        return counts()
      },
      { stopAfterFailure: false },
    )
    expect(result.days[0]).toMatchObject({ status: 'refused', refused: [], error: 'run-closed' })
    expect(result.days[1]).toMatchObject({ status: 'refused', refused: [], error: 'day-code' })
    expect(result.days[2]!.error).toBeUndefined()
  })

  test('a DayRefused with no code takes the first named key as the day code', async () => {
    const result = await pressDays(
      body([grp({ take: [{ key: 'L1' }, { key: 'L2' }] })]),
      async () => { throw new DayRefused([{ key: 'L1', error: 'pending-day-held', by: 'L2' }, { key: 'L2', error: 'too-many' }]) },
      { stopAfterFailure: false },
    )
    expect(result.days[0]!.error).toBe('too-many')
  })

  test('a bare DomainError stops later days with stopAfterFailure', async () => {
    const result = await pressDays(
      body([grp({ day: '2026-12-08', take: [{ key: 'L1' }] }), grp({ day: '2026-12-09' })]),
      async () => { throw new DomainError('ib-run-closed-after') },
      { stopAfterFailure: true },
    )
    expect(result.days.map((d) => d.status)).toEqual(['refused', 'not-run'])
  })

  test('a body with no groups gives no days', async () => {
    expect(await pressDays(body([]), async () => counts(), { stopAfterFailure: true })).toEqual({ days: [], ask: null })
  })
})
