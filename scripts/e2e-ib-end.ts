/**
 * The second half of the Infinite Buying e2e step (see e2e-ib.ts): the days from day 7 on. The split steps themselves live in e2e-ib-splits.ts.
 *   Day 8: the provider reports a 2-for-1 split, which the run assumes and the owner answers. Day 9: the orders on the split books, a resend, and all
 *   shares sold. Day 10 opens cycle 2 with the pool capped at 2000.00: the dashboard, a refused oversell, and cycle 1 as a record.
 *   Days 11 to 14: a split entered by hand, which cancels day 12's orders, and a split hold (two more closes halve).
 *   Day 14: paused after its orders, which are void, and resumed; day 15 sends orders again; paused after that close, and closed on day 16.
 */
import { nextTradingDay } from '../packages/calendar/src/index'
import { roundDiv } from '../packages/core/src/money'
import { ibBooks, type IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { jsonOf } from './e2e-ctx'
import { morning, orderLine, partsOf, sentOf } from './e2e-ib-assumed-kit'
import { cancelText, checkOrders, checkVoidDay, markOf, partsText } from './e2e-ib-day-kit'
import { D, POOL_CENTS, SPLITS, VOLATILITY_PPM, booksOn, head, linesOn, px, row, usd, type IbKit } from './e2e-ib-kit'
import { checkCycleOneClosed, checkProviderSplit, checkSplitByHand, checkSplitHolds, ordinaryMorning } from './e2e-ib-splits'

export async function checkIbEnd(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const runs = `/ib/runs/${id}`

  // ---- day 7: an ordinary morning; day 8: the provider's split ---------------------
  // The story books nothing for days 6, 7 and 8. Each is settled as nothing filled before the next morning, so that the orders sent on it
  // are not assumed filled and the books stay those of the ledger.
  await k.settle(D(6))
  await ordinaryMorning(k, D(7), 1)
  await k.settle(D(7))
  await checkProviderSplit(k)

  // ---- 9. day 9: the orders on the split books, and a resend ----------------------
  await k.settle(D(8))
  k.clock(D(9), '04:30')
  const sentBefore = k.texts().length
  const day9: any = await k.job(D(9))
  const msgs9 = k.texts().slice(sentBefore)
  const post = k.at(D(9))
  c.ok(day9.sent === 1 && day9.paused === 0 && day9.failed === 0 && msgs9.length === 1 && msgs9[0]!.includes(head(D(9), 1)) && k.extras.length === 1, `day 9: the split is recorded and answered, so the job sends the orders, with no button: ${JSON.stringify(day9)}`)
  c.ok(k.normalLines(D(9), false).every((l) => msgs9[0]!.includes(l)), `the message has the orders of the doubled position: ${k.normalLines(D(9), false).join(' | ')}`)
  const settled = (await k.detail()).plan
  c.ok(settled.provisional === false && settled.ref.source === 'premarket' && settled.ref.price === usd(k.PRE[D(9)]!).toString() && settled.assumedSplits.length === 0, 'the detail is final, at the pre-market price, with nothing assumed')

  const httpBefore = k.httpSent.length
  const logBefore = (await k.log()).length
  const resent = await k.send('POST', `${runs}/resend`, {})
  const resentBody = await jsonOf(resent)
  const logAfter = await k.log()
  c.ok(resent.status === 200 && resentBody.sent === true && k.httpSent.length === httpBefore + 1 && k.httpSent.at(-1)!.includes(head(D(9), 1)), 'POST /resend sends one message with the orders')
  c.ok(logAfter.length === logBefore + 1 && logAfter[0].kind === 'resend' && logAfter[0].id === resentBody.logId && logAfter[0].tradeDate === D(9), 'and writes one log row of kind resend')
  const noBody = await jsonOf(await k.send('POST', `${runs}/resend`, { send: false }))
  const logNoBody = await k.log()
  c.ok(noBody.sent === true && k.httpSent.length === httpBefore + 2 && logNoBody.length === logAfter.length + 1 && logNoBody[0].kind === 'resend', 'POST /resend reads no body: a body of { send: false } sends too')

  // ---- 10. everything sold: the next morning opens cycle 2 ------------------------
  k.clock(D(9), '10:00')
  // The sell-out ends cycle 1: the first request is asked to accept that (every earlier day is settled, so there is nothing to book with it).
  const fillsAsked = ((await k.get(`${runs}/fills`)) as any[]).length
  const asked = await k.send('POST', `${runs}/fills`, { side: 'sell', shares: post.b.shares, price: '5.75', filledOn: D(9) })
  const askedBody = await jsonOf(asked)
  c.ok(asked.status === 409 && /^[0-9a-f]{12}$/.test(askedBody.token) && JSON.stringify(askedBody) === JSON.stringify({ error: 'ib-cycle-ends', endsOn: D(10), seq: 1, book: [], token: askedBody.token, leaves: [] })
    && ((await k.get(`${runs}/fills`)) as any[]).length === fillsAsked,
  `a sell-out of ${post.b.shares} sh dated ${D(9)} -> 409 ib-cycle-ends (cycle 1 ends on ${D(10)}, nothing to book with it), nothing written`)
  await k.book('sell', post.b.shares, '5.75', D(9), undefined, { acceptCycleEnd: askedBody.token })
  const end = k.at()
  const reserve = end.b.cashCents
  const pool2 = Math.min(POOL_CENTS, reserve)
  const surplus2 = reserve - pool2
  c.ok(end.b.shares === 0 && surplus2 > 0, `all shares sold: the reserve is ${reserve}c, so the new pool is capped at ${pool2}c and ${surplus2}c is surplus`)
  k.clock(D(10), '04:30')
  const openBefore = k.texts().length
  const opened: any = await k.job(D(10))
  const openMsgs = k.texts().slice(openBefore)
  const r10 = usd(k.PRE[D(10)]!)
  const big = roundDiv(r10 * 1_100_000n, 100_000_000n) * 100n
  const unit2 = (BigInt(pool2) * 100n) / BigInt(SPLITS)
  const n2 = unit2 / big
  c.ok(opened.sent === 1 && opened.failed === 0 && openMsgs.length === 1 && openMsgs[0]!.includes(head(D(10), 2)) && openMsgs[0]!.includes(row('buy', 'loc', 'main', n2, big)), `day 10: a first-buy message for cycle 2, ${n2} sh @ ${px(big)}`)
  const cycles = (await k.get(`${runs}/cycles`)) as any[]
  c.ok(cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === D(10) && cycles[0].poolCents === pool2 && cycles[0].surplusCents === surplus2 && cycles[0].splits === SPLITS && cycles[0].ended === false
    && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === D(9), `GET /cycles: cycle 2 from ${D(10)} with pool ${pool2}c and surplus ${surplus2}c; cycle 1 ended ${D(9)}`)
  await checkCycleView(k, cycles, reserve - POOL_CENTS, [resentBody.logId, noBody.logId])
  const second = await k.detail()
  c.ok(second.cycle.seq === 2 && second.plan.kind === 'first-buy' && second.books.shares === 0 && second.books.cashCents === pool2 && second.books.surplusCents === surplus2, 'the run page shows cycle 2: first buy, pool as cash, the rest as surplus')

  // ---- 11. the dashboard, and an oversell ------------------------------------------
  k.clock(D(10), '10:00')
  await k.book('buy', Number(n2), '5.61', D(10), k.ledger.second)
  const cycle2: IbCycleParams = { startDate: D(10), poolCents: pool2, surplusCents: surplus2, splits: SPLITS, volatilityPpm: VOLATILITY_PPM, costPpm: 0 }
  const b2 = ibBooks(cycle2, k.ledger.second, [])
  await k.dash('in cycle 2', { shares: b2.shares, cashCents: b2.cashCents + surplus2, close: k.close(D(9)), closeDate: D(9) })
  const fillsBefore = ((await k.get(`${runs}/fills`)) as any[]).length
  const over = await k.send('POST', `${runs}/fills`, { side: 'sell', shares: b2.shares + 1, price: '5.61', filledOn: D(10) })
  const fillsAfter = ((await k.get(`${runs}/fills`)) as any[]).length
  c.ok(over.status === 422 && (await jsonOf(over)).error === 'ib-negative-shares' && fillsAfter === fillsBefore, `a sell of ${b2.shares + 1} sh against ${b2.shares} held -> 422 ib-negative-shares, nothing written`)

  // ---- 12. cycle 1 is a record; a split by hand in cycle 2 comes after it; a split hold
  await checkCycleOneClosed(k, [])
  // Days 11, 12 and 13 have nothing booked either: settled as nothing filled, each before the next morning.
  await ordinaryMorning(k, D(11), 2)
  await k.settle(D(11))
  await checkSplitByHand(k, cycle2)
  await checkCycleOneClosed(k, [{ effectiveOn: D(11), ratioNum: 3, ratioDen: 2, afterClose: false }], ['cancelled'])
  // Day 12 was cancelled: it is no assumed day, so there is nothing to settle for it.
  k.clock(D(12), '17:10')
  const kept = async () => JSON.stringify([await k.get(`${runs}/fills`), await k.repos.ibSettledDayRepo.listForRun(id)])
  const unsettled12 = await kept()
  const refused12 = await k.send('PUT', `${runs}/assumed/${D(12)}`, { fills: [] })
  c.ok(refused12.status === 422 && (await jsonOf(refused12)).error === 'ib-day-not-assumed' && (await kept()) === unsettled12,
    `PUT /api/ib/runs/:id/assumed/${D(12)} for the cancelled day -> 422 ib-day-not-assumed, nothing written`)
  const books2 = () => booksOn(cycle2, k.ledger.second, k.ledger.secondCorrections)
  await ordinaryMorning(k, D(13), 2)
  await checkOrders(k, D(13), k.texts().at(-1)!, linesOn(books2(), true))
  await checkVoidDay(k, D(12), books2().b, 'above-range')
  await k.settle(D(13))
  k.clock(D(13), '17:10')
  await checkVoidDay(k, D(12), books2().b, 'above-range')
  await checkSplitHolds(k, cycle2)

  // ---- 13. paused after the orders went out, resumed the same day ------------------------
  k.clock(D(14), '10:00')
  const [parts14, sent14] = [await partsText(k, D(14)), await sentOf(k, D(14))]
  const [webPause, textsPause] = [k.httpSent.length, k.texts().length]
  const pause = await k.send('PATCH', runs, { status: 'paused' })
  c.ok(pause.status === 200 && (await jsonOf(pause)).ok === true, 'PATCH status paused -> 200 ok')
  c.ok(JSON.stringify(k.httpSent.slice(webPause)) === JSON.stringify([cancelText(k, D(14), sent14, { cause: 'pause' })]) && k.texts().length === textsPause,
    `the pause sends one message, to cancel the ${sent14.length} orders sent today: ${k.httpSent.slice(webPause).join(' | ')}`)
  c.ok(JSON.stringify(await markOf(k, D(14))) === JSON.stringify({ tradeDate: D(14), by: { cause: 'pause' } }) && (await partsText(k, D(14))) === parts14
    && (await k.log()).find((e) => e.tradeDate === D(14))!.kind === 'cancelled', 'day 14 has its cancel mark and row, and its parts are as sent')
  const resume = await k.send('PATCH', runs, { status: 'active' })
  const same14 = await morning(k, D(14), false, '10:30')
  const resend14 = await k.send('POST', `${runs}/resend`, {})
  c.ok(resume.status === 200 && same14.counts.sent === 0 && same14.counts.failed === 0 && same14.msgs.length === 0 && resend14.status === 409 && (await jsonOf(resend14)).error === 'ib-nothing-to-send'
    && k.httpSent.length === webPause + 1 && (await partsText(k, D(14))) === parts14, 'resumed the same day: a pass sends nothing for it and "Resend" answers 409 ib-nothing-to-send')

  // The next trading morning plans as usual, without the void orders. Day 14's close would have filled its buys.
  k.CLOSE[D(14)] = '1.80'
  k.PRE[D(15)] = '1.82'
  await ordinaryMorning(k, D(15), 2)
  // The price of day 15 is far under the average price: the main row is capped at 1.15 x it and the sells are out of range.
  const { b: held, star } = books2()
  c.ok(held.shares === 26 && held.avg === usd('3.60') && star === usd('4.09'), `day 15 is planned on ${held.shares} sh at ${px(held.avg)}, star price ${px(star)}`)
  await checkOrders(k, D(15), k.texts().at(-1)!, [
    orderLine({ side: 'buy', type: 'loc', kind: 'main', price: usd('2.09').toString(), shares: 47, remarks: ['big-number'] }),
    orderLine({ side: 'sell', type: 'loc', kind: 'quarter', price: star.toString(), shares: 6, remarks: ['above-range'] }),
    orderLine({ side: 'sell', type: 'limit', kind: 'take-profit', price: usd('4.14').toString(), shares: 20, remarks: ['above-range'] }),
  ])
  await checkVoidDay(k, D(14), books2().b, 'above-range')

  // ---- 14. pause after the close (nothing to cancel), close --------------------------------
  k.clock(D(15), '17:00')
  const webLate = k.httpSent.length
  const late = await k.send('PATCH', runs, { status: 'paused' })
  c.ok(late.status === 200 && k.httpSent.length === webLate && (await markOf(k, D(15))) === null, 'paused after the close: 200, no message and no cancel mark')
  const quietBefore = k.texts().length
  const quiet: any = await k.job(D(16))
  const quietLog = (await k.log()).filter((e) => e.tradeDate === D(16))
  c.ok(quiet.paused === 1 && quiet.sent === 0 && quiet.failed === 0 && k.texts().length === quietBefore, 'day 16: the job sends nothing for the paused run')
  const again: any = await k.job(D(16))
  c.ok(quietLog.length === 1 && quietLog[0].kind === 'paused' && again.paused === 1 && again.failed === 0 && (await k.log()).filter((e) => e.tradeDate === D(16)).length === 1, 'and writes one paused row, also after a second pass')
  k.clock(D(16), '10:00')
  const blocked = await k.send('POST', `${runs}/resend`, {})
  c.ok(blocked.status === 409 && (await jsonOf(blocked)).error === 'ib-nothing-to-send', 'POST /resend for a paused run -> 409 ib-nothing-to-send')
  const closed = await k.send('PATCH', runs, { status: 'closed' })
  c.ok(closed.status === 200, 'the paused run closes -> 200')
  const after = ((await k.get('/ib/runs')) as any[]).find((r) => r.id === id)
  c.ok(after?.status === 'closed' && (await k.log()).every((e) => e.checkable === false), 'GET /api/ib/runs lists the run as closed, and no log row of a closed run is checkable')
}

const PAGE = 10
const thousandths = (t: string): number => Number(t.replace('.', ''))

/**
 * The run's cycle view over its routes, once cycle 2 exists: every cycle's days read ten a page, the figures of the list against its days,
 * the Close of an ended cycle's days against the next morning's logged last close, a day that was sent again, and the routes that are gone.
 * `resends` are the ids of the two resend rows of day 9, oldest first.
 */
async function checkCycleView(k: IbKit, cycles: any[], realized: number, resends: number[]): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const daysOf = async (seq: number): Promise<any[]> => {
    const days: any[] = []
    for (let total = 1; days.length < total;) {
      const page = (await k.get(`${runs}/cycles/${seq}/days?offset=${days.length}&limit=${PAGE}`)) as { days: any[]; total: number }
      if (page.days.length === 0) break
      total = page.total
      days.push(...page.days)
    }
    return days
  }
  const dayRoute = async (seq: number, date: string) => jsonOf(await k.send('GET', `${runs}/cycles/${seq}/days/${date}`))
  const byCycle = new Map<number, any[]>()
  for (const cycle of cycles) byCycle.set(cycle.seq, await daysOf(cycle.seq))

  for (const cycle of cycles) {
    const days = byCycle.get(cycle.seq)!
    const dates = days.map((d) => d.date)
    const first = (await k.get(`${runs}/cycles/${cycle.seq}/days?limit=${PAGE}`)) as { days: any[]; total: number }
    c.ok(cycle.days === days.length && cycle.days === first.total && days.length > 0 && first.days.length === Math.min(PAGE, days.length),
      `cycle ${cycle.seq}: the list says ${cycle.days} days, its days route has ${first.total} and a page holds at most ${PAGE}`)
    c.ok(dates.every((d, i) => i === 0 || dates[i - 1] > d) && new Set(dates).size === dates.length && days.every((d) => d.cycleSeq === cycle.seq),
      `cycle ${cycle.seq}: its ${days.length} days read ${PAGE} a page are newest first, each date once`)
    const heads = days.filter((d) => d.t !== null)
    const highest = heads.reduce<any>((m, d) => (m === null || thousandths(d.t) > thousandths(m.t) ? d : m), null)
    const reverse = days.filter((d) => d.kind === 'reverse').length
    c.ok((highest === null ? cycle.highestT === null : cycle.highestT === highest.t) && cycle.reverseDays === reverse,
      `cycle ${cycle.seq}: highest T ${cycle.highestT} is the greatest head T of its days and ${reverse} of them are reverse days`)
  }

  const one = cycles.find((x) => x.seq === 1)
  const oneDays = byCycle.get(1)!
  c.ok(one.ended === true && one.reverseDays > 0 && one.realizedCents === realized && one.realizedCents > 0,
    `cycle 1 is ended with a result of ${one.realizedCents}c (the reserve less the pool) and ${one.reverseDays} reverse days`)
  let withRow = 0
  const mismatches: string[] = []
  for (const day of oneDays) {
    const next = nextTradingDay(day.date)
    let row: any = null
    for (const seq of byCycle.keys()) {
      if (!byCycle.get(seq)!.some((d) => d.date === next)) continue
      const detail = await dayRoute(seq, next)
      row = detail.rows.find((r: any) => r.id === detail.headId) ?? null
    }
    if (row !== null) withRow++
    if (day.close !== (row === null ? null : row.state.lastClose)) mismatches.push(day.date)
  }
  c.ok(withRow > 0 && mismatches.length === 0, `cycle 1: the Close of each of its ${oneDays.length} days is the last close the next trading day's head row logged (${withRow} have one): ${mismatches.join(', ') || 'none differ'}`)

  const day9 = oneDays.find((d) => d.date === D(9))
  const detail9 = await dayRoute(1, D(9))
  const sentIds = detail9.rows.filter((r: any) => r.kind === 'morning' || r.kind === 'resend').map((r: any) => r.id)
  const parts9 = await partsOf(k, D(9))
  const listed9 = (['limit', 'close'] as const).map((name) => parts9.find((p) => p.part === name)!).map((p) => ({ part: p.part, at: new Date(p.fixedAt * 1000).toISOString(), price: usd(k.PRE[D(9)]!).toString(), source: 'premarket' }))
  c.ok(parts9.length === 2 && JSON.stringify(day9.sent) === JSON.stringify(listed9) && sentIds.length === 3 && sentIds.slice(1).join() === resends.join() && detail9.headId === resends[1]
    && detail9.rows.filter((r: any) => sentIds.includes(r.id)).map((r: any) => r.kind).join() === 'morning,resend,resend',
    `day 9 lists its two fixed parts in Sent (the two resends add none), and its detail's head row is the newest resend (${detail9.headId})`)
  const check = await k.send('GET', `${runs}/log/${detail9.headId}/check`)
  c.ok(detail9.rows.length >= 3 && detail9.rows.every((r: any) => r.checkable === false) && check.status === 409 && (await jsonOf(check)).error === 'ib-log-not-checkable',
    'the rows of a cycle 1 day are not checkable, and the check answers 409 ib-log-not-checkable')
  c.ok((await k.send('GET', `${runs}/log`)).status === 404, 'GET /api/ib/runs/:id/log (the paged daily log) -> 404: the route is gone')
}
