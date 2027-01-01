/** The cycle-end half of the G5 fills step (see e2e-ib-fills.ts): a sell-out that books the open days with it, and one that a flagged day refuses. */
import { formatUsd } from '../packages/core/src/money'
import type { IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { jsonOf } from './e2e-ctx'
import { filledKinds, logOf, morning, sentOf, usd } from './e2e-ib-assumed-kit'
import { call, fillsOf, marksOf } from './e2e-ib-capture-kit'
import { linesText } from './e2e-ib-day-kit'
import { cycle1, eve, F, heldOf, lf, mark, NOTHING, reserveOf, wireFill } from './e2e-ib-fills-kit'
import { dayBlock, firstBuyOrders, normalOrders, ordersMessage } from './e2e-ib-fills-msg'
import { SPLITS, VOLATILITY_PPM, type IbKit } from './e2e-ib-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const TOKEN = /^[0-9a-f]{12}$/
const POOL_CENTS = 200_000n

export async function checkFillsEnd(k: IbKit): Promise<void> {
  const cycle2 = await sellOutBooksDays(k)
  await flaggedBlocksEnd(k, cycle2)
}

// ---- 6. a sell-out dated after two open assumed days ------------------------------------------------------------------------------------------
async function sellOutBooksDays(k: IbKit): Promise<IbCycleParams> {
  const { c } = k
  const ledger = k.ledger.fills
  const close = usd('38.00')
  await eve(k, F(4))
  // Day 3's orders were planned on the fills before it; day 4's on those before it too, but not on the sale the owner booked for day 3 during
  // day 4: a day's orders are stored once, and they are what is judged.
  const plan3 = normalOrders(cycle1, ledger.filter((f) => f.filledOn < F(3)), F(3))
  const plan4 = normalOrders(cycle1, ledger.filter((f) => f.side !== 'sell'), F(4))
  const [main4, average4, ladder4, , tp4] = plan4 as [typeof plan4[0], typeof plan4[0], typeof plan4[0], typeof plan4[0], typeof plan4[0]]
  c.ok(tp4.kind === 'take-profit' && main4.shares === 1 && average4.shares === 1 && plan4.length === 5 && linesText(await sentOf(k, F(4))) === linesText(plan4), `day 4's orders: ${plan4.map((o) => `${o.kind} ${o.shares}`).join(', ')}`)
  // The high 50.00 of day 4 reaches the take-profit (a sell before the close) and the close 33.00 fills the main, average and ladder rows.
  lf(k, 'sell', tp4.shares, formatUsd(BigInt(tp4.price!)), F(4), 'before-close')
  lf(k, 'buy', main4.shares, '33.00', F(4))
  lf(k, 'buy', average4.shares, '33.00', F(4))
  lf(k, 'buy', ladder4.shares, '33.00', F(4))
  const day5 = await morning(k, F(5))
  k.clock(F(5), '10:00')
  const block3 = dayBlock(F(3), '38.00', plan3, { main: close, average: close, 'take-profit': 'booked' })
  const close4 = usd('33.00')
  const block4 = dayBlock(F(4), '33.00', plan4, { main: close4, average: close4, ladder: close4, 'take-profit': BigInt(tp4.price!) })
  c.ok(day5.counts.sent === 1 && same(day5.msgs, [ordersMessage({
    date: F(5), cycle: 1, params: cycle1, fills: ledger, last: '$33.00', ref: '$33.00', blocks: [block3, block4], orders: normalOrders(cycle1, ledger, F(5)),
  })]), 'day 5: one message, whole: day 3 (its take-profit booked by the owner) and day 4 (its take-profit filled at 45.24) explained as assumed')

  // The fills these two days book, from the story's own tables: a take-profit reached in the day comes before the buys at the close.
  const buy = (o: typeof main4, price = close) => ({ side: 'buy', kind: o.kind, shares: o.shares, price: price.toString() })
  const book = [
    { date: F(3), fills: [buy(plan3[0]!), buy(plan3[1]!)] },
    { date: F(4), fills: [{ side: 'sell', kind: 'take-profit', shares: tp4.shares, price: tp4.price }, buy(main4, close4), buy(average4, close4), buy(ladder4, close4)] },
  ]
  const detail = await k.detail()
  const shares = heldOf(ledger)
  const booked = heldOf(((await fillsOf(k)) as any[]).map((f) => ({ ...f, price: 0n })))
  c.ok(filledKinds(detail.plan.assumedDays.find((d: any) => d.date === F(3))).join() === 'main,average' && filledKinds(detail.plan.assumedDays.find((d: any) => d.date === F(4))).join() === 'main,average,ladder,take-profit'
    && detail.pendingCount === 2 && detail.books.shares === shares && booked === shares && shares > 0,
  `days 3 and 4 are open assumed days (day 3 two buys; day 4 a take-profit sell before the close and three buys at it) whose fills net to nothing: the books count ${shares} sh, the booked ones ${booked}`)

  const sale = { side: 'sell', shares, price: '44.00', filledOn: F(5) }
  const fillsBefore = (await fillsOf(k)).length
  const marksBefore = await marksOf(k)
  const sentAsk = mark(k)
  const asked = await call(k, 'POST', '/fills', sale)
  const askedBody = await jsonOf(asked)
  c.ok(asked.status === 409 && TOKEN.test(askedBody.token) && same(askedBody, { error: 'ib-cycle-ends', endsOn: F(6), seq: 1, book, token: askedBody.token, leaves: [] }) && (await fillsOf(k)).length === fillsBefore && same(await marksOf(k), marksBefore)
    && ((await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]).length === 1 && same(sentAsk(), NOTHING),
  `a typed sell of all ${shares} sh dated ${F(5)} -> 409 ib-cycle-ends: it ends cycle 1 on ${F(6)} and books days 3 and 4 (the fills the story's tables give); nothing is written or sent`)

  const sentAccept = mark(k)
  const accepted = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: askedBody.token })
  const acceptedBody = await jsonOf(accepted)
  const sell = lf(k, 'sell', shares, '44.00', F(5))
  const fills = await fillsOf(k)
  const assumed = fills.filter((f) => f.source === 'assumed' && (f.filledOn === F(3) || f.filledOn === F(4))).reverse().map(wireFill)
  const marks = await marksOf(k)
  const last = (await k.detail()).lastSettle
  const typed = fills.find((f) => f.id === acceptedBody.id)
  c.ok(accepted.status === 201 && Object.keys(acceptedBody).join() === 'id' && same(sentAccept(), NOTHING) && fills.length === fillsBefore + 1 + assumed.length && same(assumed, book.flatMap((d) => d.fills))
    && marks.includes(`${F(3)} assumed`) && marks.includes(`${F(4)} assumed`) && typed?.source === 'manual' && typed.side === 'sell' && typed.shares === sell.shares && typed.orderKind === null
    && last.how === 'close' && last.undoable === false && last.blockedBy === 'ended-cycle',
  `the same request with acceptCycleEnd -> 201, nothing sent: the sell-out and both days are booked (the days' fills with source assumed, both days marked), and the end is a record that cannot be undone: ${JSON.stringify(last)}`)

  // The next order day's job opens cycle 2 on those books: the pool is capped at 2000.00 and the rest of the reserve is surplus.
  await eve(k, F(5))
  const reserve = reserveOf(POOL_CENTS, ledger)
  const pool2 = reserve < POOL_CENTS ? reserve : POOL_CENTS
  const cycle2: IbCycleParams = { startDate: F(6), poolCents: Number(pool2), surplusCents: Number(reserve - pool2), splits: SPLITS, volatilityPpm: VOLATILITY_PPM, costPpm: 0 }
  const day6 = await morning(k, F(6))
  const cycles = (await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]
  const fresh = await k.detail()
  const row6 = (await logOf(k, F(6), 'morning'))[0]
  c.ok(day6.counts.sent === 1 && same(day6.msgs, [ordersMessage({ date: F(6), cycle: 2, params: cycle2, fills: [], last: '$38.00', ref: '$38.00', orders: firstBuyOrders(usd('38.00')) })])
    && same(row6.orders, fresh.plan.orders) && fresh.cycle.seq === 2
    && cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === F(6) && BigInt(cycles[0].poolCents) === pool2 && BigInt(cycles[0].surplusCents) === reserve - pool2
    && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === F(5),
  `day 6: the job opens cycle 2 on the booked books (pool ${pool2}c, surplus ${reserve - pool2}c) and sends its first buy, one message, whole: 2 sh at 41.80, the logged row's orders are the plan's`)
  return cycle2
}

// ---- 7. a sell-out with an earlier flagged day -----------------------------------------------------------------------------------------------
async function flaggedBlocksEnd(k: IbKit, cycle2: IbCycleParams): Promise<void> {
  const { c } = k
  const ledger2 = k.ledger.second
  await eve(k, F(6))
  const plan6 = firstBuyOrders(usd('38.00'))
  lf(k, 'buy', 2, '40.00', F(6), undefined, ledger2)
  const day7 = await morning(k, F(7))
  c.ok(day7.counts.sent === 1 && same(day7.msgs, [ordersMessage({
    date: F(7), cycle: 2, params: cycle2, fills: ledger2, last: '$40.00', ref: '$40.00', blocks: [dayBlock(F(6), '40.00', plan6, { main: usd('40.00') })], orders: normalOrders(cycle2, ledger2, F(7)),
  })]), 'day 7: one message, whole: day 6 explained as assumed (the first buy of 2 sh filled at 40.00), the orders on the two assumed shares')
  await eve(k, F(7))
  const both = await k.detail()
  c.ok(both.pendingCount === 2 && both.books.shares === 0 && both.plan.blocked === 'unsettled' && filledKinds(both.plan.assumedDays.find((d: any) => d.date === F(7))).join() === 'take-profit',
    'cycle 2: day 6 assumes a buy of 2 sh and day 7 a sell of 2 sh (its take-profit): two days pending, and the plan of day 8 waits to be settled')

  // A buy of one share typed for day 6 replaces day 6's two: day 7's sell has nothing to sell.
  const sentTyped = mark(k)
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: 1, price: '40.00', filledOn: F(6) })
  ledger2.length = 0
  lf(k, 'buy', 1, '40.00', F(6), undefined, ledger2)
  const flagged = (await k.detail()).plan.assumedDays.find((d: any) => d.date === F(7))
  c.ok(typed.status === 201 && flagged.flag === 'misfit' && flagged.open === true && same(sentTyped(), NOTHING), 'POST /fills dated day 6 -> 201, nothing sent: day 7 is flagged misfit (its sell of 2 sh does not fit 1 sh)')
  const day8 = await morning(k, F(8))
  k.clock(F(8), '10:00')
  c.ok(day8.counts.sent === 1 && same(day8.msgs, [ordersMessage({
    date: F(8), cycle: 2, params: cycle2, fills: ledger2, last: '$45.80', ref: '$45.80', flagged: F(7), orders: normalOrders(cycle2, ledger2, F(8)),
  })]), 'day 8: one message, whole: the line that says the books cannot carry what the close implies for day 7 and that nothing is assumed for it, the orders on the one booked share')

  const sale = { side: 'sell', shares: 1, price: '44.00', filledOn: F(8) }
  const fillsBefore = (await fillsOf(k)).length
  const marksBefore = await marksOf(k)
  const blockedBody = { error: 'ib-cycle-end-blocked', endsOn: F(9), seq: 2, days: [{ date: F(7), why: 'flagged', flag: 'misfit' }] }
  const sentBlocked = mark(k)
  const plain = await call(k, 'POST', '/fills', sale)
  // A well-formed token no warning gave: the refusal does not depend on what is accepted.
  const flagged422 = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: '000000000000' })
  c.ok(plain.status === 422 && same(await jsonOf(plain), blockedBody) && flagged422.status === 422 && same(await jsonOf(flagged422), blockedBody)
    && (await fillsOf(k)).length === fillsBefore && same(await marksOf(k), marksBefore) && same(sentBlocked(), NOTHING),
  `a typed sell-out of the 1 sh dated ${F(8)} -> 422 ib-cycle-end-blocked, asked to accept or not (not 409 ib-cycle-ends): day 7 is flagged and cannot be booked as assumed; nothing is written or sent`)

  const settled = await call(k, 'PUT', `/assumed/${F(7)}`, { fills: [] })
  c.ok(settled.status === 201 && same(await jsonOf(settled), { ids: [], orders: null }) && (await marksOf(k)).some((m) => m === `${F(7)} manual`) && !(await k.detail()).plan.assumedDays.some((d: any) => d.date === F(7))
    && same(sentBlocked(), NOTHING), '"Edit and book" for day 7 with no fills -> 201 with orders null, nothing sent: the day is settled by hand')
  const asked = await call(k, 'POST', '/fills', sale)
  const askedBody = await jsonOf(asked)
  c.ok(asked.status === 409 && TOKEN.test(askedBody.token) && same(askedBody, { error: 'ib-cycle-ends', endsOn: F(9), seq: 2, book: [], token: askedBody.token, leaves: [] }) && (await fillsOf(k)).length === fillsBefore && same(sentBlocked(), NOTHING),
    'the same sell-out now asks for the cycle end instead: 409 ib-cycle-ends with no day to book')
  const accepted = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: askedBody.token })
  const acceptedBody = (await jsonOf(accepted)) as { id: number }
  const sold = acceptedBody.id
  const removed = await call(k, 'DELETE', `/fills/${sold}`)
  c.ok(accepted.status === 201 && same({ ...acceptedBody, id: typeof sold }, { id: 'number' }) && (await fillsOf(k)).length === fillsBefore + 1 && removed.status === 422 && same(await jsonOf(removed), { error: 'ib-cycle-closed' }) && same(sentBlocked(), NOTHING),
    'accepted -> 201, nothing sent, and cycle 2 is locked: deleting the sale -> 422 ib-cycle-closed')
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
}
