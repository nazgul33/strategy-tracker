/**
 * Two more VR screenshot stories, on a run of their own (VRCR, no cycle: no morning runs while it lives):
 *   Confirm checked on the view: the view lists the two rows and every fill of the day and side, the typed 10 sh of today
 *   included; a press that ticks a row the view does not show finds the day stale and writes nothing; the press that ticks
 *   the two rows and the typed fill books the two rows, deletes the typed fill and leaves the fill of another day
 *   a closed run is a record: once VRCR is closed a fill, a cash movement, the settings, an edit, a Confirm checked that ticks the waiting row and an empty one
 *   answer 409 `run-closed` and change nothing; rejecting a waiting row stays allowed; a screenshot pinned to the run is
 *   refused with one `run-closed` event and the fake vision endpoint is not asked
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { formOf, pngOf } from './e2e-photo'
import { shownOf } from './e2e-vr-press'

export async function checkVrClosedRun(c: E2eCtx, today: string): Promise<void> {
  const prev = prevTradingDay(today)
  const call = (method: string, path: string, body?: unknown) => c.req(method, path, body, c.token)
  const created = await call('POST', '/vr/runs', { name: 'E2E VR replace', ticker: 'VRCR', cashCents: 1_000_000 })
  c.ok(created.status === 201, 'POST /api/vr/runs VRCR -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  const fillsOf = async (): Promise<any[]> => jsonOf(await call('GET', `/vr/runs/${id}/fills`))
  const pendingOf = (): Promise<any[]> => shownOf(call, id)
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

  // ---- Confirm checked: the view, a press that ticks a row the view does not show, the press ----
  const events = await upload([
    { side: 'buy', ticker: 'VRCR', shares: 6, price: '179.00', date: today },
    { side: 'buy', ticker: 'VRCR', shares: 4, price: '181.00', date: today },
  ], 'two')
  c.ok(events.length === 1 && events[0].type === 'vr-outcome' && events[0].outcome.waiting === 2 && events[0].outcome.dropped === 0, `the screenshot of two buys leaves both waiting: ${JSON.stringify(events)}`)
  const rows = await pendingOf()
  const typedToday = (await fillsOf()).find((f) => f.shares === 10)
  const viewRes = await call('GET', `/vr/runs/${id}/pending/view`)
  const group = ((await jsonOf(viewRes)) as { groups: { day: string; side: string; version: string; lines: { left: { key: string } | null; right: { key: string } | null }[] }[] }).groups.find((g) => g.day === today && g.side === 'buy')
  const lefts = (group?.lines ?? []).flatMap((l) => (l.left ? [l.left.key] : []))
  const rights = (group?.lines ?? []).flatMap((l) => (l.right ? [l.right.key] : []))
  c.ok(viewRes.status === 200 && group !== undefined && lefts.length === 2 && rows.every((r) => lefts.includes(`L${r.id}`)) && rights.length === 1 && rights[0] === `R${typedToday.id}`,
    `the view lists both rows and the typed 10 sh of today, not the fill of ${prev}: ${JSON.stringify(group)}`)
  const press = (take: string[], del: string[]) => call('POST', `/vr/runs/${id}/pending/confirm-checked`, { groups: [{ day: today, side: 'buy', version: group!.version, take: take.map((key) => ({ key })), delete: del, keep: [] }] })
  const before = JSON.stringify(await fillsOf())
  const stale = await press([`L${rows[0].id}`, 'L999999'], [])
  const staleBody = (await jsonOf(stale)) as { days: { status: string; booked: number }[] }
  c.ok(stale.status === 200 && staleBody.days.length === 1 && staleBody.days[0]!.status === 'stale' && staleBody.days[0]!.booked === 0, `a press that ticks a row the view does not show -> the day is stale (got ${stale.status} ${JSON.stringify(staleBody)})`)
  c.ok(JSON.stringify(await fillsOf()) === before && (await pendingOf()).length === 2, 'the stale press wrote nothing: the fills are as they were and both rows wait')
  const pressed = await press(lefts, rights)
  const pressedBody = (await jsonOf(pressed)) as { days: { status: string; booked: number; deleted: number }[]; ask: unknown }
  c.ok(pressed.status === 200 && pressedBody.ask === null && pressedBody.days.length === 1 && pressedBody.days[0]!.status === 'done' && pressedBody.days[0]!.booked === 2 && pressedBody.days[0]!.deleted === 1,
    `the press that ticks both rows and the typed fill books 2 and deletes 1 (got ${pressed.status} ${JSON.stringify(pressedBody)})`)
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
  const closedGroup = ((await jsonOf(await call('GET', `/vr/runs/${id}/pending/view`))) as { groups: { day: string; side: string; version: string }[] }).groups.find((g) => g.day === today && g.side === 'buy')
  if (closedGroup === undefined) throw new Error('VRCR: no today:buy group in the view of the closed run')
  const tickRow = { groups: [{ day: closedGroup.day, side: closedGroup.side, version: closedGroup.version, take: [{ key: `L${row.id}` }], delete: [], keep: [] }] }
  const snapshot = async () => JSON.stringify([await jsonOf(await call('GET', `/vr/runs/${id}`)), await fillsOf(), await jsonOf(await call('GET', `/vr/runs/${id}/cash`))])
  const state = await snapshot()
  const refused: Array<[string, string, string, unknown]> = [
    ['a typed fill', 'POST', `/vr/runs/${id}/fills`, { side: 'buy', shares: 1, price: '170.00', filledOn: today }],
    ['a cash movement', 'POST', `/vr/runs/${id}/cash`, { kind: 'deposit', amountCents: 1_000, movedOn: today }],
    ['the settings', 'POST', `/vr/runs/${id}/settings`, { g: 10, formula: 'basic', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 0 }],
    ['an edit of the waiting row', 'PUT', `/vr/runs/${id}/pending/${row.id}`, { side: 'buy', shares: 3, price: '175.00', filledOn: today }],
    ['a Confirm checked that ticks the waiting row', 'POST', `/vr/runs/${id}/pending/confirm-checked`, tickRow],
    ['a Confirm checked', 'POST', `/vr/runs/${id}/pending/confirm-checked`, { groups: [] }],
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
