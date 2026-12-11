/** The six runs of the demo seed that need no screenshot: assumed fills in their usual states (see demo-seed.ts). */
import {
  bookAssumed, check, closeStory, createRun, find, firstBuy, mainOnly, morningOf, playDay, price, prices, openStory, usdS, TICK, type Made, type Shared,
} from './demo-seed-kit'

// ---- A: take-profit and buy on one day ------------------------------------------------------------------------------------------------
export async function storyA(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOA', 'A: take-profit and buy on one day')
  await createRun(st, s.P(6))
  // Day 1: close 40.00 fills the first buy (main 44.00). Day 2: close 40.00 fills the main row (about 45.5) and the average row (40.00): 4 shares.
  // Days 3 to 5: the close is 1.50 under the main row: only the main row fills. All five days are typed in by the owner.
  const rules = [firstBuy, () => ({ close: '40.00', high: '40.40' }), mainOnly, mainOnly, mainOnly]
  for (const [n, rule] of rules.entries()) {
    const day = s.P(6 - n)
    await playDay(st, day, rule)
    await bookAssumed(st, day)
  }
  // Friday: the close is 0.50 under the main row (the main buy fills at the close, under the star price, so the quarter sell LOC at the star
  // price does not fill, nor does the average row), and the high is 0.20 over the take-profit price: the limit sell is reached and fills at its price.
  const fri = s.P(1)
  await playDay(st, fri, (o) => {
    const main = price(find(o, 'main'))
    const tp = price(find(o, 'take-profit'))
    return prices(main - 50n * TICK, tp + 20n * TICK)
  })
  await morningOf(st, s.today)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'A', look: `Pending tab: ${s.P(1)} with a filled take-profit, a filled buy, unfilled rows; pending 1; orders sent = plan` }
}

// ---- B: three kinds of days -----------------------------------------------------------------------------------------------------------
export async function storyB(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOB', 'B: three kinds of days')
  const [mon, tue, wed, fri] = [s.P(4), s.P(3), s.P(2), s.P(1)]
  await createRun(st, mon)
  // Monday: the first buy fills at 40.00; the owner types it, so the day is settled.
  await playDay(st, mon, firstBuy)
  await bookAssumed(st, mon)
  // Tuesday: close 1.50 under the main row (main only), the high 0.30 over the close, far under the take-profit (46.00): the take-profit is uncertain.
  // The owner books nothing: an assumed fill of the main row.
  await playDay(st, tue, mainOnly)
  // Wednesday: the close is 0.50 OVER the main row (three shares, so there is no quarter sell) and the high 0.10 under the take-profit: nothing
  // would fill, so the plan of Friday and of today is the same whether the close is stored or not. The close is removed again below, so the day
  // cannot be assumed (flag no-close); orders were sent on it.
  await playDay(st, wed, (o) => {
    const main = price(find(o, 'main'))
    const tp = price(find(o, 'take-profit'))
    return prices(main + 50n * TICK, tp - 10n * TICK)
  })
  // Friday: the close is 0.50 over the main row, so no buy fills; there is no quarter sell (three shares); the high stays 0.10 under the
  // take-profit, so the take-profit is uncertain: a quiet day with nothing assumed filled.
  await playDay(st, fri, (o) => {
    const main = price(find(o, 'main'))
    const tp = price(find(o, 'take-profit'))
    return prices(main + 50n * TICK, tp - 10n * TICK)
  })
  await morningOf(st, s.today)
  // Only now: nothing after today's job reads Wednesday's close any more (it was read by Friday's job and by the split check). The row is
  // removed straight from the table: orders went out on Wednesday and its close is not stored, as for a day the provider never answered.
  await s.db.$client.query('DELETE FROM price_history WHERE ticker = ? AND trade_date = ?', ['DEMOB', wed])
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'B', look: `Pending tab: ${tue} assumed main fill + uncertain take-profit; ${wed} flagged no-close; ${fri} quiet day; pending 2` }
}

// ---- C: the cycle looks finished ------------------------------------------------------------------------------------------------------
export async function storyC(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOC', 'C: the cycle looks finished')
  const [mon, tue, wed, fri] = [s.P(4), s.P(3), s.P(2), s.P(1)]
  await createRun(st, mon)
  await playDay(st, mon, firstBuy) // 2 sh
  await bookAssumed(st, mon)
  await playDay(st, tue, () => ({ close: '40.00', high: '40.40' })) // main + average rows fill: 4 sh
  await bookAssumed(st, tue)
  await playDay(st, wed, mainOnly) // main row: 5 sh
  await bookAssumed(st, wed)
  // Friday: the close is 0.40 OVER the star price, so the quarter sell LOC (at the star price) fills at the close and no buy fills (the close is
  // over the main row); the high is 0.30 over the take-profit price: the limit sell of the other shares fills at its price. Together they sell
  // every share: the assumed sell-out.
  await playDay(st, fri, (o) => {
    const star = price(find(o, 'quarter'))
    const tp = price(find(o, 'take-profit'))
    return prices(star + 40n * TICK, tp + 30n * TICK)
  })
  // Today: the first pass (04:30) stores the reference price, sends no orders and says the run waits to be settled; the 07:00 pass finds that written.
  st.pre[s.today] = st.closes[fri]!
  st.k.clock(s.today, '04:30')
  const first: any = await st.k.job(s.today, false)
  check(first.sent === 0 && first.skipped === 1 && first.failed === 0, `DEMOC ${s.today}: the 04:30 pass logs a skipped day (${JSON.stringify(first)})`)
  st.k.clock(s.today, '07:00')
  const last: any = await st.k.job(s.today, true)
  check(last.skipped === 0 && last.waiting === 1, `DEMOC ${s.today}: the 07:00 pass adds nothing (${JSON.stringify(last)})`)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'C', look: `Pending tab + Alerts: ${fri} sells everything on assumed fills; press "Filled as assumed" -> a warning that it ends cycle 1, Accept -> cycle 2 opens, final orders are sent` }
}

// ---- D: many unsettled days -----------------------------------------------------------------------------------------------------------
export async function storyD(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOD', 'D: many unsettled days')
  await createRun(st, s.P(8))
  // Eight days in a row, none typed in. Day 1: close 40.00 fills the first buy. Days 2 to 8: the close is 1.50 under the main row, so the main
  // row fills every day (the average row and ladder rows too when the close falls under them); the high is 0.30 over the close.
  for (let n = 8; n >= 1; n--) await playDay(st, s.P(n), n === 8 ? firstBuy : mainOnly)
  await morningOf(st, s.today)
  // After this morning's job the owner types one fill for an older day: only the main row's shares, 0.80 under the assumed price. It settles
  // that day, changes the average and so today's plan: the orders sent this morning are not the plan's any more.
  const day = s.P(4)
  const d = await st.k.detail()
  const view = d.plan.assumedDays.find((x: any) => x.date === day)
  const main = view.rows.find((r: any) => r.kind === 'main' && r.outcome === 'filled')
  st.k.clock(s.today, '08:00')
  const res = await st.k.send('POST', `/ib/runs/${st.id}/fills`, { side: 'buy', shares: main.shares, price: usdS(BigInt(main.fillPrice) - 800n), filledOn: day })
  check(res.status === 201, `DEMOD: typed buy ${main.shares} sh @ ${usdS(BigInt(main.fillPrice) - 800n)} dated ${day} -> 201`)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'D', look: `Alerts: this morning's message (summary line + 5 blocks); Pending tab: 7 days; orders differ from the sent ones (fill typed for ${day})` }
}

// ---- E: closed with a day to settle ---------------------------------------------------------------------------------------------------
export async function storyE(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOE', 'E: closed with a day to settle')
  const [mon, tue, wed, fri] = [s.P(4), s.P(3), s.P(2), s.P(1)]
  await createRun(st, mon)
  await playDay(st, mon, firstBuy)
  await bookAssumed(st, mon)
  await playDay(st, tue, () => ({ close: '40.00', high: '40.40' })) // main + average rows: 4 sh
  await bookAssumed(st, tue)
  await playDay(st, wed, mainOnly)
  await bookAssumed(st, wed)
  // Friday's orders go out, the close 1.50 under the main row fills it (assumed); the owner then closes the run (Friday evening).
  await playDay(st, fri, mainOnly)
  const res = await st.k.send('PATCH', `/ib/runs/${st.id}`, { status: 'closed' })
  check(res.status === 200, `DEMOE: PATCH status closed -> 200`)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'E', look: `closed run; ${fri} is assumed; #/ib/pending lists it, the runs list shows the badge` }
}

// ---- F: assumes from a later day ------------------------------------------------------------------------------------------------------
export async function storyF(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOF', 'F: assumes from a later day')
  const [wed, fri] = [s.P(2), s.P(1)]
  await createRun(st, wed)
  // As for a run that existed before the upgrade: it assumes from a later day than its cycle's start.
  await s.db.$client.query('UPDATE ib_runs SET assume_from = ? WHERE run_id = ?', [fri, st.id])
  // Wednesday: the first buy is sent and fills at the close 40.00, but the owner books nothing, and the day is before assume_from: never assumed.
  await playDay(st, wed, firstBuy)
  // Friday: the books are empty, so the first buy goes out again; the close 40.00 fills it: assumed.
  await playDay(st, fri, firstBuy)
  await morningOf(st, s.today)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'F', look: `Pending tab: "Unbooked days are assumed from ${fri} on"; ${wed} never assumed, ${fri} assumed` }
}

