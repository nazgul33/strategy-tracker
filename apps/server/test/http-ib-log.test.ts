import { describe, test, expect, spyOn } from 'bun:test'
import { buildIbOrdersKeyboard } from '@st/telegram'
import { renderIbOrders, type IbOrdersView } from '@st/telegram/ib'
import { createRun } from './http-fakes'
import { ibSetup, newIbRun, seedClose, seedIbFill, type IbSetup } from './ib-http-fixture'

const THU_AM = '2026-12-03T15:00:00Z'
const TUE_AM = '2026-12-08T15:00:00Z'
const TUE_17H = '2026-12-08T22:00:00Z'

const addLog = (s: IbSetup, runId: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused' = 'morning') =>
  s.f.repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{"kind":"first-buy"}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })

const saveLog = async (s: IbSetup, runId: number): Promise<number> => (await s.req('POST', `/api/ib/runs/${runId}/resend`, { send: false })).body.logId
const listLog = async (s: IbSetup, runId: number) => (await s.req('GET', `/api/ib/runs/${runId}/log`)).body.entries
const NOT_CHECKABLE = { status: 409, body: { error: 'ib-log-not-checkable' } }
const SPLIT = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 }

/**
 * A run created on Thursday 2026-12-03 with that morning's plan logged (`first`). It buys 10 shares that day and sells them on 12-04, so by
 * Tuesday 12-08 its cycle 2 runs from Monday 12-07. A 2-for-1 split is then recorded for 12-08 and Tuesday's plan is logged (`second`).
 */
async function secondCycle() {
  const s = await ibSetup(THU_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-02', 100_000n)
  const first = await saveLog(s, id)
  await seedIbFill(s, id, 'buy', 10, 100_000n, '2026-12-03')
  await seedIbFill(s, id, 'sell', 10, 110_000n, '2026-12-04')
  s.setNow(TUE_AM)
  await seedClose(s, 'TQQQ', '2026-12-07', 110_000n)
  expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 2, startDate: '2026-12-07' })
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT.effectiveOn, numerator: SPLIT.ratioNum, denominator: SPLIT.ratioDen }, [], null)
  const second = await saveLog(s, id)
  expect(s.f.ib.logs.map((l) => [l.id, l.tradeDate, JSON.parse(l.stateJson).cycleSeq])).toEqual([[first, '2026-12-03', 1], [second, '2026-12-08', 2]])
  return { s, id, first, second }
}

// The Telegram view of a plan as the run page sends it.
function viewOf(runId: number, plan: any): IbOrdersView {
  return {
    runId, name: 'ib', ticker: 'TQQQ', date: plan.date, provisional: plan.provisional, cycleSeq: 1, kind: plan.kind, reverseDay: plan.reverseDay,
    reverseEnteredOn: plan.reverseEnteredOn, reverseReason: plan.reverseReason, t: plan.t, splits: 40, starPpm: plan.starPpm,
    starPrice: plan.starPrice === null ? null : BigInt(plan.starPrice), ref: { price: BigInt(plan.ref.price), source: plan.ref.source },
    lastClose: BigInt(plan.lastClose), shares: plan.shares, avg: plan.avg === null ? null : BigInt(plan.avg), cashCents: plan.cashCents,
    orders: plan.orders.map((o: any) => ({ ...o, price: o.price === null ? null : BigInt(o.price) })), warnings: plan.warnings,
    assumedSplits: plan.assumedSplits.map((a: any) => ({ ...a, avgBefore: a.avgBefore === null ? null : BigInt(a.avgBefore), avg: a.avg === null ? null : BigInt(a.avg) })),
    assumedDays: [],
  }
}

describe('GET /api/ib/runs/:id/log', () => {
  test('pages newest first with nextBefore', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const a = await addLog(s, id, '2026-12-02')
    const b = await addLog(s, id, '2026-12-03')
    const c = await addLog(s, id, '2026-12-04', 'skipped')
    const first = await s.req('GET', `/api/ib/runs/${id}/log?limit=2`)
    expect(first.status).toBe(200)
    expect(first.body.entries.map((e: { id: number }) => e.id)).toEqual([c, b])
    expect(first.body.nextBefore).toBe(b)
    expect(first.body.entries[0]).toEqual({
      id: c, tradeDate: '2026-12-04', kind: 'skipped', createdAt: expect.any(String), engineVersion: 1, state: { kind: 'first-buy' }, orders: [], explain: [],
      checkable: true, laterSplits: [],
    })
    const second = await s.req('GET', `/api/ib/runs/${id}/log?limit=2&before=${first.body.nextBefore}`)
    expect(second.body.entries.map((e: { id: number }) => e.id)).toEqual([a])
    expect(second.body.nextBefore).toBeNull()
  })
  test('a page that ends exactly at the last entry has no nextBefore', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await addLog(s, id, '2026-12-02')
    await addLog(s, id, '2026-12-03')
    expect((await s.req('GET', `/api/ib/runs/${id}/log?limit=2`)).body.nextBefore).toBeNull()
  })
  test('the default page is ten entries and leaves out another run', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const other = await newIbRun(s, { name: 'other' })
    for (let i = 0; i < 11; i++) await addLog(s, id, '2026-12-03')
    await addLog(s, other, '2026-12-03')
    const res = await s.req('GET', `/api/ib/runs/${id}/log`)
    expect(res.body.entries).toHaveLength(10)
    expect(res.body.nextBefore).toBe(res.body.entries[9].id)
  })
  test('parses the three JSON columns', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.f.repos.ibDayLogRepo.insert({
      runId: id, tradeDate: '2026-12-08', kind: 'morning', stateJson: '{"kind":"first-half","cycleSeq":1}',
      ordersJson: '[{"side":"buy","type":"loc","kind":"main","price":"111100","shares":3,"remarks":[]}]',
      explainJson: '[{"code":"unit","params":{"unit":"5000"}}]', engineVersion: 1,
    })
    const [entry] = (await s.req('GET', `/api/ib/runs/${id}/log`)).body.entries
    expect(entry.state).toEqual({ kind: 'first-half', cycleSeq: 1 })
    expect(entry.orders).toEqual([{ side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }])
    expect(entry.explain).toEqual([{ code: 'unit', params: { unit: '5000' } }])
  })
  test('a row of an earlier cycle is not checkable and carries the later split', async () => {
    const { s, id, first } = await secondCycle()
    const entries = await listLog(s, id)
    expect(entries[1]).toMatchObject({ id: first, tradeDate: '2026-12-03', checkable: false, laterSplits: [SPLIT] })
  })
  test('a row of the latest cycle of an active run is checkable', async () => {
    const { s, id, second } = await secondCycle()
    const entries = await listLog(s, id)
    expect(entries[0]).toMatchObject({ id: second, tradeDate: '2026-12-08', checkable: true, laterSplits: [] })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect((await listLog(s, id)).map((e: { checkable: boolean }) => e.checkable)).toEqual([true, false])
  })
  test('no row of a closed run is checkable', async () => {
    const { s, id, first, second } = await secondCycle()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    const entries = await listLog(s, id)
    expect(entries.map((e: { id: number; checkable: boolean }) => [e.id, e.checkable])).toEqual([[second, false], [first, false]])
    expect(entries.map((e: { laterSplits: unknown[] }) => e.laterSplits)).toEqual([[], [SPLIT]])
  })
  test.each(['0', '51', 'x', '1.5', '-1', ''])('limit=%s is refused', async (limit) => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('GET', `/api/ib/runs/${id}/log?limit=${limit}`)).toEqual({ status: 400, body: { error: 'invalid limit' } })
  })
  test.each(['0', 'x', '1.5', '-1', ''])('before=%s is refused', async (before) => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('GET', `/api/ib/runs/${id}/log?before=${before}`)).toEqual({ status: 400, body: { error: 'invalid before' } })
  })
  test('limit 50 is accepted', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect((await s.req('GET', `/api/ib/runs/${id}/log?limit=50`)).status).toBe(200)
  })
  test('another strategy’s run, an unknown run and a malformed id answer 404', async () => {
    const s = await ibSetup(TUE_AM)
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100_000 })
    for (const id of [mr, 99_999_999, 'abc']) {
      expect(await s.req('GET', `/api/ib/runs/${id}/log`)).toEqual({ status: 404, body: { error: 'not found' } })
      expect(await s.req('GET', `/api/ib/runs/${id}/log/1/check`)).toEqual({ status: 404, body: { error: 'not found' } })
      expect(await s.req('POST', `/api/ib/runs/${id}/resend`, {})).toEqual({ status: 404, body: { error: 'not found' } })
    }
  })
})

describe('GET /api/ib/runs/:id/log/:logId/check', () => {
  test('an entry of another run is a 404, so is an unknown or malformed entry', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const other = await newIbRun(s, { name: 'other' })
    const theirs = await addLog(s, other, '2026-12-08')
    const notFound = { status: 404, body: { error: 'not found' } }
    expect(await s.req('GET', `/api/ib/runs/${id}/log/${theirs}/check`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/${id}/log/999/check`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/${id}/log/abc/check`)).toEqual(notFound)
  })
  test('an entry saved a moment ago is the same as the books now', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const saved = await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })
    const res = await s.req('GET', `/api/ib/runs/${id}/log/${saved.body.logId}/check`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.body.now).toMatchObject({ date: '2026-12-08', kind: 'first-buy', lastClose: '100000' })
    expect(res.body.now.orders[0]).toMatchObject({ kind: 'main', price: '110000' })
  })
  test('the check route answers 409 for a row of an earlier cycle', async () => {
    const { s, id, first } = await secondCycle()
    expect(await s.req('GET', `/api/ib/runs/${id}/log/${first}/check`)).toEqual(NOT_CHECKABLE)
  })
  test('a row of the latest cycle is checked, with the split it assumes', async () => {
    const { s, id, second } = await secondCycle()
    const res = await s.req('GET', `/api/ib/runs/${id}/log/${second}/check`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.body.now.assumedSplits).toEqual(JSON.parse(s.f.ib.logs[1]!.stateJson).assumedSplits)
    expect(res.body.now.assumedSplits).toMatchObject([{ ...SPLIT, source: 'provider' }])
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect((await s.req('GET', `/api/ib/runs/${id}/log/${second}/check`)).status).toBe(200)
  })
  test('the check route answers 409 for every row of a closed run', async () => {
    const { s, id, first, second } = await secondCycle()
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })
    for (const logId of [second, first]) expect(await s.req('GET', `/api/ib/runs/${id}/log/${logId}/check`)).toEqual(NOT_CHECKABLE)
    expect(await s.req('GET', `/api/ib/runs/${id}/log/999/check`)).toEqual({ status: 404, body: { error: 'not found' } })
  })
})

describe('POST /api/ib/runs/:id/resend', () => {
  test('a final plan writes a resend row and sends the orders once', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-12-08', price: 105_000n, source: 'premarket' })
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan.provisional).toBe(false)

    const res = await s.req('POST', `/api/ib/runs/${id}/resend`, {})
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ logId: s.f.ib.logs[0]!.id, sent: true })
    expect(s.f.ib.logs).toHaveLength(1)
    expect(s.f.ib.logs[0]).toMatchObject({ runId: id, tradeDate: '2026-12-08', kind: 'resend' })
    const expected = renderIbOrders(viewOf(id, plan), 'en')
    expect(expected).toHaveLength(1)
    expect(s.f.sent).toStrictEqual([{ chatId: '42', text: expected[0]! }])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: id, chatId: '42', text: expected[0]! })
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ cycleSeq: 1, provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)).toEqual(plan.orders)
  })
  test('a resend with an assumed split carries the "Split as assumed" button', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }, [], null)
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan.assumedSplits).toHaveLength(1)

    const res = await s.req('POST', `/api/ib/runs/${id}/resend`, {})
    expect(res.body).toEqual({ logId: s.f.ib.logs[0]!.id, sent: true })
    const expected = renderIbOrders(viewOf(id, plan), 'en')
    expect(expected).toHaveLength(1)
    expect(expected[0]).toContain('Answer with the button')
    expect(s.f.sent).toStrictEqual([{
      chatId: '42', text: expected[0]!, extra: { reply_markup: buildIbOrdersKeyboard(id, [{ effectiveOn: '2026-12-08', label: 'Split as assumed' }], null) },
    }])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: id, chatId: '42', text: expected[0]! })
  })
  test('a provisional plan writes a provisional row and the message says so', async () => {
    const s = await ibSetup(TUE_17H)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-08', 100_000n)
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan).toMatchObject({ date: '2026-12-09', provisional: true })

    const res = await s.req('POST', `/api/ib/runs/${id}/resend`, {})
    expect(res.body).toEqual({ logId: s.f.ib.logs[0]!.id, sent: true })
    expect(s.f.ib.logs[0]).toMatchObject({ kind: 'provisional', tradeDate: '2026-12-09' })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain('They become final once a pre-market price is stored for the day.')
    expect(s.f.sent[0]!.text).toBe(renderIbOrders(viewOf(id, plan), 'en')[0]!)
  })
  test('send: false writes the row and sends nothing', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const res = await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })
    expect(res).toEqual({ status: 200, body: { logId: s.f.ib.logs[0]!.id, sent: false } })
    expect(s.f.ib.logs).toHaveLength(1)
    expect(s.f.ib.logs[0]!.kind).toBe('provisional')
    expect(s.f.sent).toEqual([])
    expect(s.f.notifications).toEqual([])
  })
  test('when no copy of the notice could be recorded, the row is written and sent is false', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    s.f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const restore = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.req('POST', `/api/ib/runs/${id}/resend`, {})
      expect(res).toEqual({ status: 200, body: { logId: s.f.ib.logs[0]!.id, sent: false } })
    } finally {
      restore.mockRestore()
    }
    expect(s.f.ib.logs).toHaveLength(1)
  })
  test('an empty body sends', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const res = await s.app.request(`/api/ib/runs/${id}/resend`, { method: 'POST', headers: s.auth })
    expect(res.status).toBe(200)
    expect((await res.json()).sent).toBe(true)
  })
  test('a paused run answers 409 and writes nothing', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(await s.req('POST', `/api/ib/runs/${id}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.sent).toEqual([])
  })
  test('a run with no close answers 409 and writes nothing', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.sent).toEqual([])
    expect(s.f.notifications).toEqual([])
  })
})
