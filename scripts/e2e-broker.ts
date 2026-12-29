/**
 * BRK, the broker story of the operator e2e: runs on a broker account at Manual, through the real HTTP app and the real repositories, over the fake
 * platform (no order is placed, nothing leaves the process; the loopback WebSocket check is the only socket).
 *   1  an account is added; its label reads `****7801`
 *   2  a VR run on it: an unknown ticker refused with nothing written, SOXL created, its panel at `manual` with no live connection and no orders
 *   3  a pinned web upload to the account run is refused (409 `account-run`)
 *   4  the owner's SOXL order fills at the broker; the 16:20 close sweep stores it, Pending shows one broker row, `vr_fills` is untouched, one line is sent
 *   5  a second sweep writes and sends nothing
 *      then a refused login is told once over two sweeps, kept in `broker_account_reads`, and the next good read says the account can be read again
 *   6  two MR runs on TQQQ: the owner's order is asked about on Telegram, answered for the second run, answered again
 *   7  the account in use is refused; with the runs closed it is retired, its label stays on the run, and its nickname is free again
 *   8  the runtime's WebSocket, on a loopback echo server
 * The runs' links are dated before the session day (a link made now would postdate the story's own clock, and a new run takes no earlier trades).
 */
import { fakeFill, fakeOwnerOrder } from '../packages/brokers/src/fake/fake'
import { accountLabel } from '../apps/server/src/wire/broker/notices'
import { jsonOf, ok } from './e2e-ctx'
import { ACCOUNT, CHAT, DAY, checkRuntimeWebSocket, makeBrokerStory, requestOf, SWEEP, type Sent } from './e2e-broker-kit'
import type { E2eCtx } from './e2e-ctx'
import { formOf, pngOf } from './e2e-photo'
import type { Repos } from './e2e-harness'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { Pool } from './e2e-price-bars-kit'

const SOXL = { orderNo: '1741315', orderDate: DAY, ticker: 'SOXL', side: 'buy' as const, type: 'loc' as const, price: 200_000n, shares: 3, placedAt: '2026-12-18 23:40:05' }
const TQQQ = { orderNo: '1741400', orderDate: DAY, ticker: 'TQQQ', side: 'sell' as const, type: 'limit' as const, price: 600_000n, shares: 10, placedAt: '2026-12-18 23:40:05' }
const TQQQ_FILLS = [
  { execNo: '1', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:00' },
  { execNo: '2', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:01' },
  { execNo: '3', shares: 4, price: 600_500n, filledAt: '2026-12-19 06:00:02' },
]
const SAME = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const rowsOf = (v: any): any[] => (v.groups ?? v.runs?.[0]?.groups ?? []).flatMap((g: any) => g.lines.flatMap((l: any) => (l.left === null ? [] : [l.left])))

export async function checkBrokerRuns(c: E2eCtx, repos: Repos, http: HttpDeps, pool: Pool): Promise<void> {
  const s = makeBrokerStory(repos, http)
  const call = requestOf(s.app, c.token)
  const count = async (sql: string, ...v: unknown[]): Promise<number> => Number(((await pool.query(sql, v)) as [{ n: unknown }[], unknown])[0][0]!.n)
  const dateLinks = (): Promise<unknown> => pool.query("UPDATE run_brokers SET created_at = '2026-12-01 15:00:00'")
  try {
    // ---- 1: the account ---------------------------------------------------------------------------------------------------------------------------
    const added = await call('POST', '/broker/accounts', ACCOUNT)
    const account = (await jsonOf(added)) as { id: number; nickname: string; platform: string; accountLast4: string }
    ok(added.status === 201 && account.accountLast4 === '7801' && accountLabel(account, 'en') === 'Main US · Meritz · ****7801',
      `POST /api/broker/accounts Main US (meritz) -> 201, label ${accountLabel(account, 'en')}`)

    // ---- 2: a VR run on it --------------------------------------------------------------------------------------------------------------------------
    const vrBody = { name: 'SOXL VR', cashCents: 10_000_000, brokerAccountId: account.id }
    const unknown = await call('POST', '/vr/runs', { ...vrBody, name: 'NOPE VR', ticker: 'NOPE' })
    ok(unknown.status === 422 && (await jsonOf(unknown)).error === 'broker-ticker-unknown' && (await count("SELECT COUNT(*) n FROM strategy_runs WHERE ticker = 'NOPE'")) === 0,
      'POST /api/vr/runs NOPE on the account -> 422 broker-ticker-unknown, and no run is written')
    const created = await call('POST', '/vr/runs', { ...vrBody, ticker: 'SOXL' })
    const vrId = ((await jsonOf(created)) as { id: number }).id
    ok(created.status === 201, `POST /api/vr/runs SOXL on the account -> 201 (run ${vrId})`)
    await dateLinks()
    const panel = async (id: number): Promise<any> => ((await jsonOf(await call('GET', `/runs/${id}/broker`))) as { broker: any }).broker
    const first = await panel(vrId)
    ok(first.level === 'manual' && first.live === 'off' && first.orders.length === 0 && first.account.accountLast4 === '7801',
      `GET /api/runs/${vrId}/broker: level manual, live off (no WebSocket given), no orders`)

    // ---- 3: no upload ---------------------------------------------------------------------------------------------------------------------------------
    const upload = await call('POST', '/captures', formOf(pngOf('e2e-broker-upload', 'broker.png'), { runId: vrId }))
    ok(upload.status === 409 && (await jsonOf(upload)).error === 'account-run', `a pinned web upload to run ${vrId} -> 409 account-run (got ${upload.status})`)

    // ---- 4: the owner's order fills; the 16:20 sweep (no roll of the day: today's list still holds the order and its fee) ------------------------------
    const fillsBefore = ((await jsonOf(await call('GET', `/vr/runs/${vrId}/fills`))) as unknown[]).length
    fakeOwnerOrder(s.fake, SOXL)
    fakeFill(s.fake, SOXL.orderNo, [{ execNo: '1', shares: 3, price: 199_800n, filledAt: '2026-12-19 06:00:00' }], 300n)
    s.at(SWEEP)
    ok((await s.w.jobs!.sweep('close')) === '1 accounts, 1 orders final, 1 fills waiting, 0 asks', 'the 16:20 close sweep: 1 account, 1 order final, 1 fill waiting, 0 asks')
    const shown = await panel(vrId)
    const order = shown.orders[0]
    ok(shown.day === DAY && shown.orders.length === 1 && order.status === 'filled' && order.origin === 'owner' && order.filledShares === 3, `the panel of ${shown.day} shows the order filled, origin owner: ${JSON.stringify(order)}`)
    const view = await jsonOf(await call('GET', `/vr/runs/${vrId}/pending/view`))
    const [row, ...more] = rowsOf(view)
    ok(more.length === 0 && row?.source === 'broker' && row.shares === 3 && row.price === '199800' && row.fee === 3, `the VR Pending view has one broker row, 3 sh @ 19.98, fee 0.03: ${JSON.stringify(row)}`)
    ok(((await jsonOf(await call('GET', `/vr/runs/${vrId}/fills`))) as unknown[]).length === fillsBefore && (await count('SELECT COUNT(*) n FROM vr_fills WHERE run_id = ?', vrId)) === fillsBefore,
      'vr_fills is unchanged: nothing is booked before the owner confirms')
    ok(s.sent.some((m) => m.chatId === CHAT && m.text === `Run #${vrId} SOXL: 1 Meritz fill waits in Pending`), `Telegram got "Run #${vrId} SOXL: 1 Meritz fill waits in Pending"`)

    // ---- 5: a second sweep changes nothing -----------------------------------------------------------------------------------------------------------
    const tables = (): Promise<number[]> => Promise.all(['broker_orders', 'broker_fills', 'vr_pending_fills', 'notifications'].map((t) => count(`SELECT COUNT(*) n FROM ${t}`)))
    const [before, sentBefore] = [await tables(), s.sent.length]
    await s.w.jobs!.sweep('close')
    ok(SAME(await tables(), before) && s.sent.length === sentBefore, 'a second sweep writes no row and sends nothing')

    s.fake.seed.fail = 'login'
    await s.w.jobs!.sweep('close')
    await s.w.jobs!.sweep('close')
    const label = 'Main US · Meritz · ****7801'
    const refusedLogin = `${label} cannot be read: login refused. Fills of run #${vrId} SOXL are not arriving. Check the app key and secret under Settings > Accounts.`
    ok(SAME(s.sent.slice(sentBefore).map((m) => m.text), [refusedLogin]), `two sweeps with a refused login send one message: ${refusedLogin}`)
    ok((await count("SELECT COUNT(*) n FROM broker_account_reads WHERE account_id = ? AND failures = 2 AND told_failure = 'login'", account.id)) === 1, 'broker_account_reads holds the outage and what was told')
    s.fake.seed.fail = null
    await s.w.jobs!.sweep('close')
    const readAgain = `${label} can be read again. Orders since 2026-12-17 were read; check Pending.`
    ok(SAME(s.sent.slice(sentBefore).map((m) => m.text), [refusedLogin, readAgain]), `the next good read says: ${readAgain}`)

    // ---- 6: two MR runs on TQQQ: the owner's order is asked about -----------------------------------------------------------------------------------
    const runIds: number[] = []
    for (const name of ['TQQQ A', 'TQQQ B']) {
      const r = await call('POST', '/mr/runs', { name, ticker: 'TQQQ', poolCents: 5_000_000, costPpm: 1_000, brokerAccountId: account.id })
      ok(r.status === 201, `POST /api/mr/runs ${name} on the account -> 201`)
      runIds.push(((await jsonOf(r)) as { id: number }).id)
    }
    const [runA, runB] = runIds as [number, number]
    await dateLinks()
    fakeOwnerOrder(s.fake, TQQQ)
    fakeFill(s.fake, TQQQ.orderNo, TQQQ_FILLS, 512n)
    const mark = s.sent.length
    ok((await s.w.jobs!.sweep('close')) === '1 accounts, 1 orders final, 0 fills waiting, 1 asks', 'the sweep with two candidate runs: 1 order final, 0 fills waiting, 1 ask')
    const ask = s.sent.slice(mark).find((m: Sent) => m.extra !== undefined)
    const keys = ((ask?.extra?.reply_markup as { inline_keyboard: { callback_data: string }[][] } | undefined)?.inline_keyboard ?? []).flat().map((b) => b.callback_data)
    const oid = Number(/^bk:f:(\d+):/.exec(keys[0] ?? '')?.[1])
    ok(Number.isInteger(oid) && SAME(keys, [`bk:f:${oid}:${runA}`, `bk:f:${oid}:${runB}`, `bk:f:${oid}:0`]), `one ask went out with the buttons ${keys.join(', ')}`)
    ok((await panel(runA)).asks.length === 1 && (await panel(runA)).asks[0].orderId === oid, `the panel of Run #${runA} lists the ask`)
    const replies = (): string[] => s.sent.map((m) => m.text)
    await s.w.onBrokerAction(CHAT, `bk:f:${oid}:${runB}`)
    ok(replies().at(-1)!.includes(`goes to Run #${runB} TQQQ B`), `the press for Run #${runB} replies: ${replies().at(-1)}`)
    const mr = rowsOf(await jsonOf(await call('GET', `/mr/pending/view?runId=${runB}`)))
    ok(mr.length === 2 && SAME(mr.map((r) => [r.source, r.shares, r.price, r.fee]).sort(), [['broker', 4, '600500', 0], ['broker', 6, '600000', 5]]),
      `the MR Pending of Run #${runB} has two broker rows (6 @ 60.00 fee 0.05, 4 @ 60.05 fee 0.00): ${JSON.stringify(mr.map((r) => [r.shares, r.price, r.fee]))}`)
    ok((await panel(runA)).asks.length === 0, `the panel of Run #${runA} lists no ask any more`)
    await s.w.onBrokerAction(CHAT, `bk:f:${oid}:${runB}`)
    ok(replies().at(-1)!.includes(`already given to Run #${runB}`), `a second press replies: ${replies().at(-1)}`)

    // ---- 7: removal: refused while the runs are open, a retirement once they are closed ------------------------------------------------------------
    const refused = await call('DELETE', `/broker/accounts/${account.id}`)
    const body = (await jsonOf(refused)) as { error: string; runs: { id: number; name: string }[] }
    ok(refused.status === 409 && body.error === 'account-in-use' && SAME(body.runs.map((r) => r.id).sort(), [vrId, runA, runB].sort()), `DELETE the account -> 409 account-in-use naming runs ${body.runs?.map((r) => r.id).join(', ')}`)
    for (const [path, id] of [['/vr/runs', vrId], ['/mr/runs', runA], ['/mr/runs', runB]] as const) {
      ok((await call('PATCH', `${path}/${id}`, { status: 'closed' })).status === 200, `run ${id} is closed`)
    }
    ok((await call('DELETE', `/broker/accounts/${account.id}`)).status === 200, 'DELETE the account after the three runs closed -> 200 (retired: its history is kept)')
    const listed = (await jsonOf(await call('GET', '/broker/accounts'))) as { accounts: { id: number }[] }
    ok(listed.accounts.every((a) => a.id !== account.id), 'GET /api/broker/accounts no longer lists it')
    const closed = await panel(vrId)
    ok(accountLabel(closed.account, 'en') === 'Main US · Meritz · ****7801', `the closed run's panel still shows ${accountLabel(closed.account, 'en')}`)
    ok((await call('POST', '/broker/accounts', ACCOUNT)).status === 201, 'a new account named Main US is accepted (the retired nickname is free)')

    // ---- 8: the runtime's WebSocket -------------------------------------------------------------------------------------------------------------------
    await checkRuntimeWebSocket()
  } finally {
    await s.w.stop()
  }
}
