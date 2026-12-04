/** The cycle-end half of the G5 fills step (see e2e-ib-fills.ts): a sell-out that books the open days with it, and one that a flagged day refuses. */
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import { filledKinds, morning } from './e2e-ib-assumed-kit'
import { call, fillsOf, marksOf } from './e2e-ib-capture-kit'
import { eve, F, FV, FV_NAME, wireFill } from './e2e-ib-fills-kit'
import type { IbKit } from './e2e-ib-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkFillsEnd(k: IbKit): Promise<void> {
  await sellOutBooksDays(k)
  await flaggedBlocksEnd(k)
}

// ---- 6. a sell-out dated after two open assumed days ------------------------------------------------------------------------------------------
async function sellOutBooksDays(k: IbKit): Promise<void> {
  const { c } = k
  await eve(k, F(4))
  await morning(k, F(5))
  k.clock(F(5), '10:00')
  const detail = await k.detail()
  const days = detail.plan.assumedDays.filter((d: any) => d.date === F(3) || d.date === F(4)).sort((a: any, b: any) => (a.date < b.date ? -1 : 1))
  // A day's fills are numbered by place: a take-profit reached in the day comes before the buys at the close.
  const book = days.map((d: any) => ({
    date: d.date,
    fills: [...d.rows.filter((r: any) => r.outcome === 'filled' && r.kind === 'take-profit'), ...d.rows.filter((r: any) => r.outcome === 'filled' && r.kind !== 'take-profit')]
      .map((r: any) => ({ side: r.side, kind: r.kind, shares: r.shares, price: String(r.fillPrice) })),
  }))
  const shares = detail.books.shares
  const booked = (await fillsOf(k)).reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)
  c.ok(days.length === 2 && filledKinds(days[0]).join() === 'main,average' && filledKinds(days[1]).join() === 'main,average,take-profit' && detail.pendingCount === 2 && shares === booked && shares > 0,
    `days 3 and 4 are open assumed days (day 3 two buys; day 4 a take-profit sell before the close and two buys at it) whose fills net to nothing: the books count ${shares} sh, the booked ${booked}`)

  const sale = { side: 'sell', shares, price: '44.00', filledOn: F(5) }
  const fillsBefore = (await fillsOf(k)).length
  const marksBefore = await marksOf(k)
  const asked = await call(k, 'POST', '/fills', sale)
  c.ok(asked.status === 409 && same(await jsonOf(asked), { error: 'ib-cycle-ends', endsOn: F(6), seq: 1, book }) && (await fillsOf(k)).length === fillsBefore && same(await marksOf(k), marksBefore)
    && ((await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]).length === 1,
  `a typed sell of all ${shares} sh dated ${F(5)} -> 409 ib-cycle-ends: it ends cycle 1 on ${F(6)} and books days 3 and 4 (${book.map((d: any) => d.fills.length).join(' and ')} fills); nothing is written`)

  const accepted = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: true })
  const soldId = ((await jsonOf(accepted)) as { id: number }).id
  const fills = await fillsOf(k)
  const assumed = fills.filter((f) => f.source === 'assumed' && (f.filledOn === F(3) || f.filledOn === F(4))).reverse().map(wireFill)
  const sold = fills.find((f) => f.id === soldId)
  const marks = await marksOf(k)
  const last = (await k.detail()).lastSettle
  c.ok(accepted.status === 201 && fills.length === fillsBefore + 1 + assumed.length && same(assumed, book.flatMap((d: any) => d.fills))
    && marks.includes(`${F(3)} assumed`) && marks.includes(`${F(4)} assumed`) && sold?.source === 'manual' && sold.side === 'sell' && sold.shares === shares && sold.orderKind === null
    && last.how === 'close' && last.undoable === false && last.blockedBy === 'ended-cycle',
  `the same request with acceptCycleEnd -> 201: the sell-out and both days are booked (the days' fills with source assumed, both days marked), and the end is a record that cannot be undone: ${JSON.stringify(last)}`)

  // The next order day's job opens cycle 2 on those books.
  await eve(k, F(5))
  const day6 = await morning(k, F(6))
  const reserve = fills.reduce((sum, f) => sum + (f.side === 'sell' ? 1 : -1) * Number((BigInt(f.price) * BigInt(f.shares)) / 100n), 200_000)
  const pool2 = Math.min(200_000, reserve)
  const cycles = (await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]
  c.ok(day6.counts.sent === 1 && day6.msgs.length === 1 && day6.msgs[0]!.includes(t('ib-orders-head', 'en', { name: FV_NAME, ticker: FV, date: F(6), cycle: 2 }))
    && cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === F(6) && cycles[0].poolCents === pool2 && cycles[0].surplusCents === reserve - pool2
    && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === F(5) && (await k.detail()).cycle.seq === 2,
  `day 6: the job opens cycle 2 on the booked books (pool ${pool2}c, surplus ${reserve - pool2}c) and sends its first buy`)
}

// ---- 7. a sell-out with an earlier flagged day -----------------------------------------------------------------------------------------------
async function flaggedBlocksEnd(k: IbKit): Promise<void> {
  const { c } = k
  await eve(k, F(6))
  await morning(k, F(7))
  await eve(k, F(7))
  const both = await k.detail()
  c.ok(both.pendingCount === 2 && both.books.shares === 0 && both.plan.blocked === 'unsettled' && filledKinds(both.plan.assumedDays.find((d: any) => d.date === F(7))).join() === 'take-profit',
    'cycle 2: day 6 assumes a buy of 2 sh and day 7 a sell of 2 sh (its take-profit): two days pending, and the plan of day 8 waits to be settled')
  // A buy of one share typed for day 6 replaces day 6's two: day 7's sell has nothing to sell.
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: 1, price: '40.00', filledOn: F(6) })
  const flagged = (await k.detail()).plan.assumedDays.find((d: any) => d.date === F(7))
  c.ok(typed.status === 201 && flagged.flag === 'misfit' && flagged.open === true, 'POST /fills dated day 6 -> 201: day 7 is flagged misfit (its sell of 2 sh does not fit 1 sh)')
  await morning(k, F(8))
  k.clock(F(8), '10:00')

  const sale = { side: 'sell', shares: 1, price: '44.00', filledOn: F(8) }
  const fillsBefore = (await fillsOf(k)).length
  const blocked = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: true })
  c.ok(blocked.status === 422 && same(await jsonOf(blocked), { error: 'ib-cycle-end-blocked', endsOn: F(9), seq: 2, days: [{ date: F(7), why: 'flagged', flag: 'misfit' }] }) && (await fillsOf(k)).length === fillsBefore,
    `a typed sell-out of the 1 sh dated ${F(8)} -> 422 ib-cycle-end-blocked, even with acceptCycleEnd: day 7 is flagged and cannot be booked as assumed; nothing is written`)

  const settled = await call(k, 'PUT', `/assumed/${F(7)}`, { fills: [] })
  c.ok(settled.status === 201 && (await marksOf(k)).some((m) => m === `${F(7)} manual`) && !(await k.detail()).plan.assumedDays.some((d: any) => d.date === F(7)), '"Edit and book" for day 7 with no fills -> 201: the day is settled by hand')
  const asked = await call(k, 'POST', '/fills', sale)
  c.ok(asked.status === 409 && same(await jsonOf(asked), { error: 'ib-cycle-ends', endsOn: F(9), seq: 2, book: [] }) && (await fillsOf(k)).length === fillsBefore,
    'the same sell-out now asks for the cycle end instead: 409 ib-cycle-ends with no day to book')
  const accepted = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: true })
  const sold = ((await jsonOf(accepted)) as { id: number }).id
  const removed = await call(k, 'DELETE', `/fills/${sold}`)
  c.ok(accepted.status === 201 && (await fillsOf(k)).length === fillsBefore + 1 && removed.status === 422 && (await jsonOf(removed)).error === 'ib-cycle-closed',
    'accepted -> 201, and cycle 2 is locked: deleting the sale -> 422 ib-cycle-closed')
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
}
