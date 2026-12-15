/**
 * DEMOL of the pending demo: two presses that stop to ask before they write anything.
 *   The run holds 14 shares: 10 typed on P(5) and 4 typed on P(4); P(3) and P(2) are quiet days (orders went out, nothing is assumed filled).
 *   P(1) is the day not counted yet: its orders went out, its close is not stored, and a 10:00 candle reached its take-profit, so its sale of
 *   11 shares counts early (it fits only while the run holds 14 shares).
 *   P(2) has a waiting row that sells all 14 shares: pressing it ends the cycle (the cycle-end ask).
 *   P(4) has a waiting row and the typed buy of 4 shares: deleting that buy leaves 10 shares, so P(1)'s early sale of 11 stops counting (the early-loss ask).
 * Both checks press a copy of the body the web would send and read the answer; neither press writes.
 */
import { check, view, type Demo, type Made, type WireGroup } from './demo-pending-kit'
import { closeStory, find, firstBuy, morningOf, playDay, price, TICK, usdS } from './demo-seed-kit'
import { nyEpoch, openStory, press, pressGroup, quiet, sharedOf, shot, startRun, stateOf } from './demo-pending-ib-kit'

const TICKER = 'DEMOL'
const NAME = 'DEMOL: two presses that ask first'
const stamp = (epochSeconds: number): string => new Date(epochSeconds * 1000).toISOString().slice(0, 19).replace('T', ' ')

export async function storyAsks(d: Demo): Promise<Made[]> {
  const st = openStory(sharedOf(d), TICKER, NAME)
  const [d5, d4, d3, d2, d1] = [d.P(5), d.P(4), d.P(3), d.P(2), d.P(1)]
  await startRun(st, d5, 200_000)
  const typed = async (day: string, shares: number, at: string): Promise<number> => {
    const res = await st.k.send('POST', `/ib/runs/${st.id}/fills`, { side: 'buy', shares, price: at, filledOn: day })
    check(res.status === 201, `${TICKER}: typed buy ${shares} sh @ ${at} dated ${day} -> 201 (got ${res.status})`)
    return ((await res.json()) as { id: number }).id
  }
  await playDay(st, d5, firstBuy)
  await typed(d5, 10, '40.00')
  await playDay(st, d4, quiet)
  await typed(d4, 4, '38.00')
  await playDay(st, d3, quiet)
  await playDay(st, d2, quiet)
  const orders1 = await morningOf(st, d1)
  closeStory(st)

  // The orders of P(1) went out at 04:30 and a regular candle of 10:00 reached its take-profit: written as the collector would have stored it.
  const tp = find(orders1, 'take-profit')
  const close = BigInt(Math.round(Number(st.closes[d2]) * 10_000))
  await d.db.$client.query('UPDATE ib_day_logs SET created_at = ? WHERE run_id = ? AND trade_date = ?', [stamp(nyEpoch(d1, '04:30')), st.id, d1])
  await d.db.$client.query(
    "INSERT INTO price_bars (ticker, bar_size, start_at, trade_date, session, open, high, low, close, volume) VALUES (?, '30m', ?, ?, 'regular', ?, ?, ?, ?, 0)",
    [TICKER, nyEpoch(d1, '10:00'), d1, close, price(tp) + TICK, close, close],
  )

  // two waiting rows: one that sells every share (P(2)), one beside the typed buy of P(4)
  await shot(d, st.id, `${TICKER} ${d2}: a sale of all 14 shares`, [{ side: 'sell', ticker: TICKER, shares: 14, price: '41.00', date: d2 }])
  await shot(d, st.id, `${TICKER} ${d4}: a sale of 1 share`, [{ side: 'sell', ticker: TICKER, shares: 1, price: '41.00', date: d4 }])
  const detail = (await (await d.req('GET', `/ib/runs/${st.id}`)).json()) as any
  check(detail.books.shares === 3 && detail.plan.early.length === 1 && detail.plan.early[0].date === d1 && detail.plan.early[0].why === 'assumed',
    `${TICKER}: the run holds 14 shares and ${d1}'s take-profit of ${tp.shares} sh @ ${usdS(tp.price!)} counts early (books ${detail.books.shares} sh): ${JSON.stringify(detail.plan.early)}`)

  return [{ id: st.id, name: NAME, ticker: TICKER, label: 'IB L', look: `Pending tab: ${d2} sells all 14 shares (Confirm checked asks about the cycle end), ${d4} deleting the typed buy of 4 shares (asks about ${d1}'s early take-profit)` }]
}

const groupOf = (groups: WireGroup[], day: string): WireGroup => {
  const g = groups.find((x) => x.day === day)
  if (!g) throw new Error(`no group of ${day} among: ${groups.map((x) => x.key).join(', ')}`)
  return g
}

/** DEMOL's two presses, as the web would send them: each answers its ask and writes nothing. */
export async function verifyAsks(d: Demo, made: Made[]): Promise<void> {
  const l = made.find((m) => m.ticker === TICKER)!
  const [d4, d2, d1] = [d.P(4), d.P(2), d.P(1)]
  const groups = await view(d, `/ib/runs/${l.id}/pending/view`)
  check(groups.map((g) => g.day).join() === [d4, d2, d1].join(), `${TICKER}: the view holds ${d4}, ${d2} and ${d1} (not counted yet): ${groups.map((g) => g.key).join()}`)
  const before = await stateOf(d, l.id)

  const row2 = groupOf(groups, d2).lines.find((x) => x.left?.key.startsWith('L'))!.left!
  const ended = await press(d, l.id, [pressGroup(groupOf(groups, d2), { take: [row2.key] })])
  check(ended.ask?.kind === 'cycle-end' && ended.ask.day === d2 && ended.days[0]?.status === 'not-run' && ended.resent !== true,
    `${TICKER}: pressing the sale of all 14 shares on ${d2} asks: ${JSON.stringify({ ...ended.ask, book: undefined })}`)
  check((await stateOf(d, l.id)) === before, `${TICKER}: the cycle-end ask wrote nothing`)

  const bought = groupOf(groups, d4).lines.find((x) => x.right?.source === 'typed' && x.right.shares === 4)!.right!
  const lost = await press(d, l.id, [pressGroup(groupOf(groups, d4), { delete: [bought.key] })])
  check(lost.ask?.kind === 'early-loss' && lost.ask.day === d4 && JSON.stringify(lost.ask.dates) === JSON.stringify([d1]) && lost.days[0]?.status === 'not-run' && lost.resent !== true,
    `${TICKER}: deleting the typed buy of 4 shares on ${d4} asks about the early take-profit of ${d1}: ${JSON.stringify(lost.ask)}`)
  check((await stateOf(d, l.id)) === before && JSON.stringify(await view(d, `/ib/runs/${l.id}/pending/view`)) === JSON.stringify(groups), `${TICKER}: the early-loss ask wrote nothing and the view is as it was`)
}
