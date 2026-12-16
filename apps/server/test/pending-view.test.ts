import { describe, expect, test } from 'bun:test'
import {
  canonicalJson, groupKey, groupVersion, linesOf, shotOrdinals, undatedDayOf,
  type ViewGroup, type ViewItem, type ViewLine, type ViewSide, type ViewTag,
} from '../src/domain/pending-view'

const side = (key: string, over: Partial<ViewSide> = {}): ViewSide => ({
  key, side: 'buy', filledOn: '2026-12-08', orderPrice: null, orderType: null, shares: 1, orderedShares: null, price: 100_000n, fee: null,
  shot: null, badge: null, source: null, bucket: null, captureId: null, hasImage: false, imageKept: false, edited: false,
  tags: [], handOnly: null, disabled: null, notAlone: null, ...over,
})
const item = (key: string, over: Partial<ViewSide> = {}, orderKey: string | null = null, link: string | null = null): ViewItem => ({
  view: side(key, over), orderKey, link,
})
const mark: ViewTag = { t: 'mark', price: 100_000n, kind: 'same-day', on: null, shares: 1 }

const group = (lines: ViewLine[], over: Partial<Omit<ViewGroup, 'version'>> = {}): Omit<ViewGroup, 'version'> => ({
  key: groupKey('2026-12-08', 'buy'), runId: 1, day: '2026-12-08', side: 'buy', shots: [], lines, why: [], beforeCycle: false,
  assumed: null, replaced: [], unmatched: [], ...over,
})
const line = (left: ViewSide | null, right: ViewSide | null = null): ViewLine => ({ kind: right === null ? 'new' : 'differs', left, right, note: null })

describe('canonicalJson', () => {
  test('sorts keys and writes bigints as decimal strings', () => {
    expect(canonicalJson({ b: 1n, a: [{ d: 2, c: null }] })).toBe('{"a":[{"c":null,"d":2}],"b":"1"}')
  })
  test('drops undefined in objects and writes null in arrays', () => {
    expect(canonicalJson({ a: undefined, b: [undefined, 1] })).toBe('{"b":[null,1]}')
  })
})

describe('groupVersion', () => {
  test('is 16 lowercase hex and stable for equal groups', async () => {
    const a = group([line(side('L1', { price: 5n }))])
    const b = { ...a, lines: [{ note: null, right: null, left: { ...side('L1', { price: 5n }) }, kind: 'new' as const }] }
    const va = await groupVersion(a, 'vr')
    expect(va).toMatch(/^[0-9a-f]{16}$/)
    expect(await groupVersion(b, 'vr')).toBe(va)
    expect(await groupVersion({ ...a, version: 'ignored' } as Omit<ViewGroup, 'version'>, 'vr')).toBe(va)
  })

  test('changes with a figure, a kind, a mark, edited, handOnly, disabled, an IB label or an assumed outcome', async () => {
    const base = group([line(side('L1'))])
    const versions = new Set<string>([await groupVersion(base, 'ib')])
    const mutate = (over: Partial<ViewSide>, kind?: ViewLine['kind']) =>
      group([{ ...line({ ...side('L1'), ...over }), ...(kind ? { kind } : {}) }])
    const variants = [
      mutate({ shares: 2 }),
      mutate({ price: 100_001n }),
      mutate({}, 'update'),
      mutate({ tags: [mark] }),
      mutate({ edited: true }),
      mutate({ handOnly: 'marked' }),
      mutate({ disabled: 'after-today' }),
      mutate({ tags: [{ t: 'ib-label', label: 'as-expected', planShares: 4 }] }),
      mutate({ tags: [{ t: 'ib-label', label: 'differs', planShares: 4 }] }),
      mutate({ tags: [{ t: 'assumed', outcome: 'filled', type: 'loc', kind: 'buy', closeSays: 'at-close' }] }),
      mutate({ tags: [{ t: 'assumed', outcome: 'not-filled', type: 'loc', kind: 'buy', closeSays: 'at-close' }] }),
    ]
    for (const v of variants) versions.add(await groupVersion(v, 'ib'))
    expect(versions.size).toBe(variants.length + 1)
  })

  test('changes with the assumed head, a right side figure and notAlone', async () => {
    const head = { close: 100_000n, high: 110_000n, flag: null, notCountedYet: false, nothing: { handOnly: null, byNew: true } }
    const withRight = (right: Partial<ViewSide>, over: Partial<Omit<ViewGroup, 'version'>> = {}) =>
      group([line(side('L1'), side('R1', right))], { assumed: head, ...over })
    const base = withRight({})
    const variants = [
      { ...base, assumed: { ...head, flag: 'misfit' } },
      { ...base, assumed: { ...head, close: 100_001n } },
      withRight({ shares: 9 }),
      withRight({ price: 100_001n }),
      withRight({ fee: 39 }),
      withRight({ notAlone: 'not-last' }),
    ]
    const versions = new Set([await groupVersion(base, 'ib')])
    for (const v of variants) versions.add(await groupVersion(v, 'ib'))
    expect(versions.size).toBe(variants.length + 1)
  })

  test('ignores the image flags and the capture of every side in every strategy', async () => {
    const make = (over: Partial<ViewSide>) => group([line(side('L1', over), side('R1', over))])
    for (const strategy of ['mr', 'vr', 'ib'] as const) {
      const plain = await groupVersion(make({}), strategy)
      expect(await groupVersion(make({ imageKept: true }), strategy)).toBe(plain)
      expect(await groupVersion(make({ hasImage: true }), strategy)).toBe(plain)
      expect(await groupVersion(make({ captureId: 12 }), strategy)).toBe(plain)
    }
  })

  test("an MR group's version ignores bucket choices, needsBucket and matches-the-order", async () => {
    const plain = group([line(side('L1'))])
    const choosy = group([
      line(side('L1', {
        pick: { needsBucket: true, held: [{ index: 1, shares: 3, buyPrice: 100_000n, boughtOn: '2026-11-02', target: null, stop: null, matchesOrder: true }], mergeable: [], empty: [2] },
        tags: [{ t: 'needs-bucket' }, { t: 'matches-order' }, { t: 'merge-hint' }],
      })),
    ])
    expect(await groupVersion(choosy, 'mr')).toBe(await groupVersion(plain, 'mr'))
    expect(await groupVersion(choosy, 'vr')).not.toBe(await groupVersion(plain, 'vr'))
  })

  test("an MR group's version still follows the other tags", async () => {
    const plain = group([line(side('L1'))])
    const edited = group([line(side('L1', { tags: [{ t: 'edited' }] }))])
    expect(await groupVersion(edited, 'mr')).not.toBe(await groupVersion(plain, 'mr'))
  })
})

describe('linesOf', () => {
  test('greys both boxes of a same line', () => {
    const { lines } = linesOf('buy', [item('L1')], [item('R1')])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.kind).toBe('same')
    expect(lines[0]!.left!.disabled).toBe('same')
    expect(lines[0]!.right!.disabled).toBe('same')
  })

  test('keeps a reason a side already has on a same line', () => {
    const { lines } = linesOf('buy', [item('L1', { disabled: 'after-today' })], [item('R1')])
    expect(lines[0]!.left!.disabled).toBe('after-today')
    expect(lines[0]!.right!.disabled).toBe('same')
  })

  test('does not change the items it was given', () => {
    const l = item('L1')
    linesOf('buy', [l], [item('R1')])
    expect(l.view.disabled).toBeNull()
  })

  test('makes a marked new or differs row hand only, not a marked update row', () => {
    const marked = { tags: [mark] }
    const newLine = linesOf('buy', [item('L1', marked)], []).lines[0]!
    expect(newLine.kind).toBe('new')
    expect(newLine.left!.handOnly).toBe('marked')

    const differs = linesOf('buy', [item('L1', { ...marked, price: 100_000n }, 'a')], [item('R1', { price: 100_100n }, null)]).lines[0]!
    expect(differs.kind).toBe('differs')
    expect(differs.left!.handOnly).toBe('marked')

    const update = linesOf('buy', [item('L1', { ...marked, shares: 3 }, 'a')], [item('R1', { shares: 1 }, 'a')]).lines[0]!
    expect(update.kind).toBe('update')
    expect(update.left!.handOnly).toBeNull()
  })

  test('keeps a hand-only reason the row already has', () => {
    const { lines } = linesOf('buy', [item('L1', { tags: [mark], handOnly: 'undated' })], [])
    expect(lines[0]!.left!.handOnly).toBe('undated')
  })

  test('makes a crossed same-order row hand only', () => {
    // buys: L1 (order a) is the same order as R2 but sits above it; L2 (order b) is the same order as R1: pairing both would cross
    const left = [item('L1', { price: 200_000n }, 'a'), item('L2', { price: 100_000n, shares: 2 }, 'b')]
    const right = [item('R1', { price: 200_000n, shares: 5 }, 'b'), item('R2', { price: 100_000n, shares: 5 }, 'a')]
    const { lines } = linesOf('buy', left, right)
    expect(lines.map((l) => [l.kind, l.left?.key ?? null, l.left?.handOnly ?? null, l.right?.key ?? null])).toEqual([
      ['booked-only', null, null, 'R1'],
      ['update', 'L1', null, 'R2'],
      ['new', 'L2', 'crossed', null],
    ])
  })

  test("the owner's example (D11) as full rows: every kind, and the possible-duplicate 29.75 row is new and hand only", () => {
    const px = (usd: string) => BigInt(Math.round(Number(usd) * 10_000))
    const left = (key: string, order: string, shares: number, fill: string, over: Partial<ViewSide> = {}) =>
      item(key, { orderPrice: px(order), shares, price: px(fill), ...over }, `o${order}`)
    const right = (key: string, order: string | null, shares: number, fill: string, over: Partial<ViewSide> = {}) =>
      item(key, { orderPrice: order === null ? null : px(order), shares, price: px(fill), ...over }, order === null ? null : `o${order}`)
    const { lines } = linesOf('buy', [
      left('L1', '31.30', 18, '31.30'), left('L2', '30.50', 5, '30.50'), left('L3', '30.10', 3, '30.10'), left('L4', '29.90', 1, '29.90'),
      left('L5', '29.75', 2, '29.75', { tags: [mark] }),
    ], [
      right('R1', '31.32', 15, '31.32'), right('R2', null, 5, '31.05', { source: 'typed' }), right('R3', '30.90', 4, '30.90'),
      right('R4', '30.50', 5, '30.45'), right('R5', '29.90', 1, '29.90'),
    ])
    // decision 15: 31.30 and 31.32 are different known orders and never pair; the typed 31.05 fill (no order) takes the nearest row, 31.30
    expect(lines.map((l) => [l.kind, l.left?.key ?? null, l.right?.key ?? null])).toEqual([
      ['booked-only', null, 'R1'], ['differs', 'L1', 'R2'], ['booked-only', null, 'R3'],
      ['update', 'L2', 'R4'], ['new', 'L3', null], ['same', 'L4', 'R5'], ['new', 'L5', null],
    ])
    const l5 = lines.find((l) => l.left?.key === 'L5')!
    expect(l5.kind).toBe('new')
    expect(l5.left!.handOnly).toBe('marked')
    expect(lines.filter((l) => l.left?.handOnly != null).map((l) => l.left!.key)).toEqual(['L5'])
  })

  test('a fill a screenshot booked is hand only on a booked only line (decision 16); a typed or seed fill and the other kinds are not', () => {
    const rights = [
      item('R1', { price: 110_000n, source: 'screenshot' }, 'o1'), item('R2', { price: 105_000n, source: 'typed' }), item('R3', { price: 102_000n, source: null }, 'o3'),
      item('R4', { price: 100_000n, source: 'screenshot' }, 'o4'), item('R5', { price: 90_000n, source: 'screenshot', shares: 3 }, 'o5'),
    ]
    const left = [item('L4', { price: 100_000n }, 'o4'), item('L5', { price: 90_000n, shares: 2 }, 'o5')]
    const { lines } = linesOf('buy', left, rights)
    const handOf = (rightKey: string) => lines.find((l) => l.right?.key === rightKey)!
    expect(handOf('R1')).toMatchObject({ kind: 'booked-only', right: { handOnly: 'from-screenshot' } })
    expect(handOf('R2')).toMatchObject({ kind: 'booked-only', right: { handOnly: null } })
    expect(handOf('R3')).toMatchObject({ kind: 'booked-only', right: { handOnly: null } })
    expect(handOf('R4')).toMatchObject({ kind: 'same', right: { handOnly: null } })
    expect(handOf('R5')).toMatchObject({ kind: 'update', right: { handOnly: null } })
  })

  test('a screenshot fill on a differs line is hand only too; a typed one on a differs line, and an update or same line, are not (decision 16)', () => {
    const run = (right: ReturnType<typeof item>) => linesOf('buy', [item('L1', { price: 100_000n, shares: 3 })], [right]).lines[0]!
    expect(run(item('R1', { price: 99_000n, source: 'screenshot' }))).toMatchObject({ kind: 'differs', right: { handOnly: 'from-screenshot' } })
    expect(run(item('R1', { price: 99_000n, source: 'typed' }))).toMatchObject({ kind: 'differs', right: { handOnly: null } })
    expect(run(item('R1', { price: 100_000n, shares: 3, source: 'screenshot' }))).toMatchObject({ kind: 'same', right: { handOnly: null } })
    const update = linesOf('buy', [item('L1', { shares: 3 }, 'a')], [item('R1', { shares: 1, source: 'screenshot' }, 'a')]).lines[0]!
    expect(update).toMatchObject({ kind: 'update', right: { handOnly: null } })
  })

  test('an assumed-day fill keeps its own reason and an unpaired fill of source assumed stays tickable', () => {
    const { lines } = linesOf('buy', [], [item('R1', { source: 'assumed', handOnly: 'assumed-day-fill' }), item('R2', { price: 90_000n, source: 'assumed' })])
    expect(lines.map((l) => [l.right!.key, l.right!.handOnly])).toEqual([['R1', 'assumed-day-fill'], ['R2', null]])
  })

  describe('an explained mark (decision 14)', () => {
    const booked: ViewTag = { t: 'mark', price: 100_000n, kind: 'booked', on: '2026-12-08', shares: 2 }
    const explainsBooked = (m: Extract<ViewTag, { t: 'mark' }>, right: readonly ViewSide[]) => m.kind === 'booked' && right.some((f) => f.price === m.price)

    test('stays a note on a new row, which is no longer hand only', () => {
      const { lines } = linesOf('buy', [item('L1', { tags: [booked], shares: 2 })], [item('R1', { shares: 3, source: 'typed' })], undefined, explainsBooked)
      const l1 = lines.find((l) => l.left?.key === 'L1')!
      expect(l1.kind).toBe('differs')
      expect(l1.left!.tags).toEqual([{ ...booked, explained: true }])
      expect(l1.left!.handOnly).toBeNull()
    })

    test('a mark the right side does not explain, and a mark with no explains rule, stay hand only; the input tag is not changed', () => {
      const other: ViewTag = { t: 'mark', price: 90_000n, kind: 'booked', on: '2026-12-08', shares: 2 }
      const tags = [other]
      const a = linesOf('buy', [item('L1', { tags, shares: 2 })], [item('R1', { shares: 3, source: 'typed' })], undefined, explainsBooked).lines.find((l) => l.left !== null)!
      expect(a.left!.handOnly).toBe('marked')
      expect(a.left!.tags).toEqual([other])
      const b = linesOf('buy', [item('L1', { tags: [booked], shares: 2 })], [item('R1', { shares: 3, source: 'typed' })]).lines.find((l) => l.left !== null)!
      expect(b.left!.handOnly).toBe('marked')
      expect(tags).toEqual([other])
    })

    test('one unexplained mark among explained ones keeps the row hand only', () => {
      const none: ViewTag = { t: 'mark', price: 50_000n, kind: 'booked', on: '2026-12-08', shares: 2 }
      const row = linesOf('buy', [item('L1', { tags: [booked, none], shares: 2 })], [item('R1', { shares: 3, source: 'typed' })], undefined, explainsBooked).lines.find((l) => l.left !== null)!
      expect(row.left!.handOnly).toBe('marked')
      expect(row.left!.tags.map((t) => t.t === 'mark' && t.explained === true)).toEqual([true, false])
    })

    test('changes the version of the group', async () => {
      const make = (explains?: typeof explainsBooked) => linesOf('buy', [item('L1', { tags: [booked], shares: 2 })], [item('R1', { shares: 3, source: 'typed' })], undefined, explains).lines
      expect(await groupVersion(group(make(explainsBooked)), 'vr')).not.toBe(await groupVersion(group(make()), 'vr'))
    })
  })

  test('calls finish once per line after the rules', () => {
    const seen: { kind: string; disabled: string | null | undefined }[] = []
    const { lines } = linesOf('buy', [item('L1'), item('L2', { price: 90_000n })], [item('R1')], (l) => {
      seen.push({ kind: l.kind, disabled: l.left?.disabled })
    })
    expect(seen).toHaveLength(lines.length)
    expect(seen.find((s) => s.kind === 'same')!.disabled).toBe('same')
  })

  test('leaves an item with no price unpaired, a new line after its side priced lines (PF9)', () => {
    const left = [item('A0', { price: null, badge: 'assumed' }), item('A1', { price: 50_000n }), item('A2', { price: 150_000n })]
    const right = [item('R1', { price: 50_000n })]
    const { lines } = linesOf('buy', left, right)
    expect(lines.map((l) => [l.kind, l.left?.key ?? null, l.right?.key ?? null])).toEqual([
      ['new', 'A2', null],
      ['same', 'A1', 'R1'],
      ['new', 'A0', null],
    ])
    expect(lines[2]!.note).toBeNull()
  })

  test('a lone unpriced item and no right side gives one new line', () => {
    const { lines, why } = linesOf('sell', [item('A0', { price: null, side: 'sell' })], [])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.kind).toBe('new')
    expect(why).toEqual([])
  })
})

describe('undatedDayOf', () => {
  test("puts an undated row on the one day of its screenshot's dated rows", () => {
    const of = undatedDayOf([
      { captureId: 7, dated: true, day: '2026-12-08' },
      { captureId: 7, dated: true, day: '2026-12-08' },
      { captureId: 7, dated: false, day: '2026-12-10' },
    ])
    expect(of(7)).toBe('2026-12-08')
  })

  test('answers null when the dated rows of the screenshot carry two days', () => {
    const of = undatedDayOf([
      { captureId: 7, dated: true, day: '2026-12-08' },
      { captureId: 7, dated: true, day: '2026-12-09' },
    ])
    expect(of(7)).toBeNull()
  })

  test('answers null when the screenshot has no dated row', () => {
    const of = undatedDayOf([{ captureId: 7, dated: false, day: '2026-12-10' }])
    expect(of(7)).toBeNull()
    expect(of(99)).toBeNull()
  })
})

describe('shotOrdinals', () => {
  test('follow capture id within the group', () => {
    expect(shotOrdinals([12, 9, 12, 30])).toEqual(new Map([[9, 1], [12, 2], [30, 3]]))
  })
})

describe('groupKey', () => {
  test('is day:side, or the day for IB', () => {
    expect(groupKey('2026-12-08', 'buy')).toBe('2026-12-08:buy')
    expect(groupKey('2026-12-08', null)).toBe('2026-12-08')
  })
})
