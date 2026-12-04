import { describe, test, expect } from 'bun:test'
import { confirmIbPending, editIbPending, listIbPending } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { A_DAY, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { codeOf, confirmSetup, seenOf, threeDays } from './ib-pending-confirm-fixture'

const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null }
const MAIN_ROW = { shares: 12, price: 310_200n, orderPrice: 314_000n }
/** The body of the main row's edit: its own values and a kind. */
const mainBody = (orderKind?: unknown) => ({ side: 'buy', shares: 12, price: '31.02', filledOn: A_DAY, ...(orderKind === undefined ? {} : { orderKind }) })

describe('the order kind of a waiting row', () => {
  test('PUT stores and clears a kind; an unknown kind answers 422 invalid-order-kind; the row is not edited', async () => {
    const t = await threeDays()
    const id = await t.pending(MAIN_ROW)
    const stored = async () => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.orderKind
    await editIbPending(t.run, id, mainBody('average'), t.deps)
    expect(await stored()).toBe('average')
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ orderKind: 'average', bookKind: 'average', edited: false, label: 'as-expected', order: { kind: 'main' } })
    await editIbPending(t.run, id, mainBody(null), t.deps)
    expect(await stored()).toBeNull()
    await editIbPending(t.run, id, mainBody('quarter'), t.deps)
    await editIbPending(t.run, id, mainBody(), t.deps)
    expect(await stored()).toBeNull()
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ orderKind: null, bookKind: 'main' })
    for (const bad of ['bogus', '', 5, false]) {
      await editIbPending(t.run, id, mainBody('average'), t.deps)
      expect(await codeOf(editIbPending(t.run, id, mainBody(bad), t.deps))).toBe('invalid-order-kind')
      expect(await stored()).toBe('average')
    }
  })

  test('the route answers 204 for a kind and 422 invalid-order-kind for another', async () => {
    const s = await assumedHttp()
    const pid = await s.pending()
    const url = `/api/ib/runs/${s.runId}/pending/${pid}`
    const body = { side: 'buy', shares: 12, price: '31.02', filledOn: A_DAY }
    expect(await s.req('PUT', url, { ...body, orderKind: 'ladder' })).toEqual({ status: 204, body: null })
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body[0]).toMatchObject({ orderKind: 'ladder', bookKind: 'ladder', edited: false })
    expect(await s.req('PUT', url, { ...body, orderKind: 'stop' })).toEqual({ status: 422, body: { error: 'invalid-order-kind' } })
    expect(await s.req('PUT', url, body)).toEqual({ status: 204, body: null })
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body[0]).toMatchObject({ orderKind: null, bookKind: null })
  })

  test('a "not expected" row with a saved kind is booked with it and its day\'s other assumed fills still count', async () => {
    const t = await threeDays()
    // 12-07's close fills the main buy of 12 (assumed). Five shares are not the take-profit's 75, so no order explains the row.
    const id = await t.pending({ side: 'sell', shares: 5, price: 362_000n })
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ label: 'not-expected', order: null, bookKind: null })
    await editIbPending(t.run, id, { side: 'sell', shares: 5, price: '36.20', filledOn: A_DAY, orderKind: 'take-profit' }, t.deps)
    const seen = await seenOf(t, id)
    expect(seen).toEqual({ label: 'not-expected', kind: 'take-profit', marked: false })
    const fillId = await confirmIbPending(t.run, id, t.deps, seen)
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ source: 'capture', side: 'sell', shares: 5, orderKind: 'take-profit', dayPart: 'before-close' })
    expect(await t.shares()).toBe(107)
    expect((await t.days()).map(([d]) => d)).toContain(A_DAY)
  })

  test('a saved kind beats the matched one; the place is then the typed rule\'s', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    // The day's high reaches the take-profit: the order is assumed filled before the close, which is the place a confirm against it takes.
    await s.close(A_DAY, 310_200n, 365_000n)
    const url = `/api/ib/runs/${s.runId}/pending`
    const plain = await s.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    expect((await s.req('GET', url)).body[0]).toMatchObject({ label: 'as-expected', orderKind: null, bookKind: 'take-profit', order: { kind: 'take-profit', outcome: 'filled' } })
    const body = { side: 'sell', shares: 75, price: '36.20', filledOn: A_DAY }
    expect((await s.req('PUT', `${url}/${plain}`, { ...body, orderKind: 'quarter' })).status).toBe(204)
    const row = (await s.req('GET', url)).body[0]
    expect(row).toMatchObject({ label: 'as-expected', orderKind: 'quarter', bookKind: 'quarter', order: { kind: 'take-profit' } })
    expect((await s.req('POST', `${url}/${plain}/confirm`, { seen: await s.seenOf(plain) })).status).toBe(201)
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])).toEqual([['quarter', 'close']])
  })

  test('seen.kind is bookKind: a seen with the matched kind after a kind was saved answers ib-pending-changed', async () => {
    const t = await threeDays()
    const id = await t.pending(MAIN_ROW)
    const before = await seenOf(t, id)
    expect(before).toEqual({ label: 'as-expected', kind: 'main', marked: false })
    await editIbPending(t.run, id, mainBody('average'), t.deps)
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, before))).toBe('ib-pending-changed')
    expect(await t.f.repos.ibFillRepo.listForRun(t.runId)).toHaveLength(1)
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ orderKind: 'average', orderPrice: 314_000n, dayPart: 'close' })
  })

  test('"Confirm all" leaves a row whose saved kind differs from its matched order\'s (skippedLabel); an equal saved kind changes nothing', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    // The close of $30.00 fills the main and the average buy of 12.
    await t.close(A_DAY, 300_000n)
    const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const average = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    await editIbPending(t.run, main, { side: 'buy', shares: 12, price: '30.00', filledOn: A_DAY, orderKind: 'ladder' }, t.deps)
    await editIbPending(t.run, average, { side: 'buy', shares: 12, price: '30.00', filledOn: A_DAY, orderKind: 'average' }, t.deps)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 1, skippedLabel: 1 })
    const status = async (id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status
    expect([await status(main), await status(average)]).toEqual(['pending', 'confirmed'])
    expect((await t.f.repos.ibFillRepo.listForRun(t.runId)).slice(1).map((f) => [f.orderKind, f.orderPrice])).toEqual([['average', 305_500n]])
  })
})
