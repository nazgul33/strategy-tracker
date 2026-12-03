/**
 * The second half of the Infinite Buying e2e step (see e2e-ib.ts): the days from day 7 on. The split steps themselves live in e2e-ib-splits.ts.
 *   Day 8: the provider reports a 2-for-1 split, which the run assumes and the owner answers. Day 9: the orders on the split books, a resend, and all
 *   shares sold. Day 10 opens cycle 2 with the pool capped at 2000.00: the dashboard, a refused oversell, and cycle 1 as a record.
 *   Days 11 to 14: a split entered by hand and a split hold (two more closes halve). Then the run is paused, and closed on day 15.
 */
import { roundDiv } from '../packages/core/src/money'
import { ibBooks, type IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { jsonOf } from './e2e-ctx'
import { D, POOL_CENTS, SPLITS, VOLATILITY_PPM, head, px, row, usd, type IbKit } from './e2e-ib-kit'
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
  c.ok(day9.sent === 1 && day9.paused === 0 && msgs9.length === 1 && msgs9[0]!.includes(head(D(9), 1)) && k.extras.length === 1, `day 9: the split is recorded and answered, so the job sends the orders, with no button: ${JSON.stringify(day9)}`)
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
  await k.book('sell', post.b.shares, '5.75', D(9))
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
  c.ok(opened.sent === 1 && openMsgs.length === 1 && openMsgs[0]!.includes(head(D(10), 2)) && openMsgs[0]!.includes(row('buy', 'loc', 'main', n2, big)), `day 10: a first-buy message for cycle 2, ${n2} sh @ ${px(big)}`)
  const cycles = (await k.get(`${runs}/cycles`)) as any[]
  c.ok(cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === D(10) && cycles[0].poolCents === pool2 && cycles[0].surplusCents === surplus2 && cycles[0].splits === SPLITS && cycles[0].ended === false
    && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === D(9), `GET /cycles: cycle 2 from ${D(10)} with pool ${pool2}c and surplus ${surplus2}c; cycle 1 ended ${D(9)}`)
  const second = await k.detail()
  c.ok(second.cycle.seq === 2 && second.plan.kind === 'first-buy' && second.books.shares === 0 && second.books.cashCents === pool2 && second.books.surplusCents === surplus2, 'the run page shows cycle 2: first buy, pool as cash, the rest as surplus')

  // ---- 11. the dashboard, and an oversell ------------------------------------------
  k.clock(D(10), '10:00')
  await k.book('buy', Number(n2), '5.61', D(10), k.ledger.second)
  const cycle2: IbCycleParams = { startDate: D(10), poolCents: pool2, surplusCents: surplus2, splits: SPLITS, volatilityPpm: VOLATILITY_PPM }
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
  await checkCycleOneClosed(k, [{ effectiveOn: D(11), ratioNum: 3, ratioDen: 2 }])
  await k.settle(D(12))
  await ordinaryMorning(k, D(13), 2)
  await k.settle(D(13))
  await checkSplitHolds(k, cycle2)

  // ---- 13. pause, close --------------------------------------------------------------
  const pause = await k.send('PATCH', runs, { status: 'paused' })
  c.ok(pause.status === 200 && (await jsonOf(pause)).ok === true, 'PATCH status paused -> 200 ok')
  const quietBefore = k.texts().length
  const quiet: any = await k.job(D(15))
  const quietLog = (await k.log()).filter((e) => e.tradeDate === D(15))
  c.ok(quiet.paused === 1 && quiet.sent === 0 && k.texts().length === quietBefore, 'day 15: the job sends nothing for the paused run')
  const again: any = await k.job(D(15))
  c.ok(quietLog.length === 1 && quietLog[0].kind === 'paused' && again.paused === 1 && (await k.log()).filter((e) => e.tradeDate === D(15)).length === 1, 'and writes one paused row, also after a second pass')
  k.clock(D(15), '10:00')
  const blocked = await k.send('POST', `${runs}/resend`, {})
  c.ok(blocked.status === 409 && (await jsonOf(blocked)).error === 'ib-nothing-to-send', 'POST /resend for a paused run -> 409 ib-nothing-to-send')
  const closed = await k.send('PATCH', runs, { status: 'closed' })
  c.ok(closed.status === 200, 'the paused run closes -> 200')
  const after = ((await k.get('/ib/runs')) as any[]).find((r) => r.id === id)
  c.ok(after?.status === 'closed' && (await k.log()).every((e) => e.checkable === false), 'GET /api/ib/runs lists the run as closed, and no log row of a closed run is checkable')
}
