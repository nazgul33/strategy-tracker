/**
 * The later days of the split calendar's candle half (e2e-split-calendar.ts has days 1 to 4): quiet days with SPB's late report, the reopened item
 * dismissed and restored, SPC's explanation running out, a failed read and the stale line, a recovered read, and a gone entry.
 */
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import { advance, daily, entryOf, goneText, noRun, notSeen, pricesChanged, type Cal } from './e2e-split-calendar-kit'
import { dailyClose, daysBetween, etInstant, priceCents } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const kinds = (board: any): string[][] => board.decisions.map((d: any) => [d.kind, d.ticker ?? d.entry.ticker])

export async function checkSplitCalendarMore(w: Cal): Promise<void> {
  await quietDays(w)
  await reopened(w)
  await ranOut(w)
  await failedRead(w)
  await goneEntry(w)
  w.s.c.ok(w.s.k.provider.violations.length === 0, 'every request of the split calendar story asked for events=splits, and every candles request for includePrePost=true')
}

// ---- days 5 to 8: one message a day; day 6, SPB's late report ---------------------------------------------------------------------------
async function quietDays(w: Cal): Promise<void> {
  const { c, k, repos } = w.s
  const quiet = daily({ unexplained: ['SPE'], explained: ['SPC'] })
  const oneMessage = async (n: number) => {
    const day = await w.morning(w.dd(n))
    c.ok(typeof day.read === 'object' && day.read.announced === 0 && same(day.msgs, [quiet]) && (await w.row('SPC')).explanation === 'calendar',
      `day ${n}: one message, SPE's unexplained line and SPC's explained one; the calendar's explanation holds: ${JSON.stringify(day.msgs)}`)
  }
  await oneMessage(5)

  // day 6: the provider reports the reverse split that held SPB, dated the day SPB was started again: recorded, its refetched candles left alone
  const [d3, d6] = [w.dd(3), w.dd(6)]
  k.provider.scale.delete('SPB')
  k.provider.splits.set('SPB', [{ date: d3, numerator: 1, denominator: 3 }])
  const before = await k.rows('SPB')
  const warnings: string[] = []
  const warn = console.warn
  console.warn = (...a: unknown[]) => { warnings.push(a.join(' ')) }
  let day6
  try {
    day6 = await w.morning(d6)
  } finally {
    console.warn = warn
  }
  const recorded = await repos.priceSplitRepo.listForTicker('SPB')
  c.ok(recorded.length === 1 && recorded[0]!.effectiveOn === d3 && recorded[0]!.numerator === 1 && recorded[0]!.denominator === 3 && recorded[0]!.source === 'provider', `the report is recorded as the provider's 1-for-3 of ${d3}`)
  const announced = renderSplitRecorded({ ticker: 'SPB', effectiveOn: d3, numerator: 1, denominator: 3, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, notOnCalendar: true }, 'en')
  c.ok(same(day6.msgs, [announced, quiet]), `the announcement says "${'This split is not on the split calendar.'}" (the calendar was read and lists nothing near it), then the day's message: ${JSON.stringify(day6.msgs)}`)
  const after = await k.rows('SPB')
  const was = new Map(before.map((r) => [`${r.size}@${r.startAt}`, r]))
  const moved = after.filter((r) => { const x = was.get(`${r.size}@${r.startAt}`); return x !== undefined && (x.close !== r.close || x.volume !== r.volume) })
  c.ok(after.length > before.length && moved.length === 0 && after.every((r) => r.close === priceCents('SPB', r.tradeDate, r.startAt, 0) * (r.tradeDate < d3 ? 300 : 100)),
    `no candle of SPB was adjusted by the record (it was started again on ${d3}), and every candle is the provider's figure`)
  const skipped = warnings.filter((x) => x.includes('not applied to SPB'))
  c.ok(skipped.length === 1 && skipped[0]!.includes(`started again on ${d3}`) && (await w.row('SPB')).state === 'ok', `one log line says the split was not applied; SPB is ok: ${JSON.stringify(skipped)}`)
  await oneMessage(7)
  await oneMessage(8)
}

// ---- day 9: SPD's watched item reopens and is told again; dismissed and restored --------------------------------------------------------
async function reopened(w: Cal): Promise<void> {
  const { c } = w.s
  const [d2, d9] = [w.dd(2), w.dd(9)]
  const spd = await w.entryId('SPD', d2)
  const before = w.told(notSeen('SPD', 2, 1, d2))
  const day9 = await w.morning(d9)
  c.ok(day9.msgs[0] === notSeen('SPD', 2, 1, d2) && w.told(notSeen('SPD', 2, 1, d2)) === before + 1, `day 9: the watched item reopens and is told again (watching cleared its mark): ${JSON.stringify(day9.msgs[0])}`)
  c.ok(same(day9.msgs.slice(1), [daily({ unexplained: ['SPE'], explained: ['SPC'], items: ['SPD'] })]) && entryOf(await w.board(), 'SPD', d2).state === 'decision', "the day's message names the item (SPD (calendar)); the entry needs a decision")
  const refused = await w.restart('spc')
  c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'explained', "POST /price-bars/spc/restart -> 409 explained: SPC's explanation holds through today")

  const dismissed = await w.decide(spd, 'dismiss')
  c.ok(dismissed.status === 200 && entryOf(await w.board(), 'SPD', d2).state === 'dismissed' && same(kinds(await w.board()), [['prices-changed', 'SPE']]), 'POST /decision { dismiss } -> 200: the entry is dismissed and the item is gone')
  const restored = await w.decide(spd, 'restore')
  c.ok(restored.status === 200 && same(kinds(await w.board()), [['prices-changed', 'SPE'], ['not-seen', 'SPD']]), 'POST /decision { restore } -> 200: the item is back at once')
  const run = await w.run(d9, '05:03:20')
  c.ok(same(run.msgs, [notSeen('SPD', 2, 1, d2)]) && w.told(notSeen('SPD', 2, 1, d2)) === before + 2, 'a restored entry is told again: the restore cleared its mark')
}

// ---- day 10: SPC's explanation runs out ---------------------------------------------------------------------------------------------------
async function ranOut(w: Cal): Promise<void> {
  const { c, k } = w.s
  const [d4, d10] = [w.dd(4), w.dd(10)]
  const day10 = await w.morning(d10)
  c.ok(same(day10.msgs, [pricesChanged('SPC'), daily({ unexplained: ['SPC', 'SPE'], items: ['SPD'] })]), `day 10: the explanation of SPC ran out (the fifth trading day after ${d4} was yesterday): the read tells of the decision, the day's message names both holds: ${JSON.stringify(day10.msgs)}`)
  const board = await w.board()
  const spc = board.decisions.find((d: any) => d.ticker === 'SPC')
  c.ok(same(kinds(board), [['prices-changed', 'SPC'], ['prices-changed', 'SPE'], ['not-seen', 'SPD']]) && spc.context?.kind === 'calendar' && spc.context.effectiveOn === d4 && spc.context.numerator === 5 && spc.context.denominator === 4 && spc.differed === spc.compared,
    `GET /api/split-calendar: SPC's prices changed is a decision now, with the calendar entry that explained it as its context: ${JSON.stringify(spc.context)}`)
  c.ok((await w.row('SPC')).explanation === null && (await w.row('SPC')).state === 'terms-changed', 'status route: SPC is held and nothing explains it')
  const done = await w.restart('spc')
  const gone = await w.row('SPC')
  c.ok(done.status === 200 && (await jsonOf(done)).ok === true && gone.hold === null && gone.count30m === 0, 'POST /price-bars/spc/restart -> 200 now: the candles are deleted and the hold is gone')
  // the entry that the provider never reported is no longer explained by a hold: it is a "not seen" item at once
  c.ok(same(kinds(await w.board()), [['prices-changed', 'SPE'], ['not-seen', 'SPC'], ['not-seen', 'SPD']]), "the board: SPC's prices changed is gone, and its entry (the provider never reported it) is a 'not seen' item")
  const early = await w.run(d10, '05:03:20')
  const late = await w.run(d10, '08:03:20')
  const stored = await k.rows('SPC')
  c.ok(early.run.outcomes.SPC === 'stored' && late.run.outcomes.SPC === 'stored' && late.run.backfilled === 1 && same(early.msgs, [notSeen('SPC', 5, 4, d4, d10)]) && late.msgs.length === 0,
    `SPC is stored again (the calendar's 5-for-4 is not looked for in candles that already come back in its terms) and the new item is told once, saying that the candles were started again on ${d10}: ${JSON.stringify(early.msgs)}`)
  c.ok(stored.length > 400 && stored.every((r) => r.close === priceCents('SPC', r.tradeDate, r.startAt, 0) * (r.tradeDate < d4 ? 80 : 100)) && (await w.row('SPC')).state === 'ok', `its ${stored.length} candles are the provider's figures (x0.80 before ${d4}), and it is ok`)
  const dismissed = await w.decide(await w.entryId('SPC', d4), 'dismiss')
  c.ok(dismissed.status === 200 && entryOf(await w.board(), 'SPC', d4).state === 'dismissed' && same(kinds(await w.board()), [['prices-changed', 'SPE'], ['not-seen', 'SPD']]), "the owner dismisses SPC's entry (it never happened): POST /decision { dismiss } -> 200, the item is gone")
}

// ---- days 11 to 13: the list cannot be read -----------------------------------------------------------------------------------------------
// The last complete read was at 04:15 New York on day 10 (2027-05-18); the day's candle run is at 04:33:20 and the calendar is stale when its last read
// is more than 48 hours old: day 11 (Wednesday 2027-05-19) 24 h 18 min, not stale; day 12 (Thursday 05-20) 48 h 18 min, stale; day 13 (Friday 05-21)
// 72 h 18 min, stale. Worked out by hand, not by `calendarStale`, which is the function under test.
const STALE: Record<number, boolean> = { 11: false, 12: true, 13: true }

async function failedRead(w: Cal): Promise<void> {
  const { c, k, repos } = w.s
  const [d10, d13] = [w.dd(10), w.dd(13)]
  const readAt = etInstant(d10, '04:15:00').toISOString()
  w.list.fail = 'html'
  for (const n of [11, 12, 13]) {
    const day = w.dd(n)
    // day 13: a split is recorded while the calendar is stale (SPD, with a daily price stored before it so that it is announced)
    if (n === 13) {
      await repos.priceHistoryRepo.upsertMany(daysBetween('2027-01-19', w.dd(1)).map((d) => ({ ticker: 'SPD', tradeDate: d, close: dailyClose('SPD', d) })))
      k.provider.splits.set('SPD', [{ date: d13, numerator: 2, denominator: 1 }])
    }
    const res = await w.morning(day)
    const board = await w.board()
    c.ok(res.read === 'failed' && board.readAt === readAt && board.stale === STALE[n] && board.entries.every((e: any) => e.missed === 0),
      `day ${n}: the list answers a page that is not the list: the read fails, the read time stays ${readAt}, no entry counts a miss (stale ${board.stale})`)
    const daily1 = daily({ unexplained: ['SPE'], items: ['SPD'], staleSince: STALE[n] ? d10 : undefined })
    if (n === 13) {
      // the announcement has no "not on the split calendar" line: the calendar lists nothing near the split, but it was last read more than two days ago
      const announced = renderSplitRecorded({ ticker: 'SPD', effectiveOn: d13, numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null }, 'en')
      c.ok(same(res.msgs, [announced, daily1]) && (await repos.priceSplitRepo.listForTicker('SPD')).length === 1,
        `day 13: the provider's split of SPD is recorded and announced with no "not on the split calendar" line (stale calendar), then the day's message: ${JSON.stringify(res.msgs)}`)
    } else {
      c.ok(same(res.msgs, [daily1]), `day ${n}: the day's message ${STALE[n] ? 'ends with the stale line' : 'has no stale line yet'}: ${JSON.stringify(res.msgs)}`)
    }
  }
}

// ---- days 14 to 17: the read recovers; a new entry of SPD is dropped from the list: gone after two reads, told once ------------------------------
async function goneEntry(w: Cal): Promise<void> {
  const { c } = w.s
  const [d14, d15, d16, d17] = [w.dd(14), w.dd(15), w.dd(16), w.dd(17)]
  const items = daily({ unexplained: ['SPE'], items: ['SPD'] })
  w.list.fail = null
  w.list.rows = [...w.list.rows, { symbol: 'SPD', effectiveOn: d17, ratio: '3 : 1' }]
  const day14 = await w.morning(d14)
  const board14 = await w.board()
  c.ok(typeof day14.read === 'object' && day14.read.announced === 1 && board14.stale === false && board14.readAt === etInstant(d14, '04:15:00').toISOString()
    && same(day14.msgs, [advance('SPD', 3, 1, d17, noRun()), items]), `day 14: the list reads again (no stale line) and shows a second entry of SPD, told as it appears: ${JSON.stringify(day14.msgs)}`)
  w.list.rows = w.list.rows.filter((r) => r.effectiveOn !== d17)
  const day15 = await w.morning(d15)
  const entry15 = entryOf(await w.board(), 'SPD', d17)
  c.ok(same(day15.msgs, [items]) && entry15.missed === 1 && entry15.state === 'upcoming', `day 15: the list lacks it once: missed 1, still upcoming, nothing told: ${JSON.stringify([day15.msgs.length, entry15])}`)
  const day16 = await w.morning(d16)
  const board16 = await w.board()
  c.ok(same(day16.msgs, [goneText('SPD', d17), items]) && entryOf(board16, 'SPD', d17).state === 'gone' && entryOf(board16, 'SPD', d17).missed === 2, `day 16: lacking from two reads in a row, the entry is gone: told once: ${JSON.stringify(day16.msgs)}`)
  const day17 = await w.morning(d17)
  c.ok(same(day17.msgs, [items]) && w.told(goneText('SPD', d17)) === 1 && (await w.s.repos.splitCalendarRepo.get(await w.entryId('SPD', d17)))!.missed === 3, 'day 17: still gone and not told again')
}
