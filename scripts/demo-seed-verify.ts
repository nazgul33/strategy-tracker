/** The checks of the demo seed, through the in-process HTTP app on the seed's clock, and the table it prints. */
import { createApp } from '../apps/server/src/http/app'
import { t } from '../packages/telegram/src/i18n'
import { shownRows } from '../apps/server/test/ib-view-rows'
import { check, centsS, find, money, price, type Made, type Shared } from './demo-seed-kit'
import { verifyScreenshots } from './demo-seed-capture'
import { ibRunLog } from './ib-run-log'

// ---- verification, through the HTTP app on the real clock -----------------------------------------------------------------------------
export async function verify(s: Shared, made: Made[], app: ReturnType<typeof createApp>, token: string): Promise<void> {
  const get = async (path: string): Promise<any> => {
    const res = await app.request(`/api${path}`, { headers: { authorization: `Bearer ${token}` } })
    if (res.status !== 200) throw new Error(`GET /api${path} -> ${res.status}`)
    return res.json()
  }
  const raw = (path: string): Promise<Response> => Promise.resolve(app.request(`/api${path}`, { headers: { authorization: `Bearer ${token}` } }))
  const [today, yesterday] = [s.today, s.P(1)]
  const byLabel = new Map(made.map((m) => [m.label, m]))
  const detail = (l: string) => get(`/ib/runs/${byLabel.get(l)!.id}`)
  const notices = async (l: string): Promise<{ text: string }[]> => get(`/runs/${byLabel.get(l)!.id}/notifications`)
  const logOf = (l: string): Promise<any[]> => ibRunLog(get, byLabel.get(l)!.id)
  const day = (d: any, date: string) => d.plan.assumedDays.find((x: any) => x.date === date)
  const kinds = (v: any, outcome: string): string[] => v.rows.filter((r: any) => r.outcome === outcome).map((r: any) => r.kind)
  const head = (l: string) => t('ib-orders-head', 'en', { name: byLabel.get(l)!.name, ticker: byLabel.get(l)!.ticker, date: today, cycle: 1 })
  const refOf = (l: string) => s.repos.ibRefPriceRepo.get(byLabel.get(l)!.ticker, today)
  const closeRow = async (l: string, date: string) => (await s.repos.priceHistoryRepo.listForTicker(byLabel.get(l)!.ticker)).find((r) => r.tradeDate === date)
  const list: any[] = await get('/ib/runs')
  const listed = (l: string) => list.find((r) => r.id === byLabel.get(l)!.id)
  const dash = await get('/dashboard')
  const ibGroup = dash.groups[2]
  check(list.length === 10, 'the runs list holds the ten runs')

  // The day's stored orders: two parts for each run that sent orders today (J's are cancelled, see verifySplits), none for the others.
  for (const m of made) {
    const parts = ['C', 'E', 'H'].includes(m.label) ? '' : 'limit,close'
    const { fixed } = await detail(m.label)
    const got = (fixed?.parts ?? []).map((p: any) => p.part).join()
    check(got === parts && (fixed === null || fixed.date === today), `${m.label}: today's stored parts are '${parts}' (got '${got}')`)
  }
  // `unplanned` answers the sent days with no part at all, of every run: the past days too.
  const unplanned = await s.repos.ibDayLogRepo.unplanned()
  check(unplanned.length === 0, `every day with a morning or resend row has stored parts (without: ${JSON.stringify(unplanned)})`)

  // A
  {
    const d = await detail('A')
    const fri = day(d, yesterday)
    check(d.today === today && d.plan.date === today && d.plan.blocked === null && d.plan.provisional === false, 'A: the order day is today, not blocked, final orders')
    check(d.pendingCount === 1 && d.plan.assumedDays.filter((x: any) => x.open).length === 1 && fri?.open && fri.flag === null, `A: one open assumed day, ${yesterday}`)
    check(kinds(fri, 'filled').includes('take-profit') && kinds(fri, 'filled').includes('main'), `A: ${yesterday} fills the take-profit and a buy: ${kinds(fri, 'filled')}`)
    check(kinds(fri, 'not-filled').includes('ladder') && kinds(fri, 'not-filled').includes('quarter'), `A: ladder rows and the quarter sell do not fill: ${kinds(fri, 'not-filled')}`)
    check(BigInt(fri.high) >= price(find(fri.rows, 'take-profit')) && BigInt(fri.close) < price(find(fri.rows, 'quarter')), 'A: the high reaches the take-profit and the close is under the star price')
    check(d.sent === 'same', `A: the orders sent this morning are the plan's (sent ${d.sent})`)
    check((await get(`/ib/runs/${byLabel.get('A')!.id}/fills`)).every((f: any) => f.filledOn < yesterday), 'A: no fill is booked for the last day')
    check((await logOf('A')).some((e) => e.tradeDate === today && e.kind === 'morning') && (await refOf('A'))?.source === 'premarket', 'A: this morning is logged and its reference price stored')
    check((await notices('A')).some((n) => n.text.includes(head('A'))), 'A: the morning message is recorded as a notice')
    check(listed('A').pendingCount === 1, 'A: the runs list counts 1 pending day')
  }
  // B
  {
    const d = await detail('B')
    const [tue, wed, fri] = [s.P(3), s.P(2), yesterday]
    const dTue = day(d, tue), dWed = day(d, wed), dFri = day(d, fri)
    check(d.pendingCount === 2 && d.plan.blocked === null && d.sent === 'same', `B: pending ${d.pendingCount}, not blocked, sent ${d.sent}`)
    check(dTue?.open && dTue.flag === null && kinds(dTue, 'filled').join() === 'main', `B: ${tue} has an assumed main fill (${kinds(dTue, 'filled')})`)
    check(rowKind(dTue, 'take-profit') === 'uncertain', `B: ${tue}'s take-profit is uncertain`)
    check(dWed?.open && dWed.flag === 'no-close' && dWed.close === null, `B: ${wed} is flagged no-close`)
    check(dFri && dFri.open === false && dFri.flag === null && kinds(dFri, 'filled').length === 0 && rowKind(dFri, 'take-profit') === 'uncertain', `B: ${fri} is the quiet day, its take-profit uncertain`)
    check((await closeRow('B', wed)) === undefined && (await closeRow('B', fri)) !== undefined, `B: no stored close for ${wed}, one for ${fri}`)
    check(listed('B').pendingCount === 2, 'B: the runs list counts 2 pending days')
  }
  // C
  {
    const d = await detail('C')
    const fri = day(d, yesterday)
    check(fri?.open && fri.flag === null && kinds(fri, 'filled').sort().join() === 'quarter,take-profit', `C: ${yesterday} assumes the take-profit and the quarter sell filled`)
    check(d.books.shares === 0 && d.plan.blocked === 'unsettled' && d.plan.orders.length === 0 && d.pendingCount === 1, 'C: the assumed fills sell everything, the plan waits to be settled')
    const log = await logOf('C')
    check(log.filter((e) => e.tradeDate === today && e.kind === 'skipped').length === 1 && !log.some((e) => e.tradeDate === today && (e.kind === 'morning' || e.kind === 'resend')), 'C: one skipped row today, no orders')
    const ref = await refOf('C')
    check(ref !== null && ref.source === 'premarket', "C: today's reference price is stored")
    const text = (await notices('C')).at(-1)!.text // the newest notice of the run: this morning's
    check(text.startsWith(t('ib-skipped-unsettled', 'en', { name: byLabel.get('C')!.name, ticker: 'DEMOC', date: today })) && text.includes(`${yesterday}: `) && text.includes(t('ib-assumed-days-how-waiting', 'en')), 'C: the "cycle looks finished" notice lists the assumed day')
    check(listed('C').pendingCount === 1, 'C: the runs list counts 1 pending day')
  }
  // D
  {
    const d = await detail('D')
    check(d.pendingCount === 7 && d.plan.blocked === null && d.sent === 'differs', `D: pending ${d.pendingCount}, sent ${d.sent}`)
    const open = d.plan.assumedDays.filter((x: any) => x.open)
    check(open.length === 7 && open.every((x: any) => x.flag === null) && open.filter((x: any) => kinds(x, 'filled').length > 0).length >= 6, 'D: seven open days, no flag, an assumed fill on nearly all')
    const dates = open.map((x: any) => x.date)
    check(dates.every((x: string, i: number) => i === 0 || x > dates[i - 1]) && dates.at(-1) === yesterday, `D: the open days run up to ${yesterday}: ${dates.join(', ')}`)
    const text = (await notices('D')).map((n) => n.text).find((x) => x.includes(head('D')))
    check(text !== undefined, "D: this morning's message is recorded")
    const dayLines = text!.split('\n').filter((l) => /^\d{4}-\d{2}-\d{2}: /.test(l))
    check(dayLines.length === 5 && text!.includes(t('ib-assumed-older', 'en', { n: 3, from: s.P(8), to: s.P(6) })), "D: the message has the line for 3 older days and five full blocks")
    check(listed('D').pendingCount === 7, 'D: the runs list counts 7 pending days')
    check(d.fixed.differs.length > 0 && d.fixed.cancelled === null, `D: the stored orders differ from the plan and are not cancelled (${d.fixed.differs})`)
    const changed = t('ib-books-changed', 'en', { name: byLabel.get('D')!.name, ticker: 'DEMOD', date: today })
    check((await notices('D')).filter((n) => n.text.startsWith(changed)).length === 1 && (await logOf('D')).filter((e) => e.tradeDate === today && e.kind === 'changed').length === 1,
      'D: told once that the sent orders no longer match: one notice and one changed row')
  }
  // E
  {
    const d = await detail('E')
    const fri = day(d, yesterday)
    check(d.run.status === 'closed' && d.pendingCount === 1 && fri?.open && kinds(fri, 'filled').includes('main'), `E: closed run with ${yesterday} assumed`)
    check(listed('E')?.status === 'closed' && listed('E').pendingCount === 1, 'E: the runs list holds the closed run with its count 1')
    check(!(await logOf('E')).some((e) => e.tradeDate === today), 'E: no job ran for it today')
    check(!ibGroup.runs.some((r: any) => r.id === byLabel.get('E')!.id), 'E: a closed run is not on the dashboard')
  }
  // F
  {
    const d = await detail('F')
    const fri = day(d, yesterday)
    check(d.run.assumeFrom === yesterday && d.cycle.startDate === s.P(2) && d.cycle.startDate < d.run.assumeFrom, `F: assumes from ${yesterday}, the cycle started ${d.cycle.startDate}`)
    check(d.pendingCount === 1 && fri?.open && kinds(fri, 'filled')[0] === 'main' && !day(d, s.P(2)), `F: ${s.P(2)} is never assumed, ${yesterday} is`)
    check((await logOf('F')).some((e) => e.tradeDate === s.P(2) && e.kind === 'morning') && (await get(`/ib/runs/${byLabel.get('F')!.id}/fills`)).length === 0, `F: orders were sent on ${s.P(2)}, nothing is booked`)
    check(d.sent === 'same' && listed('F').pendingCount === 1, 'F: orders sent = plan; the runs list counts 1')
  }
  // The dashboard counts the assumed fills of every active run, with the same books as the run page.
  for (const l of ['A', 'B', 'C', 'D', 'F', 'G']) {
    const d = await detail(l)
    const row = ibGroup.runs.find((r: any) => r.id === byLabel.get(l)!.id)
    check(row !== undefined && row.shares === d.books.shares && row.cashCents === d.books.cashCents + d.books.surplusCents && row.waiting === d.pendingCount + d.waitingCount,
      `dashboard ${l}: ${d.books.shares} sh, cash ${centsS(row?.cashCents ?? 0)}, waiting ${row?.waiting} (${d.pendingCount} days + ${d.waitingCount} rows)`)
  }
  check(ibGroup.runs.length === 9 && dash.closesBehind === false, 'dashboard: nine active IB runs, closes up to date')
  await verifyScreenshots(s, byLabel.get('G')!, get, raw, listed('G'))
}
const rowKind = (d: any, kind: string): string => d.rows.find((r: any) => r.kind === kind)?.outcome

// ---- the table ------------------------------------------------------------------------------------------------------------------------
export async function describe(s: Shared, made: Made[], app: ReturnType<typeof createApp>, token: string, dbName: string): Promise<void> {
  const get = async (path: string): Promise<any> => (await app.request(`/api${path}`, { headers: { authorization: `Bearer ${token}` } })).json()
  console.log('\n=== seeded runs (database ' + dbName + '; today is ' + s.today + ', New York) ===')
  console.log('id  name                               ticker  look at')
  for (const m of made) console.log(`${String(m.id).padEnd(3)} ${m.name.padEnd(34)} ${m.ticker.padEnd(7)} ${m.look}`)
  console.log('\n=== figures the run pages show ===')
  for (const m of made) {
    if (m.label === 'K' || m.label === 'L') continue // MR and VR: the figures below are IB's
    const d = await get(`/ib/runs/${m.id}`)
    const b = d.books
    console.log(`\n[${m.label}] #${m.id} ${m.name} (${m.ticker}) status ${d.run.status}, cycle ${d.cycle.seq} from ${d.cycle.startDate}, assumeFrom ${d.run.assumeFrom}, fee ${d.run.costPpm} ppm`)
    console.log(`    books: ${b.shares} sh, avg ${money(b.avg)}, cash ${centsS(b.cashCents)}, value ${b.valueCents === null ? '-' : centsS(b.valueCents)}, fees ${centsS(b.runFeesCents)}; T ${d.plan.t}`)
    console.log(`    plan ${d.plan.date}: kind ${d.plan.kind}, blocked ${d.plan.blocked}, ${d.plan.orders.length} orders, sent ${d.sent}, pendingCount ${d.pendingCount}, notCountedYet ${d.plan.notCountedYet}`)
    for (const o of d.plan.orders.slice(0, 4)) console.log(`      order ${o.side} ${o.type} ${o.kind} ${o.shares} sh @ ${money(o.price)}`)
    if (d.plan.orders.length > 4) console.log(`      ... ${d.plan.orders.length - 4} more orders`)
    if (d.waitingCount > 0) {
      console.log(`    screenshot rows waiting: ${d.waitingCount}`)
      for (const r of shownRows((await get(`/ib/runs/${m.id}/pending/view`)).groups)) {
        const order = r.order === null ? 'no order' : `${r.order.kind} order`
        console.log(`      ${(r.label ?? '').padEnd(14)} ${r.filledOn}${r.dateRead ? '' : ' (no date read)'} ${r.side} ${r.shares} sh @ ${money(r.price)}; ${order}${r.dupPrice === null ? '' : `; possible duplicate of ${money(r.dupPrice)}`}`)
      }
    }
    for (const a of d.plan.assumedDays) {
      console.log(`    assumed day ${a.date}: close ${money(a.close)} high ${money(a.high)} flag ${a.flag} open ${a.open}`)
      const rows = a.rows.filter((r: any) => r.outcome !== 'not-filled')
      for (const r of rows) console.log(`      ${r.outcome.padEnd(10)} ${r.side} ${r.type} ${r.kind} ${r.shares} sh @ ${money(r.price)}${r.fillPrice === null ? '' : ` -> fills at ${money(r.fillPrice)}, fee ${centsS(r.feeCents)}`}`)
      const rest = a.rows.length - rows.length
      if (rest > 0) console.log(`      not-filled ${rest} other order${rest === 1 ? '' : 's'}`)
    }
  }
}

