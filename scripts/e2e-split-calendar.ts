/**
 * The split calendar, the candle half of the operator e2e (the Infinite Buying half is e2e-split-calendar-ib.ts), the last but one step of the candle story
 * (e2e-price-bars-holds.ts calls it, and it calls the split recorder story of e2e-split-recorder.ts, then the candle use story of e2e-bar-use.ts): five tickers of its own (SPA of a mean-reversion run; SPB to SPE of the owner's list) over the trading days after the
 * holds step's, on the same clock and fake provider; the calendar's list is a fake behind the real reader, read once a day at 04:15 before the first
 * candle run at 04:33. Its entries: SPA, SPC and SPE a 5-for-4 on day 4, SPD a 2-for-1 on day 2, ZZQQ and ZZQR (nobody tracks them) a 3-for-1 and a 2-for-1.
 *   days 1, 2   the first read tells of four entries (one names a run), none again; the tickers are backfilled
 *   day 3       the provider's prices come back at 0.8 (a split of a factor under 1.4) for SPA, SPC and SPE: held, explained by the calendar,
 *               "Start again" refused; SPB's come back at 3 with no entry: a decision, told once, started again from the route, stored again
 *   day 4       the provider reports SPA's split (recorded, every stored candle adjusted once, released, the entry recorded); SPE's entry is dismissed
 *               and its hold stays; SPD's entry is two trading days past its day and nothing happened: "not seen", kept watching
 *   days 5-8    quiet days (SPB's late report of the split that held it, on day 6: recorded, the candles fetched after the restart left as they
 *               are, and the announcement says the calendar does not list it)
 *   days 9, 10  the watched item reopens and is told again, dismissed and restored (not told again); SPC's explanation runs out: a decision with its
 *               context, started again from the route, stored again
 *   days 11-17  the list fails (nothing changes, then the stale line), reads again, shows a second entry of SPD and drops it: gone after two
 *               reads, told once (e2e-split-calendar-more.ts)
 */
import { addDays } from '../packages/calendar/src/index'
import { renderSplitRecorded, runList } from '../packages/telegram/src/splits'
import { addTradingDays } from '../apps/server/src/domain/split-calendar'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import { checkBarUse } from './e2e-bar-use'
import { checkSplitCalendarMore } from './e2e-split-calendar-more'
import { checkSplitRecorder } from './e2e-split-recorder'
import { advance, calendarDeps, daily, entryOf, makeCal, makeList, noRun, notSeen, pricesChanged, runsOn, type Cal } from './e2e-split-calendar-kit'
import { dailyClose, daysBetween, priceCents, tradingDay, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const RUN_NAME = 'E2E split run'
const MINE = ['SPA', 'SPB', 'SPC', 'SPD', 'SPE']

export async function checkSplitCalendar(s: Story): Promise<void> {
  const { c, k, repos } = s
  const list = makeList()
  k.deps.splitCalendar = calendarDeps(repos, list)
  // The job's run lists hold the mean-reversion run of SPA only, as they held CNDA's.
  const only = <R extends { list(): Promise<any[]> }>(repo: R): R => Object.create(repo, { list: { value: async () => (await repo.list()).filter((r) => r.ticker === 'SPA') } })
  k.deps.repos = { ...k.deps.repos, runRepo: only(repos.runRepo) }

  s.at(tradingDay(74), '04:05:00')
  const created = await c.req('POST', '/mr/runs', { name: RUN_NAME, ticker: 'SPA', poolCents: 100_000, costPpm: 1_000 }, c.token)
  c.ok(created.status === 201, "POST /api/mr/runs SPA -> 201: the candles of a run's ticker are collected")
  const w = makeCal(s, list, ((await jsonOf(created)) as { id: number }).id)
  c.ok((await s.setTickers('spb spc spd spe')) === 200, "barTickers is 'spb spc spd spe' -> 200: SPB to SPE are the owner's, SPA is the run's")
  // daily prices before the splits, so that a recorded split refreshes them and is announced
  for (const ticker of ['SPA', 'SPB']) await repos.priceHistoryRepo.upsertMany(daysBetween('2027-01-19', w.dd(1)).map((d) => ({ ticker, tradeDate: d, close: dailyClose(ticker, d) })))

  await firstDays(w)
  await heldDays(w)
  await providerReports(w)
  await checkSplitCalendarMore(w)
  await checkSplitRecorder(s)
  await checkBarUse(s)
}

const mineRows = async (w: Cal) => (await w.s.status()).filter((r) => MINE.includes(r.ticker))

// ---- days 1 and 2: the first read, the backfills, a second read that tells nothing again --------------------------------------------------
async function firstDays(w: Cal): Promise<void> {
  const { c, k, repos } = w.s
  const [d1, d2] = [w.dd(1), w.dd(2)]
  w.list.rows = [
    { symbol: 'SPA', effectiveOn: w.dd(4), ratio: '5 : 4' }, { symbol: 'SPC', effectiveOn: w.dd(4), ratio: '5 : 4' }, { symbol: 'SPD', effectiveOn: d2, ratio: '2 : 1' },
    { symbol: 'SPE', effectiveOn: w.dd(4), ratio: '5 : 4' }, { symbol: 'ZZQQ', effectiveOn: w.dd(4), ratio: '3 : 1' },
    { symbol: 'ZZQR', effectiveOn: w.dd(30), ratio: '2 : 1' }, // far ahead, so that every later read has a row from its day on, as the real list does
  ]
  c.ok(!(await repos.splitCalendarRepo.isEmpty()), "the table is not empty (the Infinite Buying half's rows): with no stored read time (the candle story cleared it) a read asks 180 days back")
  const before = k.sends.length
  w.s.at(d1, '04:15:00')
  const read = await runSplitCalendar(k.deps)
  const told = k.sends.slice(before)
  c.ok(typeof read === 'object' && read.rows === 6 && read.announced === 4 && w.list.asked.at(-1) === addDays(d1, -180), `the first read of the story stores 6 rows and tells of 4: ${JSON.stringify(read)}, asked from ${w.list.asked.at(-1)}`)
  const mine = runsOn(runList([{ id: w.runId, name: RUN_NAME }]))
  const expected = [advance('SPA', 5, 4, w.dd(4), mine), advance('SPC', 5, 4, w.dd(4), noRun()), advance('SPD', 2, 1, d2, noRun()), advance('SPE', 5, 4, w.dd(4), noRun())]
  c.ok(same([...told].sort(), [...expected].sort()), `one advance notice for each entry of a tracked ticker, SPA's naming its run: ${JSON.stringify(told)}`)
  const zz = (await repos.splitCalendarRepo.listForTicker('ZZQQ'))[0]
  c.ok(zz !== undefined && zz.announcedAt === null && zz.numerator === 3 && zz.denominator === 1, 'ZZQQ, which nobody tracks, is stored and not told')
  const board1 = await w.board()
  c.ok(board1.entries.length === 4 && board1.entries.every((e: any) => e.state === 'upcoming' && e.missed === 0) && board1.decisions.length === 0 && board1.stale === false && board1.readAt === k.provider.clock.at.toISOString(),
    `GET /api/split-calendar: four entries, all upcoming, no decision, read just now: ${JSON.stringify(board1.entries.map((e: any) => [e.ticker, e.state]))}`)

  // the tickers are backfilled, two a run from 08:00
  const backfills = [await w.run(d1, '08:03:20'), await w.run(d1, '08:33:20'), await w.run(d1, '09:03:20')]
  c.ok(backfills.every((b) => b.run.tickers === 5 && b.run.failed === 0 && b.run.held === 0) && same(backfills.map((b) => b.run.backfilled), [2, 2, 1]) && backfills.every((b) => b.msgs.length === 0),
    `the five tickers are backfilled two at a run, with no message: ${JSON.stringify(backfills.map((b) => b.run.backfilled))}`)
  c.ok((await mineRows(w)).every((r) => r.state === 'ok' && r.count30m > 300 && r.count1h > 100 && r.explanation === null && r.hold === null), 'status route: the five are ok, with candles of both sizes, no explanation, no hold')

  // day 2: a read of the same list tells nothing, counts no miss, and the entry of SPD is on its day: no decision
  const day2 = await w.morning(d2)
  c.ok(typeof day2.read === 'object' && day2.read.announced === 0 && day2.msgs.length === 0 && day2.run.stored === 5 && w.list.asked.at(-1) === addDays(d1, -14), `the next read tells nothing again and the day's run has nothing to say: ${JSON.stringify(day2.msgs)}`)
  const board2 = await w.board()
  c.ok(board2.entries.length === 4 && board2.entries.every((e: any) => e.missed === 0) && board2.decisions.length === 0, 'no entry is missed, and SPD\'s own day opens no decision')
}

// ---- day 3: holds that the calendar explains, and one it does not ---------------------------------------------------------------------------
async function heldDays(w: Cal): Promise<void> {
  const { c, k, repos } = w.s
  const d3 = w.dd(3)
  const split = ['SPA', 'SPC', 'SPE']
  for (const ticker of split) k.provider.scale.set(ticker, { before: w.dd(4), factor: 0.8 })
  k.provider.scale.set('SPB', { before: d3, factor: 3 })

  const day3 = await w.morning(d3)
  c.ok(typeof day3.read === 'object' && day3.read.announced === 0 && !(await w.board()).decisions.some((d: any) => d.kind === 'not-seen'), "day 3's read: SPD's entry is one trading day past its day: no 'not seen' item yet")
  c.ok(same(day3.run.outcomes, { SPA: 'terms-changed', SPB: 'terms-changed', SPC: 'terms-changed', SPD: 'stored', SPE: 'terms-changed' }) && day3.run.held === 4,
    `the candles of SPA, SPC and SPE came back at 0.8 and SPB's at 3: four are held, SPD is stored: ${JSON.stringify(day3.run.outcomes)}`)
  const rows = await mineRows(w)
  const explained = rows.filter((r) => split.includes(r.ticker))
  c.ok(explained.every((r) => r.state === 'terms-changed' && r.explanation === 'calendar' && r.hold !== null && r.hold.factorPpm === 800_000 && r.hold.differed === r.hold.compared && r.hold.compared! > 50),
    `status route: SPA, SPC and SPE are held with the explanation 'calendar' (every compared candle at x0.80: a split under the 1.4 line): ${JSON.stringify(explained.map((r) => [r.ticker, r.hold]))}`)
  const spb = rows.find((r) => r.ticker === 'SPB')!
  c.ok(spb.state === 'terms-changed' && spb.explanation === null && spb.hold !== null && spb.hold.factorPpm === 3_000_000 && spb.hold.differed === spb.hold.compared, `SPB is held and nothing explains it (x3.00): ${JSON.stringify(spb)}`)
  const explainedText = daily({ unexplained: ['SPB'], explained: ['SPA', 'SPC', 'SPE'] })
  c.ok(same(day3.msgs, [explainedText, pricesChanged('SPB')]), `the day's message has the unexplained line and the explained one, then the decision of SPB follows once: ${JSON.stringify(day3.msgs)}`)
  const board = await w.board()
  const [only] = board.decisions
  c.ok(board.decisions.length === 1 && only.kind === 'prices-changed' && only.ticker === 'SPB' && only.factorPpm === 3_000_000 && only.context === null && only.askedAt !== null && only.differed === only.compared,
    `GET /api/split-calendar: one decision, SPB's prices changed, with no context: ${JSON.stringify(only)}`)
  const rerun = await w.run(d3, '05:03:20')
  c.ok(rerun.run.held === 4 && rerun.msgs.length === 0, 'a second run the same day: the same four held, no message')

  // "Start again" is refused while the calendar explains the hold, and nothing is deleted
  const count = (await w.row('SPA')).count30m
  const refused = await w.restart('spa')
  c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'explained' && (await w.row('SPA')).count30m === count && (await w.row('SPA')).state === 'terms-changed', 'POST /api/price-bars/spa/restart -> 409 explained, and no candle is deleted')

  // SPB, which nothing explains, is started again from the route and stored again
  const done = await w.restart('spb')
  const gone = await w.row('SPB')
  c.ok(done.status === 200 && (await jsonOf(done)).ok === true && gone.count30m === 0 && gone.count1h === 0 && gone.hold === null && (await w.board()).decisions.length === 0, 'POST /api/price-bars/spb/restart -> 200: its candles are deleted, its hold is gone, the decision is gone')
  const [[restartedOn]] = (await w.s.pool.query("SELECT DATE_FORMAT(restarted_on, '%Y-%m-%d') AS day FROM price_bar_tickers WHERE ticker = 'SPB'")) as [{ day: string }[], unknown]
  c.ok(restartedOn?.day === d3, `its restart is dated ${d3}`)
  const early = await w.run(d3, '05:03:20')
  const late = await w.run(d3, '08:03:20')
  c.ok(early.run.outcomes.SPB === 'stored' && late.run.outcomes.SPB === 'stored' && late.run.backfilled === 1 && late.run.held === 3 && early.msgs.length === 0 && late.msgs.length === 0, `its candles are fetched again (5 days, then 60 days and 1 hour) and the three others stay held: ${JSON.stringify(late.run)}`)
  const stored = await k.rows('SPB')
  const stray = stored.filter((r) => r.close !== priceCents('SPB', r.tradeDate, r.startAt, 0) * (r.tradeDate < d3 ? 300 : 100))
  c.ok(stored.length > 400 && stray.length === 0 && (await w.row('SPB')).state === 'ok', `SPB's ${stored.length} candles are the provider's present figures (x3 before ${d3}), and it is ok again`)
}

// ---- day 4: the provider reports SPA's split; SPE's entry is dismissed; SPD's entry is not seen -------------------------------------------------
async function providerReports(w: Cal): Promise<void> {
  const { c, k, repos } = w.s
  const [d2, d4] = [w.dd(2), w.dd(4)]
  const split = { date: d4, numerator: 5, denominator: 4 }
  k.provider.scale.delete('SPA')
  k.provider.splits.set('SPA', [split])
  const before = await k.rows('SPA')
  const spd = await w.entryId('SPD', d2)
  const from = k.provider.requests.length
  const day4 = await w.morning(d4)
  c.ok(day4.msgs[0] === notSeen('SPD', 2, 1, d2) && (await repos.splitCalendarRepo.get(spd))!.askedAt !== null, `day 4, 04:15: SPD's entry is two trading days past its day: the read opens the decision and tells of it: ${JSON.stringify(day4.msgs[0])}`)
  const recorded = await repos.priceSplitRepo.listForTicker('SPA')
  c.ok(recorded.length === 1 && recorded[0]!.effectiveOn === d4 && recorded[0]!.numerator === 5 && recorded[0]!.denominator === 4 && recorded[0]!.source === 'provider', `the report is recorded as the provider's 5-for-4 of ${d4}`)
  c.ok(day4.run.outcomes.SPA === 'stored' && day4.run.held === 2 && k.since(from).includes('SPA 1d'), `SPA's hold is released and its answer stored (the recorder refreshed its daily prices): ${JSON.stringify(day4.run.outcomes)}`)
  const announced = renderSplitRecorded({ ticker: 'SPA', effectiveOn: d4, numerator: 5, denominator: 4, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, noneAffected: true, noneNew: true }, 'en') // the story stores no splitHoldFrom, so SPA's run is not held
  c.ok(same(day4.msgs.slice(1), [announced, daily({ explained: ['SPC', 'SPE'], items: ['SPD'], released: ['SPA'] })]), `the split is announced (the calendar lists it: no "not on the calendar" line), then the day's message: two explained holds, the open item of SPD, and SPA's release: ${JSON.stringify(day4.msgs.slice(1))}`)
  const after = await k.rows('SPA')
  const stray = after.filter((r) => r.close !== priceCents('SPA', r.tradeDate, r.startAt, 0) * (r.tradeDate < d4 ? 80 : 100))
  const kept = new Set(before.map((r) => `${r.size}@${r.startAt}`))
  c.ok(after.length > before.length && before.every((r) => after.some((a) => `${a.size}@${a.startAt}` === `${r.size}@${r.startAt}`)) && stray.length === 0 && kept.size === before.length,
    `every stored candle of SPA, of both sizes (${after.length}), is the provider's figure: x0.80 before ${d4}, adjusted once (the ${before.length} stored before the report included): ${stray.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)
  const spa = await w.row('SPA')
  const spaEntry = entryOf(await w.board(), 'SPA', d4)
  c.ok(spa.state === 'backfilling' && spa.hold === null && spa.explanation === null && spaEntry?.state === 'recorded', `status route: SPA is not held (backfilling: the held answers cleared its 30-minute mark, which the 08:03 run sets again); the board: its entry is recorded: ${JSON.stringify([spa.state, spa.hold, spa.explanation, spaEntry?.state])}`)

  // SPE's entry is dismissed: the hold stays, and nothing explains it any more
  const spe = await w.entryId('SPE', d4)
  const dismissed = await w.decide(spe, 'dismiss')
  c.ok(dismissed.status === 200 && entryOf(await w.board(), 'SPE', d4)?.state === 'dismissed', 'POST /decision { dismiss } on the entry of SPE -> 200: its state is dismissed')
  const run2 = await w.run(d4, '05:03:20')
  c.ok(run2.run.outcomes.SPE === 'terms-changed' && same(run2.msgs, [pricesChanged('SPE')]), `the next run: SPE stays held (its candles still come back at 0.8) and the decision is told once: ${JSON.stringify(run2.msgs)}`)
  const row = await w.row('SPE')
  const board = await w.board()
  c.ok(row.state === 'terms-changed' && row.explanation === null && row.hold!.factorPpm === 800_000 && same(board.decisions.map((d: any) => [d.kind, d.ticker ?? d.entry.ticker]), [['prices-changed', 'SPE'], ['not-seen', 'SPD']]) && board.decisions[0].context === null,
    `status route: SPE has no explanation; the board lists its prices changed (no context, the dismissed entry gives none) and SPD's not-seen: ${JSON.stringify(board.decisions.map((d: any) => d.kind))}`)

  const run3 = await w.run(d4, '08:03:20')
  c.ok(run3.run.outcomes.SPA === 'stored' && run3.run.backfilled === 1 && run3.run.held === 2 && run3.msgs.length === 0 && (await w.row('SPA')).state === 'ok', `the 08:03 run backfills SPA (60 days, 1 hour) and SPA is ok; SPC and SPE stay held: ${JSON.stringify(run3.run)}`)

  // SPD: kept watching asks again after five trading days
  const watched = await w.decide(spd, 'watch')
  const entry = entryOf(await w.board(), 'SPD', d2)
  c.ok(watched.status === 200 && entry.askAfter === addTradingDays(d4, 5) && entry.askedAt === null && entry.state === 'waiting' && same((await w.board()).decisions.map((d: any) => d.kind), ['prices-changed']), `POST /decision { watch } on SPD -> 200: asked again from ${addTradingDays(d4, 5)}, the item is gone`)
  const again = await w.decide(spd, 'watch')
  c.ok(again.status === 409 && (await jsonOf(again)).error === 'not-open', 'a second watch -> 409 not-open')
}
