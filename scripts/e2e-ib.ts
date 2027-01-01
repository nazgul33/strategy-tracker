/**
 * Infinite Buying step of the operator e2e: one run on a ticker of its own (IBTQ: 20 splits, pool 2000.00, compounding off, cost 0)
 * through the real HTTP app, the real 04:30 job and the scratch database, over the trading days from Monday 2026-12-07.
 *   create -> first buy at the pre-market price -> first half -> second half -> reverse day 1 and 2 -> back to normal (no price at first)
 *   -> a fill typed late changes the plan and a log check says so -> a split the provider reports, assumed and answered -> everything sold,
 *   cycle 2 -> the dashboard, an oversell refused -> a split entered by hand, a split hold -> paused, closed.
 * The step owns the clock: it sets `now` and `today` on the HTTP deps (and wraps `send`) and restores all three when it ends.
 * Every expected price and count is computed here from the ledger of what the step booked, with the engine's exported functions
 * (e2e-ib-kit.ts); the steps from day 7 on live in e2e-ib-end.ts and e2e-ib-splits.ts.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { floorCents, roundDiv } from '../packages/core/src/money'
import { reverseStarPrice } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { morning, partsOf } from './e2e-ib-assumed-kit'
import { booksChanged, partsText } from './e2e-ib-day-kit'
import { checkIbEnd } from './e2e-ib-end'
import { D, NAME, POOL_CENTS, SPLITS, TICKER, UNIT, joined, makeIbKit, px, row, usd, type IbKit } from './e2e-ib-kit'

export async function checkIb(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeIbKit(c, dayDeps, httpDeps, sent)
  k.install()
  try {
    await openAndFirstBuy(k)
    await halvesAndReverse(k)
    await backToNormalAndLateFill(k)
    await checkIbEnd(k)
  } finally {
    k.restore()
  }
}

/** The 04:30 job of `day` (`morning` of e2e-ib-assumed-kit.ts: the new messages about IBTQ and the job's counts); it fails for no run, on every day. */
async function dayJob(k: IbKit, day: ISODate) {
  const res = await morning(k, day)
  k.c.ok(res.counts.failed === 0, `${day}: the 04:30 job failed for no run: ${JSON.stringify(res.counts)}`)
  return res
}

async function openAndFirstBuy(k: IbKit): Promise<void> {
  const { c } = k
  // ---- 1. create: listed under /ib/runs only, cycle 1 ------------------------
  k.clock(D(1), '04:00')
  const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: TICKER, poolCents: POOL_CENTS, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, 'POST /api/ib/runs IBTQ (20 splits, pool 2000.00, compounding off, cost 0) -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  k.state.id = id
  const listed = ((await k.get('/ib/runs')) as any[]).find((r) => r.id === id)
  c.ok(listed?.ticker === TICKER && listed.status === 'active' && listed.cycleSeq === 1 && listed.kind === 'first-buy' && listed.shares === 0 && listed.cashCents === POOL_CENTS
    && listed.costPpm === 0 && listed.settings.splits === 20 && listed.settings.compounding === false, `GET /api/ib/runs lists the run: cycle 1, first buy, 2000.00 cash, no shares: ${JSON.stringify(listed)}`)
  c.ok(!((await k.get('/mr/runs')) as any[]).some((r) => r.id === id) && !((await k.get('/vr/runs')) as any[]).some((r) => r.id === id), 'GET /api/mr/runs and GET /api/vr/runs do not list the IB run')
  const cycles = (await k.get(`/ib/runs/${id}/cycles`)) as any[]
  c.ok(cycles.length === 1 && cycles[0].seq === 1 && cycles[0].startDate === D(1) && cycles[0].poolCents === POOL_CENTS && cycles[0].surplusCents === 0
    && cycles[0].splits === 20 && cycles[0].costPpm === 0 && cycles[0].ended === false, `GET /cycles: cycle 1 from ${D(1)}, pool 2000.00, no surplus, fee rate 0, not ended`)
  const idle = await k.detail()
  c.ok(idle.plan.blocked === 'no-close' && idle.plan.orders.length === 0, 'before the first job no close is stored: the plan is blocked (no-close) and has no orders')

  // ---- 2. day 1, 04:30: the first buy at round_cent(R x 1.10), R the pre-market price
  const day1 = await dayJob(k, D(1))
  const r1 = usd(k.PRE[D(1)]!)
  const big = roundDiv(r1 * 1_100_000n, 100_000_000n) * 100n
  const n1 = UNIT / big
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1, `the job sent one new message on day 1: ${JSON.stringify(day1.counts)}`)
  const text1 = day1.msgs[0]!
  c.ok(px(big) === '$11.22' && text1.includes(row('buy', 'loc', 'main', n1, big)), `the message has the first-buy row: ${n1} sh @ ${px(big)} = round_cent(${px(r1)} x 1.10)`)
  c.ok(text1.includes(t('ib-ref-premarket', 'en', { price: px(r1) })) && !text1.toLowerCase().includes('provisional'), 'the message names the pre-market reference price and is not provisional')
  c.ok(text1.includes(row('buy', 'loc', 'ladder', 1, floorCents(UNIT / (n1 + 1n)))), `the ladder starts at floor_cent(100.00 / ${n1 + 1n}) = ${px(floorCents(UNIT / (n1 + 1n)))}`)
  k.clock(D(1), '10:00')
  const d1 = (await k.detail()).plan
  c.ok(d1.provisional === false && d1.kind === 'first-buy' && d1.ref.source === 'premarket' && d1.ref.price === r1.toString()
    && d1.orders[0].kind === 'main' && d1.orders[0].price === big.toString() && d1.orders[0].shares === Number(n1), 'the detail: the plan is not provisional, ref pre-market, main row as sent')
  const rowsBefore = await k.log()
  const textsBefore = k.texts().length
  const again: any = await k.job(D(1))
  c.ok(again.sent === 0 && again.failed === 0 && k.texts().length === textsBefore, 'a second pass of the job adds no message')
  c.ok(rowsBefore.length === 1 && rowsBefore[0].kind === 'morning' && rowsBefore[0].tradeDate === D(1) && (await k.log()).length === 1, 'and no log row: one morning row for day 1 after two passes')
}

async function halvesAndReverse(k: IbKit): Promise<void> {
  const { c } = k
  // ---- 3. day 2: first half (T 9.900) ---------------------------------------
  await k.book('buy', 99, '10.00', D(1))
  const day2 = await dayJob(k, D(2))
  const e2 = k.at(D(2))
  const text2 = joined(day2.msgs)
  c.ok(day2.msgs.length === 1 && e2.text === '9.900' && text2.includes(t('ib-t-line', 'en', { t: '9.900', splits: SPLITS })) && text2.includes(t('ib-mode', 'en', { mode: t('ib-day-first-half', 'en') })),
    'day 2 message: first half, T 9.900')
  c.ok(k.normalLines(D(2), true).every((l) => text2.includes(l)), `day 2 message has the star row, the average row, the quarter sell and the take-profit: ${k.normalLines(D(2), true).join(' | ')}`)
  c.ok(text2.includes(row('sell', 'limit', 'take-profit', 75, usd('11.50'))), 'the take-profit row is 75 sh at ceil_cent(10.00 x 1.15) = 11.50')
  const p2 = (await k.detail()).plan
  c.ok(p2.kind === 'first-half' && p2.t === '9.900' && p2.provisional === false, 'the detail agrees: first half, T 9.900')

  // ---- 4. day 3: second half, no average row ---------------------------------
  k.clock(D(2), '10:00')
  await k.book('buy', 10, '10.00', D(2))
  const day3 = await dayJob(k, D(3))
  const text3 = joined(day3.msgs)
  c.ok(k.at(D(3)).text === '10.900' && text3.includes(t('ib-mode', 'en', { mode: t('ib-day-second-half', 'en') })) && text3.includes(t('ib-t-line', 'en', { t: '10.900', splits: SPLITS })),
    'day 3 message: second half, T 10.900')
  c.ok(day3.msgs.length === 1 && k.normalLines(D(3), false).every((l) => text3.includes(l)) && !text3.includes(t('ib-kind-average', 'en')), 'day 3 message has the star row, the quarter sell and the take-profit, and no average row')

  // ---- 5. reverse mode: day 1 sells at the close and does not buy, day 2 sells and buys a quarter
  k.clock(D(3), '10:00')
  await k.book('buy', 85, '10.00', D(3))
  const e4 = k.at(D(4))
  c.ok(e4.b.shares === 194 && e4.text === '19.400', 'after the third buy T is 19.400, above N - 1 = 19')
  const day4 = await dayJob(k, D(4))
  const text4 = joined(day4.msgs)
  const qs = (2n * BigInt(e4.b.shares)) / BigInt(SPLITS)
  c.ok(day4.msgs.length === 1 && text4.includes(row('sell', 'moc', 'reverse-sell', qs, null)) && !text4.split('\n').some((l) => l.startsWith(t('ib-side-buy', 'en') + ' ')),
    `reverse day 1: one market-on-close sell of ${qs} sh and no buy`)
  const p4 = (await k.detail()).plan
  c.ok(p4.kind === 'reverse' && p4.mode === 'reverse' && p4.reverseDay === 1 && p4.reverseReason === 't' && p4.orders.length === 1 && p4.orders[0].type === 'moc' && p4.orders[0].price === null,
    'the detail: reverse day 1, entered because T is above N - 1, one MOC order')

  // The story books nothing for day 4: the day is settled as nothing filled, so its market-on-close sell is not assumed.
  await k.settle(D(4))
  const day5 = await dayJob(k, D(5))
  const text5 = joined(day5.msgs)
  const closes5 = [prevTradingDay(D(1)), D(1), D(2), D(3), D(4)].map((d) => k.close(d))
  const star5 = reverseStarPrice(closes5)
  const e5 = k.at(D(5))
  const nb = (BigInt(e5.b.cashCents) * 25n) / (star5 - 100n)
  c.ok(k.close(D(4)) * 1_000_000n < e5.b.avg * 850_000n && px(star5) === '$9.56', `closes are below the exit level (8.40 < 0.85 x ${px(e5.b.avg)}); the five-day mean is ${px(star5)}`)
  c.ok(day5.msgs.length === 1 && text5.includes(row('sell', 'loc', 'reverse-sell', qs, star5)) && text5.includes(row('buy', 'loc', 'reverse-buy', nb, star5 - 100n)) && nb === 1n,
    `reverse day 2: a LOC sell of ${qs} sh at ${px(star5)} and a quarter buy of ${nb} sh at the mean less 0.01 = ${px(star5 - 100n)}`)
  c.ok(text5.includes(t('ib-mode-reverse', 'en', { day: 2, since: D(4), why: t('ib-why-t', 'en') })) && (await k.detail()).plan.reverseDay === 2, 'the message and the detail say reverse day 2, since day 4, because T went above N - 1')
}

async function backToNormalAndLateFill(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  // ---- 6 + 7. a sell takes T to 19 or less, the close is above average x 0.85: normal again; no pre-market price that day
  k.clock(D(5), '10:00')
  await k.book('sell', 19, '9.60', D(5))
  const e6 = k.at(D(6))
  c.ok(e6.b.shares === 175 && e6.text === '17.500' && k.close(D(5)) * 1_000_000n > e6.b.avg * 850_000n, `after the sell T is ${e6.text} (19 or less) and the close ${px(k.close(D(5)))} is above ${px(e6.b.avg)} x 0.85`)
  // Day 6 has no pre-market price at 04:30: no price of today, no plan. The pass that finds one sends the orders.
  const day6 = await dayJob(k, D(6))
  const blocked = (await k.detail()).plan
  const noPrice = `${t('ib-skipped-no-price', 'en', { name: NAME, ticker: TICKER, date: D(6) })} ${t('ib-skipped-retry', 'en', { until: '15:00' })} ${t('ib-skipped-held', 'en')}`
  c.ok(day6.counts.skipped === 1 && day6.counts.sent === 0 && day6.msgs.length === 1 && day6.msgs[0] === noPrice, `day 6 at 04:30 has no price of today: the run is skipped with one message: ${day6.msgs[0]}`)
  c.ok(blocked.blocked === 'no-price' && blocked.orders.length === 0 && blocked.ref === null && (await partsOf(k, D(6))).length === 0 && (await k.repos.ibRefPriceRepo.get(k.ticker, D(6))) === null,
    'the plan is blocked no-price with no orders and no reference, no part is fixed and no price is stored')
  k.PRE[D(6)] = '9.55'
  const found = await morning(k, D(6), false, '05:00')
  const text6 = joined(found.msgs)
  const p6 = (await k.detail()).plan
  c.ok(found.counts.sent === 1 && found.counts.failed === 0 && found.msgs.length === 1 && p6.mode === 'normal' && p6.kind === 'second-half' && p6.reverseDay === 0
    && text6.includes(t('ib-mode', 'en', { mode: t('ib-day-second-half', 'en') })) && !text6.includes(t('ib-kind-reverse-sell', 'en')),
  'day 6: normal mode again (second half): the close is above the line, the cash buys a share and T is 17.500')
  c.ok(k.normalLines(D(6), false).every((l) => text6.includes(l)), `day 6 orders are the normal ones: ${k.normalLines(D(6), false).join(' | ')}`)
  c.ok(p6.ref.source === 'premarket' && p6.ref.price === usd('9.55').toString() && p6.provisional === false && text6.includes(t('ib-ref-premarket', 'en', { price: px(usd('9.55')) }))
    && (await k.repos.ibRefPriceRepo.get(k.ticker, D(6)))?.price === usd('9.55'),
  'the 05:00 pass found a pre-market price: it is stored, and the plan and the message are final on it')

  k.clock(D(6), '10:00')
  await k.dash('while cycle 1 holds shares', { shares: k.at().b.shares, cashCents: k.at().b.cashCents, close: k.close(D(5)), closeDate: D(5) })

  // ---- 8. a fill typed late: the plan changes, the log check of that morning no longer matches
  const logged = (await k.log()).find((e) => e.tradeDate === D(6) && e.kind === 'morning')
  const checkPath = `/ib/runs/${id}/log/${logged.id}/check`
  const control = await k.get(checkPath)
  c.ok(control.same === true && control.fields.length === 0 && control.ordersChanged === false, 'before the late fill the day-6 morning row checks out: same')
  const before = (await k.detail()).plan
  const parts6 = await partsText(k, D(6))
  const future = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '8.40', filledOn: D(7) })
  c.ok(future.status === 422 && (await jsonOf(future)).error === 'fill-date-in-future', 'a fill dated after today -> 422 fill-date-in-future')
  const early = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '8.40', filledOn: prevTradingDay(D(1)) })
  c.ok(early.status === 422 && (await jsonOf(early)).error === 'ib-before-start', 'a fill dated before the run started -> 422 ib-before-start')
  const [webLate, textsLate] = [k.httpSent.length, k.texts().length]
  await k.book('buy', 1, '8.40', D(4))
  c.ok(joined(k.httpSent.slice(webLate)) === booksChanged(k, D(6)) && k.texts().length === textsLate,
    `the late fill changes the books the sent orders stand on: one plain notice and no second orders message: ${k.httpSent.slice(webLate).join(' | ')}`)
  c.ok((await partsText(k, D(6))) === parts6 && (await k.detail()).sent === 'differs', 'the parts of day 6 are as they were sent, and the run page says they differ')
  const now = k.at(D(6))
  const after = (await k.detail()).plan
  c.ok(before.shares === 175 && after.shares === 176 && after.shares === now.b.shares && after.avg === now.b.avg.toString() && after.t === now.text && after.t !== before.t && after.avg !== before.avg,
    `the late buy dated day 4 changes the day-6 plan: shares ${before.shares} -> ${after.shares}, T ${before.t} -> ${after.t}`)
  const changed = await k.get(checkPath)
  c.ok(changed.same === false && changed.fields.some((f: any) => f.field === 'shares' && f.logged === '175' && f.now === '176') && changed.fields.some((f: any) => f.field === 't')
    && changed.now.shares === 176, `GET /log/:id/check on the day-6 morning row: same false, fields ${changed.fields.map((f: any) => f.field).join(', ')}`)
  const sameDay = (await k.log()).filter((e) => e.tradeDate === D(6))
  c.ok(sameDay.map((e) => e.kind).join() === 'changed,morning,skipped' && sameDay[1].id === logged.id && sameDay[0].orders.length === 0,
    'the log of day 6 is untouched by the late fill: the skipped row, the morning row, and the changed row of the notice, which carries no orders')
}
