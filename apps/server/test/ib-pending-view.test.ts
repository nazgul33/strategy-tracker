import { describe, expect, test } from 'bun:test'
import type { ViewGroup, ViewLine } from '../src/domain/pending-view'
import { assumedDayOf, assumedHead, assumedItems } from '../src/domain/ib/pending-view-assumed'
import type { IbAssumedDay, IbAssumedDayRow as AssumedBookRow } from '../src/domain/ib/assumed'
import { ibPendingView, ibViewGroups } from '../src/domain/ib/pending-view'
import { orderDay } from '../src/domain/ib/order-day'
import { openedParts } from '../src/domain/ib/read-open'
import { createRun } from './http-fakes'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { confirmSetup, threeDays, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const groups = async (t: ConfirmSetup, days?: readonly string[]): Promise<ViewGroup[]> =>
  ibViewGroups(t.run, t.deps, await t.partsAt(WED), days)
const pair = (l: ViewLine) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]
const leftOf = (g: ViewGroup, id: number) => g.lines.find((l) => l.left?.key === `L${id}`)!.left!
const rightOf = (g: ViewGroup, id: number) => g.lines.find((l) => l.right?.key === `R${id}`)!.right!

describe('a day with screenshot rows', () => {
  test('one group per day with buy lines first, then sell lines, each line with its side', async () => {
    const t = await threeDays()
    const sell = await t.pending({ side: 'sell', shares: 25, price: 331_000n, orderPrice: 331_000n })
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const early = await t.pending({ filledOn: A_NEXT, captureId: 9 })
    const gs = await groups(t)
    expect(gs.map((g) => [g.key, g.day, g.side, g.runId])).toEqual([[A_DAY, A_DAY, null, t.runId], [A_NEXT, A_NEXT, null, t.runId]])
    expect(gs[0]!.lines.map((l) => [(l.left ?? l.right)!.side, l.left?.key])).toEqual([['buy', `L${buy}`], ['sell', `L${sell}`]])
    expect(gs[1]!.lines[0]!.left!.key).toBe(`L${early}`)
    for (const g of gs) expect(g.version).toMatch(/^[0-9a-f]{16}$/)
    expect((await groups(t, [A_NEXT])).map((g) => g.key)).toEqual([A_NEXT])
    expect(gs[0]!.assumed).toBeNull()
    expect(gs[0]!.shots).toEqual([{ ordinal: 1, captureId: 7, rows: 2 }])
  })

  test('a buy row never pairs with a sell fill', async () => {
    const t = await threeDays()
    const row = await t.pending({ shares: 10, price: 310_200n })
    const sold = await t.fill('sell', 10, 310_200n, A_DAY)
    const [g] = await groups(t, [A_DAY])
    expect(g!.lines.map(pair)).toEqual([['new', `L${row}`, null], ['booked-only', null, `R${sold}`]])
    expect(g!.lines.map((l) => (l.left ?? l.right)!.side)).toEqual(['buy', 'sell'])
  })

  test('the right side holds every fill of the run on the day, and no other', async () => {
    const t = await threeDays()
    await t.pending({ shares: 12, price: 310_200n })
    const typed = await t.fill('buy', 3, 300_000n, A_DAY)
    await t.fill('buy', 3, 300_000n, A_NEXT)
    const [g] = await groups(t, [A_DAY])
    const rights = g!.lines.flatMap((l) => (l.right === null ? [] : [l.right]))
    expect(rights.map((r) => [r.key, r.source, r.disabled])).toEqual([[`R${typed}`, 'typed', null]])
  })

  test('labels become tags (as expected, differs with the plan\'s shares, not expected) and books-as; grownFrom is a tag', async () => {
    const t = await threeDays()
    const exact = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const differs = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n })
    const loose = await t.pending({ shares: 5, price: 310_000n, captureId: 9 })
    const [g] = await groups(t, [A_DAY])
    expect(leftOf(g!, exact).tags).toContainEqual({ t: 'ib-label', label: 'as-expected', planShares: null })
    expect(leftOf(g!, exact).tags).toContainEqual({ t: 'books-as', kind: 'main' })
    expect(leftOf(g!, differs).tags).toContainEqual({ t: 'ib-label', label: 'differs', planShares: 12 })
    expect(leftOf(g!, differs).tags).toContainEqual({ t: 'books-as', kind: 'average' })
    expect(leftOf(g!, loose).tags).toContainEqual({ t: 'ib-label', label: 'not-expected', planShares: null })
    expect(leftOf(g!, loose).tags).toContainEqual({ t: 'books-as', kind: null })

    const grown = await threeDays()
    await grown.f.repos.ibFillRepo.insert({
      runId: grown.runId, side: 'buy', shares: 4, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice: 314_000n,
    })
    const row = await grown.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n })
    const [gg] = await groups(grown, [A_DAY])
    expect(leftOf(gg!, row).tags.filter((x) => x.t === 'grown' || x.t === 'mark')).toEqual([
      { t: 'grown', from: 4 }, { t: 'mark', price: 310_200n, kind: null, on: null, shares: null },
    ])
  })

  test('orderKey is the known order price above 0: rows and fills of one order price pair as the same order', async () => {
    const t = await threeDays()
    const row = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const bare = await t.pending({ shares: 3, price: 300_000n, orderPrice: null, captureId: 9 })
    const booked = await t.f.repos.ibFillRepo.insert({
      runId: t.runId, side: 'buy', shares: 4, price: 311_000n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice: 314_000n,
    })
    const [g] = await groups(t, [A_DAY])
    expect(g!.lines.map(pair)).toEqual(expect.arrayContaining([['update', `L${row}`, `R${booked}`], ['new', `L${bare}`, null]]))
    expect(leftOf(g!, row).orderPrice).toBe(314_000n)
    expect(rightOf(g!, booked)).toMatchObject({ orderPrice: 314_000n, source: 'screenshot' })
  })

  test('an undated row sits on its screenshot\'s day with the undated tag and is hand only; when the dated rows span two days it stays', async () => {
    const t = await threeDays()
    await t.pending({ captureId: 7, filledOn: A_DAY })
    const undated = await t.pending({ captureId: 7, filledOn: A_NEXT, dateRead: false, shares: 2, price: 300_000n })
    const gs = await groups(t)
    // The undated row left its stored day (12-08, an assumed day with nothing filled, still a group of its own).
    expect(gs.map((g) => [g.key, g.assumed === null])).toEqual([[A_DAY, true], [A_NEXT, false]])
    expect(leftOf(gs[0]!, undated).tags).toContainEqual({ t: 'undated', day: A_DAY, shot: 1, placed: true })
    expect(leftOf(gs[0]!, undated).handOnly).toBe('undated')

    const u = await threeDays()
    await u.pending({ captureId: 7, filledOn: '2026-12-04' })
    await u.pending({ captureId: 7, filledOn: A_DAY })
    const stays = await u.pending({ captureId: 7, filledOn: A_NEXT, dateRead: false })
    const us = await groups(u)
    expect(us.map((g) => [g.key, g.assumed === null])).toEqual([['2026-12-04', true], [A_DAY, true], [A_NEXT, true]])
    expect(leftOf(us[2]!, stays).tags).toContainEqual({ t: 'undated', day: A_NEXT, shot: 1, placed: false })
    expect(leftOf(us[2]!, stays).handOnly).toBe('undated')
  })

  test('a placed undated row is greyed by the group\'s day, not by its stored day', async () => {
    const t = await threeDays()
    await t.pending({ captureId: 7, filledOn: A_DAY })
    // Stored on 12-10, after today (12-09), but shown on 12-07: not after-today.
    const placed = await t.pending({ captureId: 7, filledOn: '2026-12-10', dateRead: false })
    const [g] = await groups(t, [A_DAY])
    expect(leftOf(g!, placed)).toMatchObject({ handOnly: 'undated', disabled: null })
    // Stored on 12-08, shown on 12-10: after-today by the group's day.
    const late = await threeDays()
    await late.pending({ captureId: 7, filledOn: '2026-12-10' })
    const moved = await late.pending({ captureId: 7, filledOn: A_NEXT, dateRead: false })
    const lg = (await groups(late, ['2026-12-10']))[0]!
    expect(leftOf(lg, moved).disabled).toBe('after-today')
    // A row that stays on its stored day is greyed by it.
    const stays = await threeDays()
    await stays.pending({ captureId: 7, filledOn: '2026-12-04' })
    await stays.pending({ captureId: 7, filledOn: A_DAY })
    const far = await stays.pending({ captureId: 7, filledOn: '2026-12-10', dateRead: false })
    expect(leftOf((await groups(stays, ['2026-12-10']))[0]!, far).disabled).toBe('after-today')
  })

  test('a placed undated row is cycle-closed by the group\'s day', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    await t.pending({ shares: 2, price: 300_000n, filledOn: '2026-12-02', captureId: 9 })
    // Stored in the open cycle (12-07), placed on 12-02 of the ended one.
    const placed = await t.pending({ shares: 2, price: 300_000n, filledOn: A_DAY, captureId: 9, dateRead: false })
    const parts = await openedParts(t.run, t.f.repos, orderDay(t.deps.now))
    expect(parts.cycles).toHaveLength(2)
    const byDay = new Map((await ibViewGroups(t.run, t.deps, parts)).map((g) => [g.day, g]))
    expect(leftOf(byDay.get('2026-12-02')!, placed)).toMatchObject({ handOnly: 'undated', disabled: 'cycle-closed' })
    expect(byDay.has(A_DAY)).toBe(false)
  })

  test('a row dated after today is greyed after-today', async () => {
    const t = await threeDays()
    const future = await t.pending({ filledOn: '2026-12-10' })
    const gs = await groups(t)
    expect(gs.at(-1)!.lines[0]!.left).toMatchObject({ key: `L${future}`, disabled: 'after-today' })
  })

  test('a row dated in an ended cycle and a fill of an ended cycle are greyed cycle-closed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    const sold = await t.fill('sell', 10, 320_000n, '2026-12-02')
    const old = await t.pending({ shares: 2, price: 300_000n, filledOn: '2026-12-02', captureId: 9 })
    const fresh = await t.pending({ shares: 2, price: 300_000n, filledOn: A_DAY, captureId: 9 })
    expect((await openedParts(t.run, t.f.repos, orderDay(t.deps.now))).cycles).toHaveLength(2)
    const bought = await t.fill('buy', 1, 300_000n, A_DAY)
    const parts = await openedParts(t.run, t.f.repos, orderDay(t.deps.now))
    const byDay = new Map((await ibViewGroups(t.run, t.deps, parts)).map((g) => [g.day, g]))
    expect(leftOf(byDay.get('2026-12-02')!, old).disabled).toBe('cycle-closed')
    expect(rightOf(byDay.get('2026-12-02')!, sold).disabled).toBe('cycle-closed')
    expect(leftOf(byDay.get(A_DAY)!, fresh).disabled).toBeNull()
    expect(rightOf(byDay.get(A_DAY)!, bought).disabled).toBeNull()
  })
})

describe('assumed days', () => {
  test('an assumed day with no rows lists every order of its book with badge assumed, the close\'s note, and the close and high in the head', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 318_000n)
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.key).toBe(A_DAY)
    expect(g.side).toBeNull()
    expect(g.assumed).toEqual({ close: 310_200n, high: 318_000n, flag: null, notCountedYet: false, nothing: { handOnly: null, byNew: false } })
    const lefts = g.lines.map((l) => l.left!)
    expect(lefts.map((s) => [s.key, s.side, s.badge, s.source])).toEqual([
      ['A0', 'buy', 'assumed', 'assumed'], ['A1', 'buy', 'assumed', 'assumed'], ['A2', 'sell', 'assumed', 'assumed'], ['A3', 'sell', 'assumed', 'assumed'],
    ])
    expect(g.lines.every((l) => l.kind === 'new' && l.right === null)).toBe(true)
    expect(lefts[0]).toMatchObject({ price: 310_200n, orderPrice: 314_000n, orderType: 'loc', shares: 12, fee: expect.any(Number), handOnly: null, disabled: null })
    expect(lefts[0]!.tags).toEqual([{ t: 'assumed', outcome: 'filled', type: 'loc', kind: 'main', closeSays: 'close-le-limit' }])
    expect(lefts[1]).toMatchObject({ price: 305_500n, handOnly: 'not-judged' })
    expect(lefts[1]!.tags).toEqual([{ t: 'assumed', outcome: 'not-filled', type: 'loc', kind: 'average', closeSays: null }])
    expect(lefts[3]!.tags).toEqual([{ t: 'assumed', outcome: 'uncertain', type: 'limit', kind: 'take-profit', closeSays: 'high-lt-limit' }])
    expect(g.replaced).toEqual([])
    expect(g.unmatched).toEqual([])
  })

  test('the close says at-close for a filled MOC, priced at the close', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 25)])
    await t.close(A_DAY, 320_000n)
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.lines[0]!.left).toMatchObject({ key: 'A0', price: 320_000n, orderPrice: null, orderType: 'moc', handOnly: null })
    expect(g.lines[0]!.left!.tags).toEqual([{ t: 'assumed', outcome: 'filled', type: 'moc', kind: 'quarter', closeSays: 'at-close' }])
  })

  test('a limit sell says high-lt-limit only when a stored high is under its price', async () => {
    const t = await threeDays()
    const tp = async () => (await groups(t, [A_DAY]))[0]!.lines.map((l) => l.left!).find((s) => s.key === 'A3')!.tags[0]
    // No high stored: nothing is known of the high.
    expect(await tp()).toMatchObject({ outcome: 'uncertain', closeSays: null })
    await t.close(A_DAY, 310_200n, 318_000n)
    expect(await tp()).toMatchObject({ outcome: 'uncertain', closeSays: 'high-lt-limit' })
    await t.close(A_DAY, 310_200n, 365_000n)
    expect(await tp()).toMatchObject({ outcome: 'filled', closeSays: null })
  })

  test('a flagged day shows its flag; its orders and Nothing filled are hand only', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    // 12-07 has no stored close: the day is flagged `no-close`.
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.assumed).toMatchObject({ close: null, flag: 'no-close', notCountedYet: false, nothing: { handOnly: 'not-judged', byNew: false } })
    expect(g.lines.length).toBe(4)
    expect(g.lines.every((l) => l.left!.handOnly === 'not-judged')).toBe(true)
  })

  test('an order whose outcome is not filled is hand only (not-judged)', async () => {
    const t = await threeDays()
    // A stored high under the take-profit: the close judges every order of the day.
    await t.close(A_DAY, 310_200n, 318_000n)
    const g = (await groups(t, [A_DAY]))[0]!
    const byKey = new Map(g.lines.map((l) => [l.left!.key, l.left!]))
    expect(byKey.get('A0')!.handOnly).toBeNull()
    for (const k of ['A1', 'A2', 'A3']) expect(byKey.get(k)!.handOnly).toBe('not-judged')
  })

  describe('an order is hand only unless the close judges the whole day', () => {
    const tpOrder = order('sell', 'limit', 'take-profit', 362_000n, 75)
    const row = (outcome: AssumedBookRow['outcome'], o: ReturnType<typeof order>, fillPrice: bigint | null = null, highReached = false): AssumedBookRow =>
      ({ order: o, outcome, fillPrice, feeCents: null, place: null, seen: null, highReached })
    const dayOf = (book: AssumedBookRow[], over: Partial<IbAssumedDay> = {}): IbAssumedDay =>
      ({ date: A_NEXT, close: 320_000n, high: 365_000n, flag: null, rows: [], fills: [], open: false, book, ...over })
    const handOf = (d: IbAssumedDay) => assumedItems(d).map((i) => [i.view.key, i.view.handOnly])

    test('a filled MOC beside an uncertain take-profit the high reached: every order is hand only', () => {
      const moc = order('sell', 'moc', 'quarter', null, 25)
      expect(handOf(dayOf([row('filled', moc, 320_000n), row('uncertain', tpOrder, null, true)]))).toEqual([['A0', 'not-judged'], ['A1', 'not-judged']])
      // No high stored: the close does not say the take-profit was not filled either.
      expect(handOf(dayOf([row('filled', moc, 320_000n), row('uncertain', tpOrder)], { high: null }))).toEqual([['A0', 'not-judged'], ['A1', 'not-judged']])
    })

    test('a filled order with no fill price judges nothing', () => {
      const moc = order('sell', 'moc', 'quarter', null, 25)
      expect(handOf(dayOf([row('filled', moc, null)]))).toEqual([['A0', 'not-judged']])
      expect(handOf(dayOf([row('filled', moc, 320_000n)]))).toEqual([['A0', null]])
    })

    test('an unflagged day with a stored close but no stored high leaves its uncertain take-profit open: the filled order is hand only', async () => {
      const t = await confirmSetup()
      await t.fill('buy', 100, 315_000n, A_START)
      await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 25), tpOrder])
      await t.close(A_DAY, 320_000n)
      const g = (await groups(t, [A_DAY]))[0]!
      expect(g.assumed).toMatchObject({ flag: null, nothing: { handOnly: null } })
      expect(g.lines.map((l) => [l.left!.key, l.left!.handOnly])).toEqual([['A0', 'not-judged'], ['A1', 'not-judged']])
    })

    test('the day not counted yet: every order is hand only', async () => {
      const t = await confirmSetup()
      await t.fill('buy', 100, 315_000n, A_START)
      await t.sent(A_DAY, DAY_ORDERS)
      await t.close(A_DAY, 310_200n, 318_000n)
      await t.sent(A_NEXT, [order('buy', 'moc', 'main', null, 5), order('buy', 'loc', 'average', 305_500n, 12)])
      const g = (await groups(t, [A_NEXT]))[0]!
      expect(g.assumed).toMatchObject({ notCountedYet: true })
      expect(g.lines.map((l) => [l.left!.key, l.left!.handOnly])).toEqual([['A1', 'not-judged'], ['A0', 'not-judged']])
    })

    test('two filled LOCs and a take-profit the high says was not filled: the LOCs are tickable by New, the take-profit is hand only', async () => {
      const t = await confirmSetup()
      await t.fill('buy', 100, 315_000n, A_START)
      await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 305_500n, 12), tpOrder])
      await t.close(A_DAY, 300_000n, 330_000n)
      const g = (await groups(t, [A_DAY]))[0]!
      const sides = g.lines.map((l) => l.left!)
      expect(sides.map((s) => [s.key, s.handOnly])).toEqual([['A0', null], ['A1', null], ['A2', 'not-judged']])
      expect(sides.map((s) => s.tags[0])).toMatchObject([{ outcome: 'filled' }, { outcome: 'filled' }, { outcome: 'uncertain', closeSays: 'high-lt-limit' }])
    })
  })

  test('the version covers the hand-only state of an order', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 318_000n)
    const judged = (await groups(t, [A_DAY]))[0]!
    expect(judged.lines[0]!.left!.handOnly).toBeNull()
    const bare = await threeDays()
    const open = (await groups(bare, [A_DAY]))[0]!
    expect(open.lines[0]!.left!.handOnly).toBe('not-judged')
    expect(open.version).not.toBe(judged.version)
  })

  test('Nothing filled is ticked by New on an unflagged day whose close says nothing filled', async () => {
    const t = await threeDays()
    const [first, second] = await groups(t)
    expect(first!.key).toBe(A_DAY)
    expect(first!.assumed!.nothing).toEqual({ handOnly: null, byNew: false })
    expect(second!.key).toBe(A_NEXT)
    // The take-profit stays uncertain with no stored high: the close does not say it was not filled.
    expect(second!.assumed).toMatchObject({ close: 320_000n, flag: null, nothing: { handOnly: null, byNew: false } })
    // A stored high under every limit says it: all four orders are not filled or uncertain under the high.
    await t.close(A_NEXT, 320_000n, 330_000n)
    const [, again] = await groups(t)
    expect(again!.assumed!.nothing).toEqual({ handOnly: null, byNew: true })
  })

  test('Nothing filled is not ticked by New when the high reached an uncertain limit, or when a take-profit fill is booked', async () => {
    const head = (book: AssumedBookRow[], high: bigint | null = 330_000n) =>
      assumedHead({ date: A_NEXT, close: 320_000n, high, flag: null, rows: [], fills: [], open: false, book }, null).nothing
    const tp = order('sell', 'limit', 'take-profit', 362_000n, 75)
    const row = (outcome: AssumedBookRow['outcome'], o = tp, highReached = false): AssumedBookRow =>
      ({ order: o, outcome, fillPrice: null, feeCents: null, place: null, seen: null, highReached })
    const loc = order('buy', 'loc', 'main', 300_000n, 5)
    expect(head([row('not-filled', loc), row('not-placed', loc), row('uncertain')])).toEqual({ handOnly: null, byNew: true })
    // The candles left it uncertain while the high reached the limit.
    expect(head([row('not-filled', loc), row('uncertain', tp, true)], 365_000n)).toEqual({ handOnly: null, byNew: false })
    // No high stored.
    expect(head([row('uncertain')], null)).toEqual({ handOnly: null, byNew: false })
    // An uncertain order that is no limit sell says nothing of the high.
    expect(head([row('uncertain', loc)])).toEqual({ handOnly: null, byNew: false })
    expect(head([row('filled', loc)])).toEqual({ handOnly: null, byNew: false })
    expect(head([row('booked')])).toEqual({ handOnly: null, byNew: false })
  })

  test('a booked take-profit fill on the day gives byNew false', async () => {
    const t = await threeDays()
    await t.close(A_NEXT, 320_000n, 330_000n)
    await t.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
    const g = (await groups(t, [A_NEXT]))[0]!
    expect(g.assumed!.nothing).toEqual({ handOnly: null, byNew: false })
  })

  test('the day not counted yet is an assumed group; its MOC with no close is greyed no-fill-price', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n)
    await t.sent(A_NEXT, [order('buy', 'moc', 'main', null, 5), order('buy', 'loc', 'average', 305_500n, 12)])
    const g = (await groups(t, [A_NEXT]))[0]!
    expect(g.assumed).toEqual({ close: null, high: null, flag: null, notCountedYet: true, nothing: { handOnly: null, byNew: false } })
    const moc = g.lines.map((l) => l.left!).find((s) => s.key === 'A0')!
    expect(moc).toMatchObject({ price: null, orderPrice: null, disabled: 'no-fill-price' })
    // A priced order comes first, the unpriced one last.
    expect(g.lines.map((l) => l.left!.key)).toEqual(['A1', 'A0'])
  })

  test('an assumed day once settled has no group', async () => {
    const t = await threeDays()
    expect((await groups(t)).map((g) => g.key)).toEqual([A_DAY, A_NEXT])
    await t.mark(A_DAY)
    await t.mark(A_NEXT)
    expect(await groups(t)).toEqual([])
  })

  test('assumedDayOf names the open day, the day before the order day and the day not counted yet, and no settled day', async () => {
    const t = await threeDays()
    const parts = await t.partsAt(WED)
    expect(assumedDayOf(parts, A_DAY)!.date).toBe(A_DAY)
    expect(assumedDayOf(parts, A_NEXT)!.date).toBe(A_NEXT)
    expect(assumedDayOf(parts, '2026-12-04')).toBeNull()
    await t.mark(A_DAY)
    expect(assumedDayOf(await t.partsAt(WED), A_DAY)).toBeNull()
  })

  test('the version covers the flag, the close and each order\'s outcome and fill price', async () => {
    const t = await threeDays()
    const version = async () => (await groups(t, [A_DAY]))[0]!.version
    const base = await version()
    expect(await version()).toBe(base)
    await t.close(A_DAY, 310_300n)
    const fillPriceMoved = await version()
    expect(fillPriceMoved).not.toBe(base)
    await t.close(A_DAY, 310_300n, 365_000n)
    const outcomeMoved = await version()
    expect(outcomeMoved).not.toBe(fillPriceMoved)
    const flagged = await confirmSetup()
    await flagged.fill('buy', 100, 315_000n, A_START)
    await flagged.sent(A_DAY, DAY_ORDERS)
    await flagged.sent(A_NEXT, DAY_ORDERS)
    await flagged.close(A_NEXT, 320_000n)
    const noClose = (await groups(flagged, [A_DAY]))[0]!.version
    await flagged.close(A_DAY, 310_200n)
    expect((await groups(flagged, [A_DAY]))[0]!.version).not.toBe(noClose)
  })
})

describe('an assumed order is a plan, not a fill', () => {
  test('an assumed order never pairs with a booked fill: its line is new and the fill is booked only, each side in price order', async () => {
    const t = await threeDays()
    // A booked take-profit fill does not settle the day: the day stays assumed beside the fills.
    const high = await t.fill('buy', 1, 400_000n, A_DAY, 'take-profit')
    // The assumed main buy and the booked fill have one price and one share count: still no pair.
    const twin = await t.fill('buy', 12, 310_200n, A_DAY, 'take-profit')
    const sold = await t.fill('sell', 3, 320_000n, A_DAY, 'take-profit')
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.assumed).not.toBeNull()
    expect(g.lines.every((l) => l.kind === 'new' || l.kind === 'booked-only')).toBe(true)
    // The booked take-profit stands in for the take-profit order: A3 is not offered, its fill is the line.
    expect(g.lines.map(pair)).toEqual([
      ['booked-only', null, `R${high}`],
      ['new', 'A0', null],
      ['booked-only', null, `R${twin}`],
      ['new', 'A1', null],
      ['booked-only', null, `R${sold}`],
      ['new', 'A2', null],
    ])
    expect(g.lines.map((l) => (l.left ?? l.right)!.side)).toEqual(['buy', 'buy', 'buy', 'buy', 'sell', 'sell'])
    expect(rightOf(g, twin)).toMatchObject({ source: 'typed', badge: null })
  })

  test('a booked fill of an assumed day is hand only (assumed-day-fill): no button deletes it; a fill beside screenshot rows is not', async () => {
    const t = await threeDays()
    const tp = await t.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
    const g = (await groups(t, [A_NEXT]))[0]!
    expect(g.assumed).not.toBeNull()
    const rights = g.lines.filter((l) => l.right !== null).map((l) => [l.kind, l.right!.key, l.right!.handOnly, l.right!.disabled])
    expect(rights).toEqual([['booked-only', `R${tp}`, 'assumed-day-fill', null]])
    // A day with waiting rows is a screenshot day: its fills are paired, and an unpaired one is not hand only.
    await t.pending({ filledOn: A_NEXT, side: 'sell', shares: 5, price: 330_000n, orderPrice: 331_000n })
    const shot = (await groups(t, [A_NEXT]))[0]!
    expect(shot.assumed).toBeNull()
    expect(rightOf(shot, tp).handOnly).toBeNull()
  })

  test('a fill a screenshot booked is hand only on a booked only line; a typed fill, a paired fill and an assumed-source fill beside rows are not (decision 16)', async () => {
    const t = await threeDays()
    const row = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const insert = (over: Partial<Parameters<typeof t.f.repos.ibFillRepo.insert>[0]>) =>
      t.f.repos.ibFillRepo.insert({ runId: t.runId, side: 'buy', shares: 4, price: 311_000n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice: 314_000n, ...over })
    const paired = await insert({})
    const shot = await insert({ price: 305_500n, orderPrice: 305_500n, orderKind: 'average' })
    const typed = await insert({ price: 300_000n, source: 'manual', orderKind: null, orderPrice: null })
    const assumedFill = await insert({ price: 295_000n, source: 'assumed', orderKind: null, orderPrice: null })
    const [g] = await groups(t, [A_DAY])
    expect(g!.lines.find((l) => l.left?.key === `L${row}`)!.right?.key).toBe(`R${paired}`)
    expect(g!.lines.map((l) => [l.kind, l.right?.key ?? null, l.right?.handOnly ?? null])).toEqual(expect.arrayContaining([
      ['update', `R${paired}`, null], ['booked-only', `R${shot}`, 'from-screenshot'], ['booked-only', `R${typed}`, null], ['booked-only', `R${assumedFill}`, null],
    ]))
  })

  test("a mark whose price is the price of a booked fill of the day and side with the row's shares is explained: its row is not hand only (decision 14)", async () => {
    const t = await threeDays()
    for (const price of [310_700n, 309_500n, 308_500n]) await t.fill('buy', 12, price, A_DAY)
    // the day booked as one total: 24 shares, more than either row: the rows it marks stay hand only
    await t.fill('buy', 24, 306_000n, A_DAY)
    const marked = async (dupPrice: bigint, price: bigint) => t.pending({ shares: 12, price, orderPrice: price + 3_800n, dupPrice })
    const rows = [await marked(310_700n, 310_200n), await marked(309_500n, 309_000n), await marked(308_500n, 308_000n), await marked(280_000n, 307_000n), await marked(306_000n, 306_500n)]
    const [g] = await groups(t, [A_DAY])
    const explained = (id: number) => leftOf(g!, id).tags.some((x) => x.t === 'mark' && x.explained === true)
    expect(rows.slice(0, 3).map((id) => [leftOf(g!, id).handOnly, explained(id)])).toEqual([[null, true], [null, true], [null, true]])
    expect(rows.slice(3).map((id) => [leftOf(g!, id).handOnly, explained(id)])).toEqual([['marked', false], ['marked', false]])
    expect(leftOf(g!, rows[3]!).tags).toContainEqual({ t: 'mark', price: 280_000n, kind: null, on: null, shares: null })
  })

  test('a fill a screenshot booked does not explain a mark, even at the mark\'s price and the row\'s shares; a typed fill does (decision 14)', async () => {
    const t = await threeDays()
    await t.f.repos.ibFillRepo.insert({ runId: t.runId, side: 'buy', shares: 12, price: 310_700n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice: 314_500n })
    await t.fill('buy', 12, 309_500n, A_DAY)
    const reread = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_700n })
    const typed = await t.pending({ shares: 12, price: 309_000n, orderPrice: 313_000n, dupPrice: 309_500n })
    const [g] = await groups(t, [A_DAY])
    expect([reread, typed].map((id) => [leftOf(g!, id).handOnly, leftOf(g!, id).tags.some((x) => x.t === 'mark' && x.explained === true)])).toEqual([['marked', false], [null, true]])
  })
})

describe('a day with screenshot rows that is an assumed day', () => {
  test('lists its assumed orders under replaced, with no boxes; unmatched names the assumed-filled orders no row names', async () => {
    const t = await threeDays()
    await t.pending({ side: 'sell', shares: 5, price: 330_000n, orderPrice: 331_000n })
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.assumed).toBeNull()
    expect(g.replaced).toEqual([
      { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, filled: true },
      { side: 'buy', type: 'loc', kind: 'average', price: 305_500n, shares: 12, filled: false },
      { side: 'sell', type: 'loc', kind: 'quarter', price: 331_000n, shares: 25, filled: false },
      { side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 75, filled: false },
    ])
    expect(g.unmatched).toEqual([{ side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, filled: true }])
    expect(g.lines.every((l) => l.left === null || l.left.source === 'screenshot')).toBe(true)
  })

  test('a row that names the filled order leaves unmatched empty; a take-profit row alone does not settle the day', async () => {
    const t = await threeDays()
    await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    expect((await groups(t, [A_DAY]))[0]!.unmatched).toEqual([])

    const tp = await threeDays()
    await tp.close(A_DAY, 310_200n, 365_000n)
    await tp.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const g = (await groups(tp, [A_DAY]))[0]!
    expect(g.unmatched).toEqual([])
    expect(g.replaced.map((r) => [r.kind, r.filled])).toEqual([['main', true], ['average', false], ['quarter', false], ['take-profit', true]])
  })

  test('a flagged day has no unmatched', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    await t.pending({ shares: 3, price: 300_000n })
    const g = (await groups(t, [A_DAY]))[0]!
    expect(g.assumed).toBeNull()
    expect(g.replaced).toHaveLength(4)
    expect(g.unmatched).toEqual([])
  })
})

describe('GET /api/ib/runs/:id/pending/view', () => {
  test('answers { today, groups } with prices as strings; 404 for another strategy\'s run', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const row = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const res = await s.req('GET', `/api/ib/runs/${s.runId}/pending/view`)
    expect(res.status).toBe(200)
    expect(res.body.today).toBe(WED)
    expect(res.body.groups).toHaveLength(1)
    const g = res.body.groups[0]
    expect([g.key, g.day, g.side, g.runId]).toEqual([A_DAY, A_DAY, null, s.runId])
    expect(g.lines[0].left).toMatchObject({ key: `L${row}`, price: '310200', orderPrice: '314000' })
    expect(g.replaced.map((r: { price: string }) => r.price)).toEqual(['314000', '305500', '331000', '362000'])

    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    const vr = await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })
    const notFound = { status: 404, body: { error: 'not found' } }
    for (const id of [mr, vr.body.id, 'abc', 999_999]) expect(await s.req('GET', `/api/ib/runs/${id}/pending/view`)).toEqual(notFound)
  })

  test('ibPendingView answers the same groups as ibViewGroups', async () => {
    const t = await threeDays()
    const parts = await t.partsAt(WED)
    const answer = await ibPendingView(t.run, t.deps, parts)
    expect(answer.today).toBe(WED)
    expect(answer.groups).toEqual(await ibViewGroups(t.run, t.deps, parts))
    expect(answer.groups.map((g) => g.key)).toEqual([A_DAY, A_NEXT])
  })
})
