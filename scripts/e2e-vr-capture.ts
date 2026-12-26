/**
 * VR screenshot intake step of the operator e2e, through the real HTTP app and the shared capture core, on runs of their own:
 *   VRCA  a pinned upload leaves three fills waiting (books untouched) -> the same screenshot is a duplicate -> Confirm checked
 *         books one (pressing the booked row again, with the day's version from before, finds the day stale), reject one, edit
 *         and book one (the screenshot goes with the last decision) -> the same screenshot is still a duplicate, a different
 *         one whose fills are all known drops them -> a second screenshot of the day: the next rung's fill waits unmarked and
 *         Confirm checked books it, deleting none of the three booked fills the screenshot showed; a fill with a booked
 *         fill's order price is marked (matched by order price). An upload whose fills are all dropped stores no image
 *   VRCB  a waiting fill holds the morning cycle step on a run with an opening buy and no cycle; the view holds the
 *         undated row back, hand-only, and the press leaves it waiting; rejecting it lets the next morning run open cycle 1
 *   VRCM  one active mean-reversion run and one active VR run on a ticker: an upload scoped to `mr` lands on the mean-reversion
 *         run only, one scoped to `vr` on the VR run only; the two uploads send no Telegram message
 *   tidy-up  the step's three VR runs are closed, so a step appended later starts quiet
 * The script's date is fixed, so the hold is exercised on cycle 1, not on a roll. The morning pipeline is the real one.
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { formatUsd } from '../packages/core/src/money'
import { VR_CYCLE_DAYS, addDays } from '../packages/strategies/src/value-rebalancing'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { formOf, pngOf } from './e2e-photo'
import { pressVrRows, shownOf } from './e2e-vr-press'
import type { Pool } from './e2e-price-bars-kit'

/** How many screenshots are stored (`capture_images` rows), for the steps that show a screenshot is, or is not, kept. */
export async function storedImages(pool: Pool): Promise<number> {
  const [rows] = (await pool.query('SELECT COUNT(*) AS n FROM capture_images')) as [{ n: number | string }[], unknown]
  return Number(rows[0]!.n)
}

export async function checkVrCapture(c: E2eCtx, today: string, runMorning: () => Promise<unknown>, sent: readonly { text: string }[], pool: Pool): Promise<void> {
  const prev = prevTradingDay(today)
  const msgsOf = (ticker: string) => sent.filter((s) => s.text.includes(ticker))
  const call = (method: string, path: string, body?: unknown) => c.req(method, path, body, c.token)
  const createVr = async (name: string, ticker: string, cashCents: number): Promise<number> => {
    const res = await call('POST', '/vr/runs', { name, ticker, cashCents })
    c.ok(res.status === 201, `POST /api/vr/runs ${ticker} -> 201`)
    return ((await jsonOf(res)) as { id: number }).id
  }
  type ViewLine = { kind: string; left: { key: string; handOnly: string | null } | null; right: { key: string } | null }
  type ViewGroup = { day: string; side: string; version: string; lines: ViewLine[] }
  const viewOf = async (id: number): Promise<ViewGroup[]> => ((await jsonOf(await call('GET', `/vr/runs/${id}/pending/view`))) as { groups: ViewGroup[] }).groups
  // Confirm checked as the owner presses it: the view first, then the press with every row the view does not hold back ticked (a row with no date read or a mark is hand-only).
  const pressChecked = async (id: number) => {
    const groups = (await viewOf(id)).map((g) => ({
      day: g.day, side: g.side, version: g.version, delete: [], keep: [],
      take: g.lines.flatMap((l) => (l.left !== null && l.left.handOnly === null && l.kind !== 'same' ? [{ key: l.left.key }] : [])),
    }))
    return call('POST', `/vr/runs/${id}/pending/confirm-checked`, { groups: groups.filter((g) => g.take.length > 0) })
  }
  const openingBuy = async (id: number, shares: number): Promise<void> => {
    const res = await call('POST', `/vr/runs/${id}/fills`, { side: 'buy', shares, price: '180.00', fee: '0.50', filledOn: today })
    c.ok(res.status === 201, `POST /api/vr/runs/${id}/fills opening buy ${shares} sh @ 180.00 -> 201`)
  }
  const detail = async (id: number) => jsonOf(await call('GET', `/vr/runs/${id}`))
  const pendingOf = (id: number): Promise<any[]> => shownOf(call, id)
  const fillsOf = async (id: number): Promise<any[]> => jsonOf(await call('GET', `/vr/runs/${id}/fills`))
  const upload = async (fills: VisionFill[], image: File, runId: number): Promise<any[]> => {
    const res = await c.upload(fills, formOf(image, { runId }))
    c.ok(res.status === 200, `upload ${image.name} -> 200 (got ${res.status})`)
    return ((await jsonOf(res)) as { events: any[] }).events
  }
  const outcomeOf = (runId: number, ticker: string, outcome: unknown) => JSON.stringify([{ type: 'vr-outcome', runId, ticker, outcome }])
  // The counts of an outcome without the fills it names (the heuristic drops) and the set-aside count, and those fills' kinds
  const countsOf = (events: any[]) => JSON.stringify([{ ...events[0], outcome: { ...events[0].outcome, droppedFills: undefined, setAside: undefined } }])
  const asideOf = (events: any[]): number => events[0]?.outcome?.setAside ?? 0
  const namedKinds = (events: any[]) => (events[0]?.outcome?.droppedFills ?? []).map((f: { kind: string }) => f.kind)
  const imageStatus = async (captureId: number) => (await call('GET', `/captures/${captureId}/image`)).status

  // ---- setup: VRCA with its opening buy and cycle 1, as e2e-vr does ----------
  const a = await createVr('E2E VR capture', 'VRCA', 10_000_000)
  await openingBuy(a, 277)
  const headsBefore = msgsOf('VRCA').length
  c.ok((await runMorning()) === 'sent', 'morning pipeline ran after the opening buy on VRCA')
  const cycleMsgs = msgsOf('VRCA').slice(headsBefore)
  c.ok(cycleMsgs.length === 1 && cycleMsgs[0]!.text.includes(`E2E VR capture  VRCA — VR cycle 1: ${today} to`), `one new VRCA message: the cycle 1 digest: ${JSON.stringify(cycleMsgs.map((m) => m.text.slice(0, 60)))}`)
  const d0 = await detail(a)
  c.ok(d0.cycle?.seq === 1 && d0.books.shares === 277 && d0.books.poolCents === 5_013_950 && d0.pendingCount === 0 && d0.ladder.buy.length >= 2,
    `VRCA before any screenshot: cycle 1, 277 sh, Pool 5013950c (10000000 - 277 x 18000 - 50), nothing waiting, ${d0.ladder.buy.length} buy rungs`)
  const rung = d0.ladder.buy[0]
  const rungPrice = BigInt(rung.price)

  // ---- 1. a pinned upload: three fills wait, nothing is booked ---------------
  const f1: VisionFill = { side: 'buy', ticker: 'VRCA', shares: rung.shares, price: formatUsd(rungPrice), fee: '0.10', date: today, orderPrice: formatUsd(rungPrice) } // the first rung, with the order price of its ladder order
  const f2: VisionFill = { side: 'buy', ticker: 'VRCA', shares: 2, price: '170.00', fee: '0.05', date: prev } // an unrelated extra buy
  const f3: VisionFill = { side: 'buy', ticker: 'VRCA', shares: 4, price: '175.00' } // no date, no fee
  const readA = [f1, f2, f3]
  const imgA = pngOf('e2e-vr-capture-a', 'vr-a.png')
  const first = await upload(readA, imgA, a)
  c.ok(JSON.stringify(first) === outcomeOf(a, 'VRCA', { waiting: 3, dropped: 0, possibleDuplicates: 0 }), `pinned upload -> vr-outcome waiting 3, dropped 0, possibleDuplicates 0: ${JSON.stringify(first)}`)
  const rows = await pendingOf(a)
  // Each row by its role: the first rung (it carries its ladder order's price), the unrelated dated extra, the undated one.
  const roleOf = { rung: (r: any) => r.orderPrice === rung.price, extra: (r: any) => r.orderPrice === null && r.dateRead === true, undated: (r: any) => r.dateRead === false }
  const row = (role: keyof typeof roleOf) => rows.find((r) => r.side === 'buy' && roleOf[role](r))
  const capA = rows[0]?.captureId as number
  c.ok(rows.length === 3 && rows.every((r) => r.captureId === capA && r.side === 'buy' && r.dupPrice === null && r.hasImage === true), `the view lists 3 waiting buys of one screenshot: ${JSON.stringify(rows.map((r) => [r.id, r.shares]))}`)
  c.ok(row('rung')?.price === rung.price && row('rung')?.fee === 10 && row('rung')?.dateRead === true && row('rung')?.filledOn === today,
    `the rung fill keeps price ${rung.price} (${formatUsd(rungPrice)}), fee 10c, date ${today} read`)
  c.ok(row('rung')?.orderPrice === rung.price && row('extra')?.orderPrice === null, `the order price is kept on the rung fill (${rung.price}) and is null where the view had none`)
  c.ok(row('extra')?.filledOn === prev && row('extra')?.fee === 5 && row('extra')?.dateRead === true, `the extra buy keeps its date ${prev}, fee 5c, dateRead true`)
  c.ok(row('undated')?.dateRead === false && row('undated')?.filledOn === today && row('undated')?.fee === null && row('undated')?.price === '1750000',
    `the undated fill: dateRead false, capture date ${today} used, no fee read, price 1750000`)
  const d1 = await detail(a)
  c.ok(d1.pendingCount === 3 && d1.books.shares === 277 && d1.books.poolCents === 5_013_950 && JSON.stringify(d1.ladder) === JSON.stringify(d0.ladder),
    'run detail: pendingCount 3; shares 277, Pool 5013950c and the ladder unchanged by waiting fills')
  const listed = ((await jsonOf(await call('GET', '/vr/runs'))) as any[]).find((r) => r.id === a)
  c.ok(listed?.pendingCount === 3 && listed.shares === 277, `GET /api/vr/runs: the run's pendingCount is 3, shares 277: ${JSON.stringify(listed)}`)
  c.ok(await imageStatus(capA) === 200, 'GET /api/captures/:id/image -> 200 while fills wait')

  // ---- 2. the same screenshot again ------------------------------------------
  const again = await upload(readA, imgA, a)
  c.ok(JSON.stringify(again) === outcomeOf(a, 'VRCA', 'duplicate'), `the same screenshot again -> vr-outcome duplicate: ${JSON.stringify(again)}`)
  c.ok((await pendingOf(a)).length === 3, 'the duplicate added no waiting row: still 3')

  // ---- 3. Confirm checked books the first-rung fill ---------------------------
  // The version of today's buy group before the press: once the rung is booked, that group is gone (the undated row moves to the day before's group).
  const todayBuyBefore = (await viewOf(a)).find((g) => g.day === today && g.side === 'buy')
  if (todayBuyBefore === undefined) throw new Error('VRCA: no today:buy group before step 3')
  const confirm1 = await pressVrRows(call, a, [row('rung').id])
  const days1 = ((await jsonOf(confirm1)) as { days: { status: string; booked: number }[] }).days
  c.ok(confirm1.status === 200 && days1.length === 1 && days1[0]!.status === 'done' && days1[0]!.booked === 1, `Confirm checked books the rung fill -> 200, booked 1 (got ${confirm1.status})`)
  const newest = (await fillsOf(a))[0]
  c.ok(newest?.source === 'capture' && newest.shares === rung.shares && newest.price === rung.price && newest.fee === 10 && newest.filledOn === today,
    `the newest fill is the confirmed one: source capture, ${newest?.shares} sh @ ${newest?.price}, fee 10c, ${newest?.filledOn}`)
  const spent = Number((rungPrice * BigInt(rung.shares)) / 100n)
  const d3 = await detail(a)
  c.ok(d3.books.shares === 282 && d3.books.poolCents === 5_013_950 - (spent + 10) && d3.books.poolCents === 4_937_230,
    `books moved by the fill: 282 sh, Pool ${d3.books.poolCents}c = 5013950 - (${spent} + 10)`)
  c.ok(d3.budgetLeftCents === d0.cycle.buyBudgetCents - spent && d3.budgetLeftCents === 2_430_265, `budget left ${d3.budgetLeftCents}c = ${d0.cycle.buyBudgetCents} - ${spent} (shares x price, not the fee)`)
  c.ok(JSON.stringify(d3.ladder.buy) === JSON.stringify(d0.ladder.buy.slice(1)) && d3.ladder.buyTotal === d0.ladder.buyTotal && JSON.stringify(d3.ladder.sell) === JSON.stringify(d0.ladder.sell),
    'the first buy rung is used up; the other buy rungs and the sell side are unchanged')
  c.ok(d3.pendingCount === 2, 'pendingCount is 2 after Confirm checked')
  const fillsBooked = (await fillsOf(a)).length
  const reConfirm = await call('POST', `/vr/runs/${a}/pending/confirm-checked`,
    { groups: [{ day: today, side: 'buy', version: todayBuyBefore.version, take: [{ key: `L${row('rung').id}` }], delete: [], keep: [] }] })
  const reDays = ((await jsonOf(reConfirm)) as { days: { status: string }[] }).days
  c.ok(reConfirm.status === 200 && reDays.length === 1 && reDays[0]!.status === 'stale' && (await fillsOf(a)).length === fillsBooked,
    `pressing the booked row again finds the day stale and books nothing (got ${reConfirm.status} ${JSON.stringify(reDays)})`)
  c.ok(await imageStatus(capA) === 200, 'the screenshot is kept while two rows wait')

  // ---- 4. reject one, edit and book the last: the screenshot goes -------------
  const rej = await call('POST', `/vr/runs/${a}/pending/${row('extra').id}/reject`, {})
  c.ok(rej.status === 204, `reject the extra buy -> 204 (got ${rej.status})`)
  const edit = await call('PUT', `/vr/runs/${a}/pending/${row('undated').id}`, { side: 'buy', shares: 6, price: '175.00', filledOn: today })
  c.ok(edit.status === 204, `edit the undated fill to 6 sh @ 175.00 -> 204 (got ${edit.status})`)
  const edited = (await pendingOf(a))
  c.ok(edited.length === 1 && edited[0].shares === 6 && edited[0].price === '1750000' && edited[0].fee === null && edited[0].dateRead === true,
    `one row waits: 6 sh @ 1750000, fee still unread, dateRead now true (an edit that sends the date marks it read): ${JSON.stringify(edited)}`)
  const confirm3 = await pressVrRows(call, a, [edited[0].id])
  const days3 = ((await jsonOf(confirm3)) as { days: { status: string }[] }).days
  c.ok(confirm3.status === 200 && days3.length === 1 && days3[0]!.status === 'done', `Confirm checked books the edited fill -> 200, day done (got ${confirm3.status})`)
  const last = (await fillsOf(a))[0]
  c.ok(last?.source === 'capture' && last.shares === 6 && last.fee === 74, `the confirmed fill takes the automatic fee: 74c = half-up of 73.5 (got ${last?.fee})`)
  const d4 = await detail(a)
  c.ok(d4.books.shares === 288 && d4.books.poolCents === 4_937_230 - (6 * 17_500 + 74) && d4.books.poolCents === 4_832_156,
    `books after the edited fill: 288 sh, Pool ${d4.books.poolCents}c = 4937230 - (105000 + 74)`)
  c.ok(d4.pendingCount === 0 && (await pendingOf(a)).length === 0, 'pendingCount 0 and the view is empty')
  c.ok(await imageStatus(capA) === 404, 'GET /api/captures/:id/image -> 404: the last waiting row was decided, so the screenshot was deleted')

  // ---- 5. the same screenshot, then a different one with the known fills -----
  const dup2 = await upload(readA, imgA, a)
  c.ok(JSON.stringify(dup2) === outcomeOf(a, 'VRCA', 'duplicate'), `the same screenshot after every row was decided -> still a duplicate: ${JSON.stringify(dup2)}`)
  const imagesBefore = await storedImages(pool)
  const known = await upload([f1, f2], pngOf('e2e-vr-capture-a2', 'vr-a2.png'), a)
  c.ok(countsOf(known) === outcomeOf(a, 'VRCA', { waiting: 0, dropped: 2, possibleDuplicates: 0 }) && namedKinds(known).join() === 'booked,rejected',
    `a different screenshot of the booked fill and the rejected one -> waiting 0, dropped 2, both named (booked, rejected): ${JSON.stringify(known)}`)
  // The guess drop dated today (in cycle 1) is set aside until the cycle's last day, so this screenshot is stored (an all-dropped one with no listed
  // set-aside read is not); the one dated before the first cycle is recorded as a read but never listed.
  c.ok(asideOf(known) === 1 && await storedImages(pool) === imagesBefore + 1, `the upload whose fills were all dropped set 1 aside (the other is dated before cycle 1) and its screenshot was stored: ${imagesBefore} stored before, ${await storedImages(pool)} after`)
  const aside = (await jsonOf(await call('GET', `/vr/runs/${a}/pending/set-aside`))) as { readId: number; hasImage: boolean; matched: { kind: string } | null }[]
  c.ok(aside.length === 1 && aside[0]!.hasImage && aside[0]!.matched?.kind === 'booked', `GET /api/vr/runs/:id/pending/set-aside lists the one read with its screenshot and what it matched: ${JSON.stringify(aside)}`)
  const d5 = await detail(a)
  c.ok(d5.pendingCount === 0 && d5.books.shares === 288 && d5.books.poolCents === 4_832_156, 'nothing waits and the books are unchanged: 288 sh, Pool 4832156c')

  // ---- 5b. a second screenshot of the day is matched by order price ----------
  const rung2 = d0.ladder.buy[1] // the same lot, the next rung
  c.ok(rung2.shares === rung.shares, `the second buy rung has the same lot: ${rung2.shares}`)
  const buysToday = (await fillsOf(a)).filter((f) => f.side === 'buy' && f.filledOn === today)
  c.ok(buysToday.length === 3, `VRCA has 3 buys dated today before the screenshot: the opening buy, the rung fill and the edited fill (got ${buysToday.length})`)
  // The screenshot of the whole day: the three booked buys (the typed opening buy among them) and the next rung's fill.
  const dayShown: VisionFill[] = [
    { side: 'buy', ticker: 'VRCA', shares: 277, price: '180.00', date: today },
    { ...f1, date: today },
    { side: 'buy', ticker: 'VRCA', shares: 6, price: '175.00', date: today },
  ]
  const next = await upload([...dayShown, { side: 'buy', ticker: 'VRCA', shares: rung2.shares, price: formatUsd(BigInt(rung2.price)), date: today, orderPrice: formatUsd(BigInt(rung2.price)) }],
    pngOf('e2e-vr-capture-a3', 'vr-a3.png'), a)
  c.ok(countsOf(next) === outcomeOf(a, 'VRCA', { waiting: 1, dropped: 3, possibleDuplicates: 0 }), `a second screenshot of the whole day -> waiting 1 (the next rung's fill), dropped 3 (the booked buys), not marked: ${JSON.stringify(next)}`)
  c.ok(asideOf(next) === 3, `its three guess drops were set aside: ${asideOf(next)}`)
  const sharesBefore = (await detail(a)).books.shares
  const allA = await pressChecked(a)
  const allABody = (await jsonOf(allA)) as { days: { status: string; booked: number; deleted: number }[] }
  c.ok(allA.status === 200 && allABody.days.length === 1 && allABody.days[0]!.status === 'done' && allABody.days[0]!.booked === 1 && allABody.days[0]!.deleted === 0,
    `confirm checked books the next rung and deletes none of the three buys the screenshot showed: booked 1, deleted 0 (got ${JSON.stringify(allABody)})`)
  c.ok((await detail(a)).books.shares === sharesBefore + rung2.shares, `VRCA holds ${sharesBefore + rung2.shares} sh: the three buys stay and the next rung is added`)
  const rung2Price = BigInt(rung2.price)
  const misread = await upload([{ side: 'buy', ticker: 'VRCA', shares: rung2.shares, price: formatUsd(rung2Price - 100n), date: today, orderPrice: formatUsd(rung2Price) }],
    pngOf('e2e-vr-capture-a4', 'vr-a4.png'), a)
  c.ok(JSON.stringify(misread) === outcomeOf(a, 'VRCA', { waiting: 1, dropped: 0, possibleDuplicates: 1 }), `a fill with the booked second rung fill's order price and another price -> marked: ${JSON.stringify(misread)}`)
  const [marked] = await pendingOf(a)
  c.ok(marked?.dupPrice === rung2.price && marked.orderPrice === rung2.price, `it cites ${rung2.price} and carries order price ${rung2.price}`)
  c.ok((await call('POST', `/vr/runs/${a}/pending/${marked.id}/reject`, {})).status === 204, 'reject it: nothing waits on VRCA again')

  // ---- 6. the hold: waiting fills stop the morning cycle step ----------------
  const b = await createVr('E2E VR held', 'VRCB', 1_000_000)
  await openingBuy(b, 27)
  const heldRead: VisionFill[] = [{ side: 'buy', ticker: 'VRCB', shares: 1, price: '179.00' }] // undated: the capture date is used
  const heldEvents = await upload(heldRead, pngOf('e2e-vr-capture-b', 'vr-b.png'), b)
  c.ok(JSON.stringify(heldEvents) === outcomeOf(b, 'VRCB', { waiting: 1, dropped: 0, possibleDuplicates: 0 }), `VRCB upload -> waiting 1: ${JSON.stringify(heldEvents)}`)
  const heldLines = (await viewOf(b)).flatMap((g) => g.lines)
  c.ok(heldLines.length === 1 && heldLines[0]!.left?.handOnly === 'undated', `the view holds the row whose date was not read back: hand-only undated: ${JSON.stringify(heldLines)}`)
  const allB = await pressChecked(b)
  c.ok(allB.status === 200 && ((await jsonOf(allB)) as { days: unknown[] }).days.length === 0, 'the press ticks nothing of it: no day is sent')
  const waitingB = await pendingOf(b)
  c.ok(waitingB.length === 1 && waitingB[0].dateRead === false && (await detail(b)).pendingCount === 1, 'the undated row is still waiting after the press (pendingCount 1)')

  const heldBefore = msgsOf('VRCB').length
  const quietA = msgsOf('VRCA').length
  c.ok((await runMorning()) === 'sent', 'morning pipeline ran with a fill waiting on VRCB')
  const heldText = t('vr-cycle-held', 'en', { name: 'E2E VR held', ticker: 'VRCB', n: 1 })
  const heldMsgs = msgsOf('VRCB').slice(heldBefore).map((m) => m.text)
  c.ok(JSON.stringify(heldMsgs) === JSON.stringify([heldText]), `the new VRCB message is the held message, nothing else: ${JSON.stringify(heldMsgs.map((m) => m.slice(0, 70)))}`)
  const dHeld = await detail(b)
  c.ok(dHeld.cycle === null && dHeld.pendingCount === 1 && !msgsOf('VRCB').some((m) => m.text.includes('— VR cycle 1:')), 'no cycle opened on VRCB while the fill waits: cycle null, no cycle digest sent')
  c.ok(msgsOf('VRCA').length === quietA, 'VRCA (mid-cycle, nothing waiting) stayed silent: the hold is per run')

  const rejB = await call('POST', `/vr/runs/${b}/pending/${waitingB[0].id}/reject`, {})
  c.ok(rejB.status === 204, `reject the waiting VRCB fill -> 204 (got ${rejB.status})`)
  const afterRejectB = msgsOf('VRCB').length
  c.ok((await runMorning()) === 'sent', 'morning pipeline ran again after the fill was rejected')
  const head = t('vr-cycle-head', 'en', { name: 'E2E VR held', ticker: 'VRCB', seq: 1, start: today, end: addDays(today, VR_CYCLE_DAYS - 1) })
  const openedB = msgsOf('VRCB').slice(afterRejectB).map((m) => m.text)
  c.ok(openedB.length >= 1 && openedB.some((m) => m.includes(head)) && !openedB.includes(heldText), `one VRCB digest now carries the cycle 1 head and the held message is gone: ${JSON.stringify(openedB.map((m) => m.slice(0, 70)))}`)
  const dOpen = await detail(b)
  const cy = dOpen.cycle
  c.ok(cy?.seq === 1 && cy.scheduledStart === today && cy.startDate === today && cy.openShares === 27 && cy.vCents === 500_000 && cy.openPoolCents === 513_950 && dOpen.pendingCount === 0,
    `VRCB cycle 1 opened: ${today}, 27 sh, V 500000c, Pool 513950c (1000000 - 27 x 18000 - 50)`)
  c.ok(msgsOf('VRCA').length === quietA, 'VRCA is still silent')

  // ---- 7. a ticker traded by one MR run and one VR run -----------------------
  const mr = await call('POST', '/mr/runs', { name: 'E2E MR shared', ticker: 'VRCM', poolCents: 1_000_000, costPpm: 1_000 })
  c.ok(mr.status === 201, 'POST /api/mr/runs mean-reversion VRCM -> 201')
  const mrId = ((await jsonOf(mr)) as { id: number }).id
  const vrId = await createVr('E2E VR shared', 'VRCM', 1_000_000)
  const sharedFill: VisionFill = { side: 'buy', ticker: 'VRCM', shares: 3, price: '20.00', date: today }
  const sentBefore = sent.length
  const asMr = await c.upload([sharedFill], formOf(pngOf('e2e-vr-capture-m-mr', 'vr-m-mr.png'), { strategy: 'mr' }))
  const asMrText = await asMr.text()
  const asMrEvents = JSON.parse(asMrText).events
  c.ok(asMr.status === 200 && asMrEvents.length === 1 && asMrEvents[0].type === 'outcome' && asMrEvents[0].runId === mrId && asMrEvents[0].outcome.pending?.length === 1,
    `strategy mr for a ticker with one MR and one VR run -> a single outcome on the MR run: ${asMrText}`)
  c.ok(!asMrText.includes('"fills"'), 'the browser answer carries no fills')
  const mrPending = ((await jsonOf(await call('GET', '/mr/pending'))) as any[]).filter((r) => r.runId === mrId)
  c.ok(mrPending.length === 1 && (await pendingOf(vrId)).length === 0, 'one row waits on the MR run and none on the VR run')

  const asVr = await c.upload([sharedFill], formOf(pngOf('e2e-vr-capture-m-vr', 'vr-m-vr.png'), { strategy: 'vr' }))
  const asVrEvents = ((await jsonOf(asVr)) as { events: any[] }).events
  c.ok(asVr.status === 200 && JSON.stringify(asVrEvents) === outcomeOf(vrId, 'VRCM', { waiting: 1, dropped: 0, possibleDuplicates: 0 }),
    `strategy vr for the same ticker -> a single vr-outcome on the VR run: ${JSON.stringify(asVrEvents)}`)
  c.ok((await pendingOf(vrId)).length === 1 && ((await jsonOf(await call('GET', '/mr/pending'))) as any[]).filter((r) => r.runId === mrId).length === 1, 'one row waits on each run')
  c.ok(sent.length === sentBefore, `the two uploads sent no Telegram message (${sentBefore} sent before and after)`)
  for (const row of mrPending) c.ok((await call('POST', `/mr/pending/${row.id}/reject`, {})).status === 200, `reject the MR row ${row.id} -> 200`)
  for (const row of await pendingOf(vrId)) c.ok((await call('POST', `/vr/runs/${vrId}/pending/${row.id}/reject`, {})).status === 204, `reject the VR row ${row.id} -> 204`)
  c.ok((await detail(vrId)).pendingCount === 0, 'nothing waits on either run')

  // ---- tidy up: a step appended later starts quiet ---------------------------
  const closed = await Promise.all([a, b, vrId].map((id) => call('PATCH', `/vr/runs/${id}`, { status: 'closed' })))
  c.ok(closed.every((r) => r.status === 200), 'the three VR runs of this step close -> 200')
}
