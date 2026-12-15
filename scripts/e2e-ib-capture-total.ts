/**
 * The last part of the IB screenshot-intake e2e (see e2e-ib-capture.ts), days 9 to 10: two rules added after the branch review.
 *   - a day booked as one total: the owner types one fill for the sum of two orders, so the two screenshot rows of the day are shown as possible
 *     duplicates, the view holds them back (hand only) and Confirm checked books nothing;
 *   - an edited row confirmed with what the page showed (`seen`), and a confirm whose `seen` is out of date: 409 ib-pending-changed.
 * Then the keep step (e2e-ib-capture-keep.ts), days 11 to 13. The run closes at the end, so that a step appended later starts quiet.
 */
import { jsonOf } from './e2e-ctx'
import { evening, morning, usd } from './e2e-ib-assumed-kit'
import { NO_LABELS, P, at, books, call, fill, fillsOf, followsRows, newestSent, outcomeOf, pendingOf, pressExpected, readFill, upload, viewOf, type Ledger } from './e2e-ib-capture-kit'
import { checkCaptureKeep } from './e2e-ib-capture-keep'
import type { IbKit } from './e2e-ib-kit'

/** The main row and the average row of `day`, as sent: both fill at the close 38.00 (they are at or over it). */
async function bothRows(k: IbKit, day: ReturnType<typeof P>) {
  const [main, average] = await newestSent(k, day)
  k.c.ok(main!.kind === 'main' && average!.kind === 'average' && BigInt(main!.price!) >= usd('38.00') && BigInt(average!.price!) >= usd('38.00'),
    `${day} sent a main row at ${at(main!.price)} and an average row at ${at(average!.price)}, both at or over the close 38.00`)
  return { main: main!, average: average! }
}

export async function checkCaptureTotals(k: IbKit, ledger: Ledger): Promise<void> {
  await dayBookedAsTotal(k, ledger)
  await editedRowWithSeen(k, ledger)
  await checkCaptureKeep(k, ledger)
  const { c } = k
  c.ok((await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })).status === 200, 'the run closes, so that a step appended later starts quiet')
}

// ---- a day booked as one total: both rows are possible duplicates, the view holds them back and Confirm checked books nothing ------------------------------------------
async function dayBookedAsTotal(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, P(9))
  await morning(k, P(10))
  k.clock(P(10), '10:00')
  const { main, average } = await bothRows(k, P(9))
  const total = main.shares + average.shares
  const events = await upload(k, [readFill(main, P(9), '38.00'), readFill(average, P(9), '38.00')], 'ibcp-day-9')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2 } }),
    `upload for day 9 -> 2 waiting, both as expected: ${JSON.stringify(events)}`)

  // The owner books the day as one fill for the sum, with no order kind.
  const fillsBefore = (await fillsOf(k)).length
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: total, price: '38.00', filledOn: P(9) })
  ledger.push(fill('buy', total, '38.00', P(9)))
  const d = await books(k, `day 9 is booked as one fill of ${total} sh (the two assumed fills are gone, the books are the same)`, ledger)
  c.ok(typed.status === 201 && (await fillsOf(k)).length === fillsBefore + 1 && (await fillsOf(k))[0].orderKind === null, 'POST /fills -> 201: one fill, no order kind')
  const rows = await pendingOf(k)
  const stored = await k.repos.ibPendingRepo.listForRun(k.state.id, 'pending')
  c.ok(rows.length === 2 && rows.every((r) => r.label === 'as-expected' && r.dupPrice === usd('38.00').toString()) && stored.every((r) => r.dupPrice === null),
    `both rows are shown as possible duplicates of the total's price (the stored rows carry no mark): ${JSON.stringify(rows.map((r) => [r.label, r.dupPrice]))}`)

  const held = (await viewOf(k)).flatMap((g) => g.lines).filter((l) => l.left?.key.startsWith('L'))
  c.ok(held.length === 2 && held.every((l) => l.left!.handOnly === 'marked'), `the view holds both rows back: hand only, marked: ${JSON.stringify(held.map((l) => l.left!.handOnly))}`)
  const all = await pressExpected(k)
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && JSON.stringify(allBody) === JSON.stringify({ days: [], ask: null, resent: false, delivered: false }),
    `Confirm checked has no row to tick and books none of them: ${JSON.stringify(allBody)}`)
  const after = await books(k, 'after Confirm checked the shares did not change', ledger)
  c.ok((await fillsOf(k)).length === fillsBefore + 1 && JSON.stringify(after.books) === JSON.stringify(d.books), 'no fill was added')
  for (const r of rows) c.ok((await call(k, 'POST', `/pending/${r.id}/reject`)).status === 204, `reject row ${r.id} -> 204`)
  await followsRows(k, 'after the rows of day 9 were rejected', 0)
}

// ---- an edited row confirmed with `seen`, and a confirm that is out of date -------------------------------------------------------------------
async function editedRowWithSeen(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, P(10))
  await morning(k, P(11))
  k.clock(P(11), '10:00')
  const { main, average } = await bothRows(k, P(10))
  // The first row arrives with no date: the reading day (today) is used, and the view holds the row back (hand only). The owner edits its date.
  const undated = { ...readFill(main, P(10), '38.00'), date: undefined }
  const events = await upload(k, [undated, readFill(average, P(10), '38.00')], 'ibcp-day-10')
  c.ok(events.length === 1 && events[0].outcome.waiting === 2, `upload for day 10 -> 2 waiting: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const mainRow = rows.find((r) => r.dateRead === false)
  const averageRow = rows.find((r) => r.dateRead === true)
  c.ok(mainRow !== undefined && averageRow !== undefined && mainRow.filledOn === P(11) && averageRow.filledOn === P(10) && averageRow.label === 'as-expected' && averageRow.order.kind === 'average',
    'the row with no date is dated the reading day; the other row is as expected for the average order')
  const edited = await call(k, 'PUT', `/pending/${mainRow.id}`, { side: 'buy', shares: main.shares, price: '38.00', filledOn: P(10) })
  const [now] = (await pendingOf(k)).filter((r) => r.id === mainRow.id)
  c.ok(edited.status === 204 && now.filledOn === P(10) && now.dateRead === false && now.label === 'as-expected' && now.order.kind === 'main', 'PUT the date -> 204: the row is for day 10 and as expected for the main order, and still has no date read')

  // The page shows the average row; before its confirm, a fill of that order is typed by hand.
  const seen = { label: averageRow.label, kind: averageRow.order.kind, marked: averageRow.dupPrice !== null }
  const fillsBefore = (await fillsOf(k)).length
  c.ok((await call(k, 'POST', '/fills', { side: 'buy', shares: average.shares, price: '38.00', filledOn: P(10), orderKind: 'average' })).status === 201, 'the owner types the average fill by hand -> 201')
  const stale = await call(k, 'POST', `/pending/${averageRow.id}/confirm`, { seen })
  c.ok(stale.status === 409 && (await jsonOf(stale)).error === 'ib-pending-changed' && (await fillsOf(k)).length === fillsBefore + 1
    && (await k.repos.ibPendingRepo.get(k.state.id, averageRow.id))!.status === 'pending', 'confirm with a seen that is out of date -> 409 ib-pending-changed: nothing is booked and the row waits')
  const [fresh] = (await pendingOf(k)).filter((r) => r.id === averageRow.id)
  c.ok(fresh.label === 'already-booked' && fresh.dupPrice !== null, 'the row now reads already booked and marked')
  c.ok((await call(k, 'POST', `/pending/${averageRow.id}/reject`)).status === 204, 'reject it -> 204')

  // The edited row is confirmed with what the page shows of it now.
  const [current] = (await pendingOf(k)).filter((r) => r.id === mainRow.id)
  const ok = await call(k, 'POST', `/pending/${mainRow.id}/confirm`, { seen: { label: current.label, kind: current.order?.kind ?? null, marked: current.dupPrice !== null } })
  const okBody = await jsonOf(ok)
  const [booked] = await fillsOf(k)
  c.ok(ok.status === 201 && booked.id === okBody.fillId && booked.source === 'capture' && booked.orderKind === 'main' && booked.filledOn === P(10) && booked.shares === main.shares,
    'confirm with the seen of the page -> 201: a capture fill of kind main dated day 10')
  ledger.push(fill('buy', main.shares, '38.00', P(10)), fill('buy', average.shares, '38.00', P(10)))
  await books(k, 'day 10 is booked by the typed fill and the confirmed one', ledger)
  await followsRows(k, 'at the end', 0)
}
