/**
 * The second half of the Infinite Buying e2e step (see e2e-ib.ts): a split hold answered by a correction, a resend, the end of the cycle and
 * the next one, the dashboard, a pause, an oversell and the close of the run.
 *   Day 9 (the closes of days 7 and 8 are 9.00 and 4.50) is held for a split at 04:30; a 2:1 split dated day 8 answers it, the 05:00 pass of the job
 *   sends the day's orders, a resend writes a `resend` row. All shares are sold on day 9; day 10 opens cycle 2 with the pool capped at 2000.00.
 */
import { roundDiv } from '../packages/core/src/money'
import { ibBooks, splitBand, type IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import { D, POOL_CENTS, SPLITS, TICKER, VOLATILITY_PPM, px, row, usd, type IbKit } from './e2e-ib-kit'

const NAME = 'E2E IB'
const head = (date: string, cycle: number): string => t('ib-orders-head', 'en', { name: NAME, ticker: TICKER, date, cycle })

export async function checkIbEnd(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const runs = `/ib/runs/${id}`

  // ---- days 7 and 8: ordinary mornings ---------------------------------------
  for (const day of [D(7), D(8)]) {
    k.clock(day, '04:30')
    const before = k.texts().length
    const counts: any = await k.job(day)
    c.ok(counts.sent === 1 && k.texts().length === before + 1 && k.texts().at(-1)!.includes(head(day, 1)), `the job sent the orders of ${day}`)
  }

  // ---- 9. day 9: the close halved -> a split hold -------------------------------
  const closeBefore = k.close(D(7))
  const closeLast = k.close(D(8))
  const band = splitBand(closeBefore, closeLast)
  c.ok(band?.ratioNum === 2 && band.ratioDen === 1, `the engine reads ${px(closeBefore)} -> ${px(closeLast)} as a 2:1 split`)
  k.clock(D(9), '04:30')
  const sentBefore = k.texts().length
  const held: any = await k.job(D(9))
  const splitMsgs = k.texts().slice(sentBefore)
  c.ok(held.paused === 1 && held.sent === 0 && splitMsgs.length === 1, `the job paused the run for a split and sent one message: ${JSON.stringify(held)}`)
  c.ok(!splitMsgs[0]!.includes(head(D(9), 1)) && splitMsgs[0]!.includes(t('ib-split-head', 'en', { name: NAME, ticker: TICKER }))
    && splitMsgs[0]!.includes(t('ib-split-closes', 'en', { prevDate: D(7), prevClose: px(closeBefore), lastDate: D(8), lastClose: px(closeLast) })), 'the message is the split message, not an orders message')
  const d9 = await k.detail()
  c.ok(d9.run.status === 'paused' && d9.run.holdReason === 'split-suspected' && d9.plan.blocked === 'paused' && d9.plan.orders.length === 0, 'the run is paused with holdReason split-suspected and the plan has no orders')
  c.ok(d9.splitHold.prevDate === D(7) && d9.splitHold.lastDate === D(8) && d9.splitHold.suggested.ratioNum === 2 && d9.splitHold.suggested.ratioDen === 1, 'the detail suggests the 2:1 split from the two closes')
  const log9 = (await k.log()).filter((e) => e.tradeDate === D(9))
  c.ok(log9.length === 1 && log9[0].kind === 'paused', 'day 9 has one log row, of kind paused, and no morning row')
  const resume = await k.send('PATCH', runs, { status: 'active' })
  c.ok(resume.status === 409 && (await jsonOf(resume)).error === 'ib-split-hold', 'PATCH status active while held for a split -> 409 ib-split-hold')

  const preSplit = k.at()
  c.ok(await k.recordOwnerSplit(D(8), 2, 1), `the owner's 2:1 split of ${D(8)} is recorded`)
  const answered = await k.send('POST', `${runs}/corrections`, { kind: 'split', ratioNum: 2, ratioDen: 1, effectiveOn: D(8) })
  c.ok(answered.status === 201, `POST /corrections split 2:1 effective ${D(8)} -> 201`)
  k.ledger.corrections.push({ id: 1, kind: 'split', effectiveOn: D(8), ratioNum: 2, ratioDen: 1 })
  const post = k.at(D(9))
  const answeredDetail = await k.detail()
  const sells = answeredDetail.plan.orders.filter((o: any) => o.side === 'sell').reduce((n: number, o: any) => n + o.shares, 0)
  c.ok(answeredDetail.run.status === 'active' && answeredDetail.run.holdReason === null && answeredDetail.plan.blocked === null && answeredDetail.plan.orders.length > 0, 'the correction resumes the run: active, no hold, the plan has orders')
  c.ok(post.b.shares === preSplit.b.shares * 2 && answeredDetail.books.shares === post.b.shares && sells === post.b.shares && answeredDetail.plan.avg === post.b.avg.toString() && answeredDetail.plan.t === preSplit.text,
    `the orders are for the doubled position: ${preSplit.b.shares} -> ${post.b.shares} sh (sells add up to ${sells}), average ${px(preSplit.b.avg)} -> ${px(post.b.avg)}, T unchanged at ${post.text}`)
  c.ok(answeredDetail.plan.provisional === true, 'until the job stores the day\'s reference price the plan is provisional')

  k.clock(D(9), '05:00')
  const retryBefore = k.texts().length
  const retry: any = await k.job(D(9))
  const retried = k.texts().slice(retryBefore)
  c.ok(retry.sent === 1 && retried.length === 1 && retried[0]!.includes(head(D(9), 1)) && retried[0]!.includes(t('ib-ref-premarket', 'en', { price: px(usd(k.PRE[D(9)]!)) })), 'the 05:00 pass sends the orders of day 9 with the pre-market price')
  c.ok(k.normalLines(D(9), false).every((l) => retried[0]!.includes(l)), `the message has the doubled orders: ${k.normalLines(D(9), false).join(' | ')}`)
  const settled = (await k.detail()).plan
  c.ok(settled.provisional === false && settled.ref.source === 'premarket', 'the detail is final now')

  const httpBefore = k.httpSent.length
  const logBefore = (await k.log()).length
  const resent = await k.send('POST', `${runs}/resend`, {})
  const resentBody = await jsonOf(resent)
  const logAfter = await k.log()
  c.ok(resent.status === 200 && resentBody.sent === true && k.httpSent.length === httpBefore + 1 && k.httpSent.at(-1)!.includes(head(D(9), 1)), 'POST /resend sends one message with the orders')
  c.ok(logAfter.length === logBefore + 1 && logAfter[0].kind === 'resend' && logAfter[0].id === resentBody.logId && logAfter[0].tradeDate === D(9), 'and writes one log row of kind resend')
  const saved = await jsonOf(await k.send('POST', `${runs}/resend`, { send: false }))
  const logSaved = await k.log()
  c.ok(saved.sent === false && k.httpSent.length === httpBefore + 1 && logSaved.length === logAfter.length + 1 && logSaved[0].kind === 'resend', 'POST /resend { send: false } writes a row and sends nothing')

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

  // ---- 11. the dashboard ---------------------------------------------------------
  k.clock(D(10), '10:00')
  await k.book('buy', Number(n2), '5.61', D(10), k.ledger.second)
  const cycle2: IbCycleParams = { startDate: D(10), poolCents: pool2, surplusCents: surplus2, splits: SPLITS, volatilityPpm: VOLATILITY_PPM }
  const b2 = ibBooks(cycle2, k.ledger.second, [])
  await k.dash('in cycle 2', { shares: b2.shares, cashCents: b2.cashCents + surplus2, close: k.close(D(9)), closeDate: D(9) })

  // ---- 12. pause, an oversell, close ---------------------------------------------
  const fillsBefore = ((await k.get(`${runs}/fills`)) as any[]).length
  const over = await k.send('POST', `${runs}/fills`, { side: 'sell', shares: b2.shares + 1, price: '5.61', filledOn: D(10) })
  const fillsAfter = ((await k.get(`${runs}/fills`)) as any[]).length
  c.ok(over.status === 422 && (await jsonOf(over)).error === 'ib-negative-shares' && fillsAfter === fillsBefore, `a sell of ${b2.shares + 1} sh against ${b2.shares} held -> 422 ib-negative-shares, nothing written`)
  const pause = await k.send('PATCH', runs, { status: 'paused' })
  c.ok(pause.status === 200 && (await jsonOf(pause)).ok === true, 'PATCH status paused -> 200 ok')
  const quietBefore = k.texts().length
  const quiet: any = await k.job(D(11))
  const quietLog = (await k.log()).filter((e) => e.tradeDate === D(11))
  c.ok(quiet.paused === 1 && quiet.sent === 0 && k.texts().length === quietBefore, 'day 11: the job sends nothing for the paused run')
  const again: any = await k.job(D(11))
  c.ok(quietLog.length === 1 && quietLog[0].kind === 'paused' && again.paused === 1 && (await k.log()).filter((e) => e.tradeDate === D(11)).length === 1, 'and writes one paused row, also after a second pass')
  k.clock(D(11), '10:00')
  const blocked = await k.send('POST', `${runs}/resend`, {})
  c.ok(blocked.status === 409 && (await jsonOf(blocked)).error === 'ib-nothing-to-send', 'POST /resend for a paused run -> 409 ib-nothing-to-send')
  const closed = await k.send('PATCH', runs, { status: 'closed' })
  c.ok(closed.status === 200, 'the paused run closes -> 200')
  const after = ((await k.get('/ib/runs')) as any[]).find((r) => r.id === id)
  c.ok(after?.status === 'closed', 'GET /api/ib/runs lists the run as closed')
}
