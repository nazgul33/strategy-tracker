/**
 * Confirm checked on a mean-reversion run (CCMR, two seeded buckets): one press over two days, built by the web's tick model.
 *   day 1 (the day before)  an open correction (a buy read again with more shares) applied with both boxes, and the newest fill of another bucket
 *                           deleted: applied 1, deleted 1
 *   day 2 (today)           a typed buy deleted and a waiting untyped sell booked, which fits two buckets and so needs the owner's choice: the sell
 *                           is refused `choose-bucket`, and the delete of the same day is rolled back in the database (D-MR1)
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import type { HttpDeps } from '../apps/server/src/http/app'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { webBodies, type DayAnswer, type ViewGroupWire } from './e2e-confirm-checked-kit'
import type { Pool } from './e2e-price-bars-kit'

const TICKER = 'CCMR'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const photoOf = (text: string) => ({ base64: Buffer.from(text).toString('base64'), mime: 'image/png' })

export async function checkMrConfirmChecked(c: E2eCtx, http: HttpDeps, db: Pool): Promise<void> {
  const today = http.today()
  const prev = prevTradingDay(today)
  const call = (method: string, path: string, body?: unknown) => c.req(method, path, body, c.token)
  const created = await call('POST', '/mr/runs', {
    name: 'E2E confirm checked MR', ticker: TICKER, poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 671_500, buckets: [{ shares: 10, buyPrice: '178.50', filledOn: prev }, { shares: 10, buyPrice: '150.00', filledOn: prevTradingDay(prev) }] },
  })
  c.ok(created.status === 201, `POST /api/mr/runs ${TICKER} (two held buckets) -> 201`)
  const id = ((await jsonOf(created)) as { id: number }).id
  const fillsOf = async (): Promise<any[]> => jsonOf(await call('GET', `/mr/runs/${id}/fills`))
  const pendingOf = async (): Promise<any[]> => ((await jsonOf(await call('GET', '/mr/pending'))) as any[]).filter((p) => p.runId === id)
  const bucketsOf = async (): Promise<any[]> => (await jsonOf(await call('GET', `/mr/runs/${id}`))).state.buckets
  const typed = async (shares: number, price: string, filledOn: string, bucketIdx: number): Promise<number> => {
    const res = await call('POST', `/mr/runs/${id}/fills`, { side: 'buy', shares, price, fee: '0.10', filledOn, bucketIdx })
    c.ok(res.status === 200, `POST /api/mr/runs/:id/fills typed buy ${shares} sh @ ${price} dated ${filledOn} into bucket ${bucketIdx} -> 200 (got ${res.status})`)
    return Math.max(...(await fillsOf()).map((f) => f.id))
  }
  const order = (shares: number): VisionFill => ({ side: 'buy', ticker: TICKER, shares, price: '20.00', fee: '0.03', date: prev, orderType: '매수/LOC', orderPrice: '20.0000', orderedShares: 3, orderTime: '22:00:25' })

  // ---- day 1: a buy booked from a screenshot (1 of 3 sh), another bucket's newest fill, and the same order read again at 2 sh -------------------------
  await c.photo([order(1)], photoOf('e2e-confirm-checked-mr-a'))
  const [rowA] = await pendingOf()
  c.ok(rowA !== undefined && rowA.needsBucket === false, 'the screenshot of the buy leaves one row, which needs no bucket')
  c.ok((await call('POST', `/mr/pending/${rowA.id}/confirm`, { keepImage: false })).status === 200, 'confirm it: the buy is booked')
  const fillA = (await fillsOf()).find((f) => f.shares === 1 && f.filledOn === prev)!
  const fillB = await typed(2, '30.00', prev, 3)
  await c.photo([order(2)], photoOf('e2e-confirm-checked-mr-b'))
  const corrections = ((await jsonOf(await call('GET', '/mr/corrections'))) as any[]).filter((x) => x.fillId === fillA.id)
  c.ok((await pendingOf()).length === 0 && corrections.length === 1 && corrections[0].proposedShares === 2 && corrections[0].status === 'open',
    `the same order read at 2 sh adds no row, only an open correction proposing 2 sh: ${JSON.stringify(corrections)}`)

  // ---- day 2: two typed buys of today, a row for a buy of today beside them, and an untyped sell that fits two buckets --------------------------------
  const fillD1 = await typed(1, '40.00', today, 4)
  const fillD2 = await typed(1, '41.00', today, 5)
  await c.photo([{ side: 'buy', ticker: TICKER, shares: 5, price: '40.20', date: today }, { side: 'sell', ticker: TICKER, shares: 1, price: '160.00', fee: '0.50', date: today }], photoOf('e2e-confirm-checked-mr-c'))
  const rows = await pendingOf()
  const rowSell = rows.find((r) => r.side === 'sell')
  const rowBuy = rows.find((r) => r.side === 'buy')
  c.ok(rows.length === 2 && rowSell?.needsBucket === true && rowBuy?.needsBucket === false, 'two rows wait for today: a buy, and a sell that fits both held buckets and needs the owner\'s choice')

  // ---- the view, and the press the web builds: New and Updates, then the two deletes by hand --------------------------------------------------------
  const viewRes = await call('GET', `/mr/pending/view?runId=${id}`)
  const view = (await jsonOf(viewRes)) as { runs: { runId: number; groups: ViewGroupWire[] }[] }
  const groups = view.runs[0]?.groups ?? []
  const key = (g: ViewGroupWire) => `${g.day} ${g.side}`
  c.ok(viewRes.status === 200 && view.runs.length === 1 && same(groups.map(key), [`${prev} buy`, `${today} buy`, `${today} sell`]), `GET /api/mr/pending/view?runId=${id}: three groups, oldest first: ${JSON.stringify(groups.map(key))}`)
  const correctionLine = groups[0]!.lines.find((l) => l.left?.key.startsWith('C'))
  c.ok(correctionLine?.kind === 'update' && correctionLine.right?.key === `R${fillA.id}` && groups[0]!.lines.some((l) => l.kind === 'booked-only' && l.right?.key === `R${fillB}`)
    && groups[1]!.lines.some((l) => l.kind === 'booked-only' && l.right?.key === `R${fillD2}`) && groups[2]!.lines.some((l) => l.kind === 'new' && l.left?.key === `L${rowSell.id}`),
  'the correction pairs with its own fill (an update line); the other fills of the days are booked only; the sell row is a new line')
  const bodies = webBodies(groups, [{ day: prev, side: 'buy', key: `R${fillB}` }, { day: today, side: 'buy', key: `R${fillD2}` }])
  const [press] = bodies
  const [g1, g2, g3] = press!.body.groups
  c.ok(bodies.length === 1 && press!.runId === id && g1!.take.map((t) => t.key).join() === correctionLine!.left!.key && same(g1!.delete.sort(), [`R${fillA.id}`, `R${fillB}`].sort())
    && g2!.take.length === 0 && same(g2!.delete, [`R${fillD2}`]) && same(g3!.take, [{ key: `L${rowSell.id}` }]) && g3!.delete.length === 0,
  `the web builds the press: the correction's two boxes and the delete of fill ${fillB} on ${prev}, the delete of fill ${fillD2} and the sell row on ${today}`)

  const before = await db.query('SELECT id, shares FROM mr_fills WHERE run_id = ? ORDER BY id', [id]) as [{ id: number; shares: number }[], unknown]
  const res = await call('POST', `/mr/runs/${id}/pending/confirm-checked`, press!.body)
  const answer = (await jsonOf(res)) as { days: DayAnswer[]; ask: unknown }
  const [day1, day2] = answer.days
  c.ok(res.status === 200 && answer.ask === null && answer.days.length === 2 && day1!.day === prev && day1!.status === 'done' && day1!.applied === 1 && day1!.deleted === 1 && day1!.booked === 0 && day1!.cleared === 0,
    `Confirm checked: day ${prev} done, applied 1 and deleted 1: ${JSON.stringify(day1)}`)
  const left = await fillsOf()
  c.ok(left.find((f) => f.id === fillA.id)?.shares === 2 && !left.some((f) => f.id === fillB), `fill ${fillA.id} now has 2 sh (the correction) and fill ${fillB} is gone`)

  c.ok(day2!.day === today && day2!.status === 'refused' && day2!.error === 'choose-bucket' && day2!.booked === 0 && day2!.deleted === 0
    && same(day2!.refused.map((r) => [r.key, r.error, r.by ?? null]).sort(), [[`L${rowSell.id}`, 'choose-bucket', null], [`R${fillD2}`, 'pending-day-held', `L${rowSell.id}`]].sort()),
  `day ${today} is refused choose-bucket on the sell row, the delete held with it: ${JSON.stringify(day2)}`)
  const [rowsNow] = (await db.query('SELECT id, shares FROM mr_fills WHERE run_id = ? ORDER BY id', [id])) as [{ id: number; shares: number }[], unknown]
  c.ok(rowsNow.some((r) => r.id === fillD2) && rowsNow.some((r) => r.id === fillD1) && rowsNow.length === before[0].length - 1,
    `the database still holds fill ${fillD2}: the refused day wrote nothing (the day before is the only fill gone)`)
  const buckets = await bucketsOf()
  c.ok(buckets[0].shares === 12 && buckets[1].shares === 10 && buckets[3].state === 'empty' && buckets[4].shares === 1 && buckets[5].shares === 1 && (await pendingOf()).length === 2,
    'the books agree: bucket 0 holds its 10 sh and the 2 sh of the corrected buy, bucket 3 is empty again, bucket 5 still holds its share, both rows of today still wait')

  // ---- tidy up: a step appended later starts quiet ---------------------------------------------------------------------------------------------------
  for (const r of await pendingOf()) c.ok((await call('POST', `/mr/pending/${r.id}/reject`, {})).status === 200, `reject the waiting row ${r.id} -> 200`)
  c.ok((await call('PATCH', `/mr/runs/${id}`, { status: 'closed' })).status === 200, `the ${TICKER} run is closed -> 200`)
}
