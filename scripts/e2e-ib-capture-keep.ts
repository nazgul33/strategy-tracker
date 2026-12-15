/**
 * The last part of the IB screenshot-intake e2e (see e2e-ib-capture.ts), days 11 to 13: keeping a screenshot and the IB Vision review page.
 * Each day closed at 38.00 / 38.40 (see e2e-ib-capture-kit.ts): the main row and the average row of each are at or over the close, so each fills at
 * the close and both are assumed filled; the sells and the ladder row are not.
 *   day 11  a screenshot of the main row and the average row: the main row is edited (its price) and its confirm is first refused with a `seen`
 *           that is out of date (nothing is kept or recorded), then taken with `keepImage: true`; the average row is rejected without keep. The
 *           entry of GET /api/vision-reviews?strategy=ib has both fills, the image is still served, mean reversion's list does not show it, and
 *           DELETE /api/vision-reviews/:captureId removes the entry and the image only: the reads and the decisions stay.
 *   day 12  a screenshot of both rows and a fill no order explains: Confirm checked with the two rows as expected ticked and no keep tick books the
 *           two rows and writes their decisions, keeps nothing; the third row is rejected, and with the last decision the image goes and the decisions stay.
 *   day 13  a screenshot of both rows: the main row is rejected with `keepImage: true`, so that the screenshot is kept and its entry lists the rejected
 *           fill, and the list of waiting rows shows `imageKept: true` on the average row that still waits; that row is confirmed without keep and
 *           the screenshot stays kept, with both fills listed.
 */
import { jsonOf } from './e2e-ctx'
import { evening, morning, usd } from './e2e-ib-assumed-kit'
import { CP, NO_LABELS, P, at, books, call, feeOf, fill, fillsOf, followsRows, imageStatus, newestSent, outcomeOf, pendingOf, pressExpected, readFill, upload, type Ledger } from './e2e-ib-capture-kit'
import type { IbKit } from './e2e-ib-kit'

const entriesOf = async (k: IbKit): Promise<any[]> => (await k.get('/vision-reviews?strategy=ib')).entries
/** The latest decision of each read of the capture, oldest first (they stay when the image goes). */
const recordsOf = async (k: IbKit, captureId: number) =>
  [...(await k.repos.visionDecisionRepo.latestForReads((await k.repos.captureReadRepo.listForCaptures([captureId])).map((r) => r.id))).values()].sort((a, b) => a.id - b.id)
/** The dates of the open assumed days of a run detail. */
const open = (d: any): string => d.plan.assumedDays.filter((x: any) => x.open).map((x: any) => x.date).join()
const keptOf = (k: IbKit, captureId: number) => k.repos.captureImageRepo.isKept(captureId)

/** The main row and the average row of `day` as sent: both at or over the close 38.00, so that both fill at it. */
async function bothRows(k: IbKit, day: ReturnType<typeof P>) {
  const sent = await newestSent(k, day)
  const main = sent.find((o) => o.kind === 'main')!
  const average = sent.find((o) => o.kind === 'average')!
  k.c.ok(main !== undefined && average !== undefined && BigInt(main.price!) >= usd('38.00') && BigInt(average.price!) >= usd('38.00'),
    `${day} sent a main row at ${at(main?.price ?? null)} and an average row at ${at(average?.price ?? null)}, both at or over the close 38.00`)
  return { main, average }
}

export async function checkCaptureKeep(k: IbKit, ledger: Ledger): Promise<void> {
  await keptScreenshot(k, ledger)
  await pressKeepsNothing(k, ledger)
  await rejectKeeps(k, ledger)
}

// ---- day 11: edit, a refused confirm that asked to keep, the confirm that keeps, a reject, both Vision review pages -----------------------------
async function keptScreenshot(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, P(11))
  await morning(k, P(12))
  k.clock(P(12), '10:00')
  const { main, average } = await bothRows(k, P(11))
  const before = await books(k, 'day 11 is assumed filled (the main row and the average row)', [...ledger, fill('buy', main.shares, '38.00', P(11)), fill('buy', average.shares, '38.00', P(11))])
  // Days 6 and 7 stay assumed since the earlier steps (their main rows were never settled); the days of this step come after them.
  c.ok(open(before) === [P(6), P(7), P(11)].join() && before.waitingCount === 0 && (await entriesOf(k)).length === 0, `days 6, 7 and 11 are assumed, nothing waits and no IB screenshot is kept yet: ${open(before)}`)

  const events = await upload(k, [readFill(main, P(11), '38.00'), readFill(average, P(11), '38.00')], 'ibcp-day-11')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2 } }), `upload for day 11 -> 2 waiting, both as expected: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const mainRow = rows.find((r) => r.order.kind === 'main')
  const averageRow = rows.find((r) => r.order.kind === 'average')
  const capture = mainRow.captureId as number
  c.ok(rows.length === 2 && averageRow.captureId === capture && rows.every((r) => r.edited === false), 'the two rows are of one screenshot and neither is edited')

  // The owner corrects the price of the main row: 37.95 instead of the 38.00 that was read. The label does not depend on the fill's price.
  const put = await call(k, 'PUT', `/pending/${mainRow.id}`, { side: 'buy', shares: main.shares, price: '37.95', filledOn: P(11) })
  const edited = await pendingOf(k)
  const mainNow = edited.find((r) => r.id === mainRow.id)
  c.ok(put.status === 204 && mainNow.edited === true && mainNow.label === 'as-expected' && mainNow.order.kind === 'main' && edited.find((r) => r.id === averageRow.id).edited === false,
    'PUT the price of the main row -> 204: it is listed as edited, still as expected; the average row is not')

  // A confirm that asks to keep and is refused (the `seen` is not what the row reads now) keeps nothing and records nothing.
  const fillsBefore = (await fillsOf(k)).length
  const stale = await call(k, 'POST', `/pending/${mainRow.id}/confirm`, { seen: { label: 'differs', kind: 'main', marked: false }, keepImage: true })
  c.ok(stale.status === 409 && (await jsonOf(stale)).error === 'ib-pending-changed' && (await fillsOf(k)).length === fillsBefore
    && (await k.repos.ibPendingRepo.get(k.state.id, mainRow.id))!.status === 'pending', 'confirm with keepImage and a seen that is out of date -> 409 ib-pending-changed: nothing is booked and the row waits')
  c.ok(!(await keptOf(k, capture)) && (await recordsOf(k, capture)).length === 0 && (await entriesOf(k)).length === 0 && await imageStatus(k, capture) === 200,
    'the refused confirm kept nothing and recorded nothing: the screenshot is not kept, it has no decision, and it is still served while its rows wait')

  // The same confirm with what the page shows: the edited fill is booked and the screenshot is kept.
  const seen = { label: mainNow.label, kind: mainNow.order.kind, marked: mainNow.dupPrice !== null }
  const confirmed = await call(k, 'POST', `/pending/${mainRow.id}/confirm`, { seen, keepImage: true })
  const { fillId } = await jsonOf(confirmed)
  const booked = (await fillsOf(k))[0]
  c.ok(confirmed.status === 201 && booked.id === fillId && booked.source === 'capture' && booked.orderKind === 'main' && booked.filledOn === P(11) && booked.shares === main.shares
    && String(booked.price) === usd('37.95').toString() && booked.fee === feeOf('37.95', main.shares), `confirm with keepImage -> 201: a capture fill of kind main at 37.95, ${main.shares} sh, the automatic fee`)
  ledger.push(fill('buy', main.shares, '37.95', P(11)))
  const settled = await books(k, 'the confirmed fill settles day 11 alone (the average row\'s assumed fill is gone)', ledger)
  c.ok(open(settled) === [P(6), P(7)].join() && settled.waitingCount === 1 && settled.sent === 'same', 'day 11 is no longer assumed, one row waits, and the orders sent are the plan')

  const listed = await entriesOf(k)
  const first = listed[0]?.fills[0]
  const detected = { side: 'buy', shares: main.shares, price: usd('38.00').toString(), filledOn: P(11), fee: null }
  const final = { side: 'buy', shares: main.shares, price: usd('37.95').toString(), filledOn: P(11), fee: feeOf('37.95', main.shares) }
  c.ok(await keptOf(k, capture) && await imageStatus(k, capture) === 200 && listed.length === 1 && listed[0].captureId === capture && listed[0].runId === k.state.id && listed[0].ticker === CP
    && listed[0].mime === 'image/png' && listed[0].fills.length === 1, 'the screenshot is kept while the average row waits: GET /api/vision-reviews?strategy=ib lists it with the one decided fill')
  c.ok(first.outcome === 'confirmed' && first.edited === true && first.feeOverridden === false && JSON.stringify(first.detected) === JSON.stringify(detected) && JSON.stringify(first.final) === JSON.stringify(final),
    `the entry says what was read (38.00, no fee) and what was booked (37.95, the automatic fee): ${JSON.stringify(first)}`)

  // The sibling is rejected without keep: the screenshot stays, because it is kept, and the entry has both fills.
  const rejected = await call(k, 'POST', `/pending/${averageRow.id}/reject`, { keepImage: false })
  c.ok(rejected.status === 204 && (await pendingOf(k)).length === 0 && await keptOf(k, capture), 'reject the average row without keep -> 204: no row waits and the screenshot is still kept')
  const both = await entriesOf(k)
  const second = both[0]?.fills[1]
  c.ok(both.length === 1 && both[0].fills.length === 2 && both[0].fills[0].id === first.id && second.outcome === 'rejected' && second.edited === false && second.feeOverridden === false
    && second.final === null && second.detected.price === usd('38.00').toString() && second.detected.shares === average.shares, `the entry now has both fills, the second rejected: ${JSON.stringify(second)}`)
  const image = await k.c.req('GET', `/captures/${capture}/image`, undefined, k.c.token)
  c.ok(image.status === 200 && image.headers.get('content-type') === 'image/png' && Buffer.from(await image.arrayBuffer()).equals(Buffer.from('ibcp-day-11')),
    'after the last row was decided the image is still served, with the bytes that were uploaded')
  await followsRows(k, 'day 11 is decided', 0)

  // Mean reversion's list does not show it. (The filter is in SQL, pinned by db-vision-review-kinds.test.ts.)
  const mr = await k.get('/vision-reviews?strategy=mr')
  c.ok(!mr.entries.some((e: any) => e.captureId === capture) && (await entriesOf(k)).length === 1 && (await recordsOf(k, capture)).length === 2 && await imageStatus(k, capture) === 200,
    'GET /api/vision-reviews?strategy=mr does not list it: the entry, its two decisions and the image stay')

  // The page's delete removes the image only: the entry goes (a card needs its image), the reads and the decisions stay.
  const removed = await k.send('DELETE', `/vision-reviews/${capture}`)
  c.ok(removed.status === 200 && (await jsonOf(removed)).ok === true && (await entriesOf(k)).length === 0 && (await recordsOf(k, capture)).length === 2 && await imageStatus(k, capture) === 404,
    'DELETE /api/vision-reviews/:captureId -> 200: the image is gone, the two decisions stay')
  c.ok((await k.send('DELETE', `/vision-reviews/${capture}`)).status === 404, 'deleting it again -> 404')
}

// ---- day 12: a press with no keep tick records and keeps nothing; the image and the records go with the last decision ------------------------
async function pressKeepsNothing(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, P(12))
  await morning(k, P(13))
  k.clock(P(13), '10:00')
  const { main, average } = await bothRows(k, P(12))
  const before = await books(k, 'day 12 is assumed filled (the main row and the average row)', [...ledger, fill('buy', main.shares, '38.00', P(12)), fill('buy', average.shares, '38.00', P(12))])
  c.ok(open(before) === [P(6), P(7), P(12)].join() && before.waitingCount === 0, `days 6, 7 and 12 are assumed and nothing waits: ${open(before)}`)

  // The third fill's order price (31.07) is no order's.
  const events = await upload(k, [readFill(main, P(12), '38.00'), readFill(average, P(12), '38.00'), { side: 'buy', ticker: CP, shares: 3, price: '38.00', date: P(12), orderPrice: '31.07' }], 'ibcp-day-12')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 3, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2, 'not-expected': 1 } }), `upload for day 12 -> 3 waiting, 2 as expected, 1 not expected: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const capture = rows[0]!.captureId as number
  const other = rows.find((r) => r.label === 'not-expected')

  const all = await pressExpected(k)
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && allBody.days.length === 1 && allBody.days[0].day === P(12) && allBody.days[0].status === 'done' && allBody.days[0].booked === 2 && allBody.days[0].refused.length === 0 && allBody.ask === null,
    `POST /pending/confirm-checked with no keep tick -> day ${P(12)} done, booked 2, the third row not ticked: ${JSON.stringify(allBody)}`)
  ledger.push(fill('buy', main.shares, '38.00', P(12)), fill('buy', average.shares, '38.00', P(12)))
  await books(k, 'after Confirm checked (the same books as on the assumption)', ledger)
  const records = await recordsOf(k, capture)
  c.ok(records.length === 2 && records.every((r) => r.outcome === 'confirmed' && r.feeOverridden === false && r.runId === k.state.id)
    && new Set(records.map((r) => r.readId)).size === 2, 'Confirm checked wrote one decision for each row it booked, none with a fee of the owner\'s')
  c.ok(!(await keptOf(k, capture)) && (await entriesOf(k)).length === 0 && await imageStatus(k, capture) === 200, 'nothing is kept: no entry is listed, and the image is served while the third row waits')

  const rejected = await call(k, 'POST', `/pending/${other.id}/reject`)
  c.ok(rejected.status === 204 && (await pendingOf(k)).length === 0, 'reject the third row -> 204; no row waits')
  c.ok(await imageStatus(k, capture) === 404 && (await recordsOf(k, capture)).length === 3 && (await entriesOf(k)).length === 0,
    'the last decision deleted the unkept screenshot, its three decisions stay, and no entry is listed')
  await followsRows(k, 'day 12 is decided', 0)
}

// ---- day 13: a reject with keepImage (the prompt's most common use) keeps the screenshot; the sibling that waits is listed as kept -----------
async function rejectKeeps(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, P(13))
  await morning(k, P(14))
  k.clock(P(14), '10:00')
  const { main, average } = await bothRows(k, P(13))
  const both = [...ledger, fill('buy', main.shares, '38.00', P(13)), fill('buy', average.shares, '38.00', P(13))]
  const before = await books(k, 'day 13 is assumed filled (the main row and the average row)', both)
  c.ok(open(before) === [P(6), P(7), P(13)].join() && before.waitingCount === 0, `days 6, 7 and 13 are assumed and nothing waits: ${open(before)}`)

  const events = await upload(k, [readFill(main, P(13), '38.00'), readFill(average, P(13), '38.00')], 'ibcp-day-13')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2 } }), `upload for day 13 -> 2 waiting, both as expected: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const mainRow = rows.find((r) => r.order.kind === 'main')
  const averageRow = rows.find((r) => r.order.kind === 'average')
  const capture = mainRow.captureId as number
  c.ok(rows.length === 2 && rows.every((r) => r.hasImage === true && r.imageKept === false), 'both rows have the image and the screenshot is not kept yet')

  const rejected = await call(k, 'POST', `/pending/${mainRow.id}/reject`, { keepImage: true })
  c.ok(rejected.status === 204 && await keptOf(k, capture) && await imageStatus(k, capture) === 200, 'reject the main row with keepImage -> 204: the screenshot is kept and still served')
  const waiting = await pendingOf(k)
  c.ok(waiting.length === 1 && waiting[0].id === averageRow.id && waiting[0].hasImage === true && waiting[0].imageKept === true, 'the list shows imageKept: true on the average row that still waits')
  const listed = await entriesOf(k)
  const first = listed[0]?.fills[0]
  c.ok(listed.length === 1 && listed[0].captureId === capture && listed[0].fills.length === 1 && first.outcome === 'rejected' && first.edited === false && first.final === null
    && first.detected.price === usd('38.00').toString() && first.detected.shares === main.shares, `GET /api/vision-reviews?strategy=ib lists the screenshot with the rejected fill: ${JSON.stringify(first)}`)
  await books(k, 'a reject books nothing (day 13 is still assumed filled)', both)

  // The sibling is confirmed as it stands, with no keepImage: the screenshot is kept already, so it stays and the entry has both fills.
  const seen = { label: waiting[0].label, kind: waiting[0].order.kind, marked: waiting[0].dupPrice !== null }
  const confirmed = await call(k, 'POST', `/pending/${averageRow.id}/confirm`, { seen })
  ledger.push(fill('buy', average.shares, '38.00', P(13)))
  c.ok(confirmed.status === 201 && (await pendingOf(k)).length === 0 && await keptOf(k, capture) && await imageStatus(k, capture) === 200, 'confirm the average row with no keepImage -> 201: no row waits and the screenshot stays kept')
  const settled = await books(k, 'the confirmed fill settles day 13 alone (the main row\'s assumed fill is gone)', ledger)
  c.ok(open(settled) === [P(6), P(7)].join(), `day 13 is no longer assumed: ${open(settled)}`)
  const after = await entriesOf(k)
  c.ok(after.length === 1 && after[0].fills.map((f: any) => f.outcome).join() === 'rejected,confirmed', `the entry lists both decisions: ${after[0]?.fills.map((f: any) => f.outcome).join()}`)
  await followsRows(k, 'day 13 is decided', 0)

  c.ok((await k.send('DELETE', `/vision-reviews/${capture}`)).status === 200 && (await entriesOf(k)).length === 0 && await imageStatus(k, capture) === 404, 'DELETE /api/vision-reviews/:captureId -> 200: the entry and the image are gone')
}
