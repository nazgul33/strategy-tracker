/**
 * Two more VR screenshot stories, on a run of their own (VRCR, no cycle: no morning runs while it lives):
 *   Confirm all with its preview: the preview lists the rows to book and the fill to replace; a press that carries a list
 *   that is not the preview's is refused 409 `vr-pending-changed` and writes nothing; the press with the preview's ids books
 *   the two rows, replaces the typed fill of the same day and side and keeps the fill of another day
 *   a closed run is a record: once VRCR is closed a fill, a cash movement, the settings, an edit, a confirm and a Confirm all
 *   answer 409 `run-closed` and change nothing; rejecting a waiting row stays allowed; a screenshot pinned to the run is
 *   refused with one `run-closed` event and the fake vision endpoint is not asked
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { formOf, pngOf } from './e2e-photo'

export async function checkVrClosedRun(c: E2eCtx, today: string): Promise<void> {
  const prev = prevTradingDay(today)
  const call = (method: string, path: string, body?: unknown) => c.req(method, path, body, c.token)
  const created = await call('POST', '/vr/runs', { name: 'E2E VR replace', ticker: 'VRCR', cashCents: 1_000_000 })
  c.ok(created.status === 201, 'POST /api/vr/runs VRCR -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  const fillsOf = async (): Promise<any[]> => jsonOf(await call('GET', `/vr/runs/${id}/fills`))
  const pendingOf = async (): Promise<any[]> => jsonOf(await call('GET', `/vr/runs/${id}/pending`))
  const upload = async (fills: VisionFill[], name: string): Promise<any[]> => {
    const res = await c.upload(fills, formOf(pngOf(`e2e-vr-closed-${name}`, `${name}.png`), { runId: id }))
    c.ok(res.status === 200, `upload ${name} -> 200 (got ${res.status})`)
    return ((await jsonOf(res)) as { events: any[] }).events
  }
  const typed = async (shares: number, price: string, filledOn: string) => {
    const res = await call('POST', `/vr/runs/${id}/fills`, { side: 'buy', shares, price, fee: '0.50', filledOn })
    c.ok(res.status === 201, `POST /api/vr/runs/${id}/fills ${shares} sh @ ${price} on ${filledOn} -> 201`)
  }
  await typed(10, '180.00', today)
  await typed(3, '170.00', prev)

  // ---- Confirm all: the preview, a press that is not the preview's, the press ----
  const events = await upload([
    { side: 'buy', ticker: 'VRCR', shares: 6, price: '179.00', date: today },
    { side: 'buy', ticker: 'VRCR', shares: 4, price: '181.00', date: today },
  ], 'two')
  c.ok(events.length === 1 && events[0].type === 'vr-outcome' && events[0].outcome.waiting === 2 && events[0].outcome.dropped === 0, `the screenshot of two buys leaves both waiting: ${JSON.stringify(events)}`)
  const rows = await pendingOf()
  const typedToday = (await fillsOf()).find((f) => f.shares === 10)
  const previewRes = await call('GET', `/vr/runs/${id}/pending/confirm-all`)
  const preview = (await jsonOf(previewRes)) as { book: { id: number }[]; replace: { id: number }[]; skippedSuperseded: number }
  c.ok(previewRes.status === 200 && preview.book.length === 2 && preview.replace.length === 1 && preview.replace[0]!.id === typedToday.id && preview.skippedSuperseded === 0,
    `the preview lists both rows to book and the typed 10 sh of today to replace, not the fill of ${prev}: ${JSON.stringify(preview)}`)
  const before = JSON.stringify(await fillsOf())
  const stale = await call('POST', `/vr/runs/${id}/pending/confirm-all`, { seen: { rowIds: [rows[0].id], replaceFillIds: preview.replace.map((f) => f.id) } })
  c.ok(stale.status === 409 && (await jsonOf(stale)).error === 'vr-pending-changed', `a press that names one row of the two the plan books -> 409 vr-pending-changed (got ${stale.status})`)
  c.ok(JSON.stringify(await fillsOf()) === before && (await pendingOf()).length === 2, 'the refused press wrote nothing: the fills are as they were and both rows wait')
  const pressed = await call('POST', `/vr/runs/${id}/pending/confirm-all`, { seen: { rowIds: preview.book.map((r) => r.id), replaceFillIds: preview.replace.map((f) => f.id) } })
  c.ok(pressed.status === 200 && JSON.stringify(await jsonOf(pressed)) === JSON.stringify({ confirmed: 2, replaced: 1, skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 }),
    `the press with the preview's ids books 2 and replaces 1 (got ${pressed.status})`)
  const after = await fillsOf()
  c.ok(after.length === 3 && !after.some((f) => f.shares === 10) && after.some((f) => f.shares === 3 && f.filledOn === prev) && after.filter((f) => f.source === 'capture' && f.filledOn === today).length === 2,
    `three fills: the 3 sh of ${prev} kept, the two captured buys of today, the typed 10 sh gone: ${JSON.stringify(after.map((f) => [f.shares, f.filledOn, f.source]))}`)
  c.ok((await pendingOf()).length === 0, 'nothing waits after the press')

  // ---- a closed run is a record -----------------------------------------------
  const one = await upload([{ side: 'buy', ticker: 'VRCR', shares: 2, price: '175.00', date: today }], 'one')
  c.ok(one.length === 1 && one[0].outcome.waiting === 1, `a third screenshot leaves one row waiting: ${JSON.stringify(one)}`)
  const [row] = await pendingOf()
  const closing = await call('PATCH', `/vr/runs/${id}`, { status: 'closed' })
  c.ok(closing.status === 200, 'PATCH the VRCR run closed -> 200')
  const snapshot = async () => JSON.stringify([await jsonOf(await call('GET', `/vr/runs/${id}`)), await fillsOf(), await jsonOf(await call('GET', `/vr/runs/${id}/cash`))])
  const state = await snapshot()
  const refused: Array<[string, string, string, unknown]> = [
    ['a typed fill', 'POST', `/vr/runs/${id}/fills`, { side: 'buy', shares: 1, price: '170.00', filledOn: today }],
    ['a cash movement', 'POST', `/vr/runs/${id}/cash`, { kind: 'deposit', amountCents: 1_000, movedOn: today }],
    ['the settings', 'POST', `/vr/runs/${id}/settings`, { g: 10, formula: 'basic', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 0 }],
    ['an edit of the waiting row', 'PUT', `/vr/runs/${id}/pending/${row.id}`, { side: 'buy', shares: 3, price: '175.00', filledOn: today }],
    ['a confirm of the waiting row', 'POST', `/vr/runs/${id}/pending/${row.id}/confirm`, {}],
    ['a Confirm all', 'POST', `/vr/runs/${id}/pending/confirm-all`, { seen: { rowIds: [row.id], replaceFillIds: [] } }],
  ]
  for (const [name, method, path, body] of refused) {
    const res = await call(method, path, body)
    c.ok(res.status === 409 && (await jsonOf(res)).error === 'run-closed', `${name} on the closed run -> 409 run-closed (got ${res.status})`)
  }
  c.ok(await snapshot() === state && (await pendingOf()).length === 1, 'the closed run is as it was: detail, fills and cash unchanged, the row still waits')
  const asked = c.visionCalls()
  const pinned = await c.upload([{ side: 'buy', ticker: 'VRCR', shares: 1, price: '170.00', date: today }], formOf(pngOf('e2e-vr-closed-pinned', 'pinned.png'), { runId: id }))
  const pinnedEvents = ((await jsonOf(pinned)) as { events: Array<{ type: string }> }).events
  c.ok(pinned.status === 200 && pinnedEvents.length === 1 && pinnedEvents[0]!.type === 'run-closed', `a screenshot pinned to the closed run -> one run-closed event: ${JSON.stringify(pinnedEvents)}`)
  c.ok(c.visionCalls() === asked && (await pendingOf()).length === 1, `the fake vision endpoint was not asked (${asked} calls before and after) and no row was added`)
  const rejected = await call('POST', `/vr/runs/${id}/pending/${row.id}/reject`, {})
  c.ok(rejected.status === 204 && (await pendingOf()).length === 0, `rejecting the waiting row stays allowed on the closed run -> 204 (got ${rejected.status})`)
}
