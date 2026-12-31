import { describe, expect, test } from 'bun:test'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbDelivery } from '../src/domain/ib/repo-types'
import type { NyNow } from '../src/domain/ib/order-day'
import { resendIfChanged } from '../src/domain/ib/resend'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { fixSent, insertLogRow } from './ib-plan-fixture'
import { logStoredDay } from '../src/wire/ib-stored-send'

const TUE_10H: NyNow = nyNow(IB_TODAY, '10:00')

/**
 * A run on TQQQ since Monday 2026-12-07, whose close of $10.00 is stored, read on Tuesday at 10:00 New York.
 * `ref: false` leaves Tuesday without its reference price, `close: false` Monday without its close.
 */
async function setup(o: { ref?: boolean; close?: boolean } = {}) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  if (o.close !== false) await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  if (o.ref !== false) await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  const deps = { repos: f.repos, now: TUE_10H }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  return {
    f, runId, deps, run,
    changed: async () => resendIfChanged(await run(), 'en', deps),
    /** The day fixed and logged as the morning does at 10:00, its parts kept. */
    log: () => fixSent(f.repos, runId, IB_TODAY, '10:00'),
    rows: () => f.ib.logs.map((l) => [l.kind, l.tradeDate]),
  }
}

describe('resendIfChanged', () => {
  test('none sent yet: the orders are logged as a resend row and answered with the message and the plan', async () => {
    const s = await setup()
    const res = (await s.changed())!
    expect(s.rows()).toEqual([['resend', IB_TODAY]])
    expect(res.logId).toBe(s.f.ib.logs[0]!.id)
    expect(res.plan).toMatchObject({ date: IB_TODAY, provisional: false, blocked: null, kind: 'first-buy' })
    expect(res.plan.orders.length).toBeGreaterThan(0)
    expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)).toEqual(res.plan.orders.map(orderDto))
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ cycleSeq: 1, ref: { price: '101000', source: 'premarket' } })

    // The row and the message are those of the morning, but for the kind and the parts it names.
    const twin = await setup()
    const logged = await twin.log()
    expect(res.chunks).toEqual(logged.chunks)
    expect(res.chunks[0]).toContain(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)
    const { id: _id, ...row } = s.f.ib.logs[0]!
    const { id: _twinId, ...twinRow } = twin.f.ib.logs[0]!
    expect(row).toEqual({ ...twinRow, kind: 'resend', parts: null, runId: s.runId })
  })

  test('a row sent for another day, a provisional row and a skipped row of the day are not the day\'s sent orders', async () => {
    const s = await setup()
    // The plan's own orders, in rows that do not say they were sent for Tuesday.
    await s.log()
    const { ordersJson, stateJson } = s.f.ib.logs[0]!
    s.f.ib.logs.length = 0
    const row = { runId: s.runId, ordersJson, stateJson, explainJson: '[]', engineVersion: 3 }
    await insertLogRow(s.f.repos, { ...row, tradeDate: IB_PREV, kind: 'morning' })
    await insertLogRow(s.f.repos, { ...row, tradeDate: IB_TODAY, kind: 'provisional' })
    await insertLogRow(s.f.repos, { ...row, tradeDate: IB_TODAY, kind: 'skipped' })
    expect(await s.changed()).not.toBeNull()
    expect(s.rows()).toEqual([['morning', IB_PREV], ['provisional', IB_TODAY], ['skipped', IB_TODAY], ['resend', IB_TODAY]])
  })

  test('unchanged: the orders of the day\'s morning row are the plan\'s, so nothing is written', async () => {
    const s = await setup()
    await s.log()
    s.f.ib.logs[0]!.kind = 'morning'
    expect(await s.changed()).toBeNull()
    expect(s.rows()).toEqual([['morning', IB_TODAY]])
  })

  test('changed: a fill booked after the orders went out moves them, and they are logged once', async () => {
    const s = await setup()
    const before = await s.log()
    s.f.ib.logs[0]!.kind = 'morning'
    await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
    const res = (await s.changed())!
    expect(res.plan).toMatchObject({ kind: 'first-half', shares: 9 })
    expect(res.chunks).not.toEqual(before.chunks)
    expect(s.rows()).toEqual([['morning', IB_TODAY], ['resend', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[1]!.ordersJson)).toEqual(res.plan.orders.map(orderDto))
    expect(s.f.ib.logs[1]!.ordersJson).not.toBe(s.f.ib.logs[0]!.ordersJson)

    // The newest row of the day is what was sent: the orders are the plan's again.
    expect(await s.changed()).toBeNull()
    expect(s.f.ib.logs).toHaveLength(2)
  })

  test('the newest sent row of the day is the one compared', async () => {
    const s = await setup()
    await s.log()
    await insertLogRow(s.f.repos, { runId: s.runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    expect(await s.changed()).not.toBeNull()
    expect(s.f.ib.logs).toHaveLength(3)
  })

  test('a sent row that cannot be read counts as changed', async () => {
    const s = await setup()
    await insertLogRow(s.f.repos, { runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '{not json', explainJson: '[]', engineVersion: 3 })
    expect(await s.changed()).not.toBeNull()
    expect(s.rows()).toEqual([['morning', IB_TODAY], ['resend', IB_TODAY]])
  })

  test('onlyReplace: nothing sent for the day answers null and writes nothing; orders that differ from the sent ones are logged, as without the option', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
    // the same call without the option is as before
    expect(await s.changed()).not.toBeNull()
    expect(s.rows()).toEqual([['resend', IB_TODAY]])

    // sent, then changed: replaced
    s.f.ib.logs[0]!.kind = 'morning'
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true })).toBeNull() // the same
    await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
    const res = (await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true }))!
    expect(res.plan).toMatchObject({ kind: 'first-half', shares: 9 })
    expect(s.rows()).toEqual([['morning', IB_TODAY], ['resend', IB_TODAY]])
    expect(res.chunks.join('\n')).toContain('These replace the orders sent earlier today.')
  })

  test('onlyReplace: a plan with no price of the day and a blocked plan answer null even with orders sent for the day', async () => {
    const unpriced = await setup({ ref: false })
    await insertLogRow(unpriced.f.repos, { runId: unpriced.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    expect(await resendIfChanged(await unpriced.run(), 'en', unpriced.deps, { onlyReplace: true })).toBeNull()

    const paused = await setup()
    await insertLogRow(paused.f.repos, { runId: paused.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await resendIfChanged(await paused.run(), 'en', paused.deps, { onlyReplace: true })).toBeNull()
    expect(paused.f.ib.logs).toHaveLength(1)
  })

  test('without the day\'s reference price nothing is answered and nothing is written, by the resend route either', async () => {
    const s = await setup({ ref: false })
    expect(await s.changed()).toBeNull()
    expect(await logStoredDay(await s.run(), 'en', s.deps)).toBeNull()
    expect(s.f.ib.logs).toEqual([])
  })

  test('blocked: a paused run and a run without its last close answer nothing and write nothing', async () => {
    const paused = await setup()
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await paused.changed()).toBeNull()
    expect(paused.f.ib.logs).toEqual([])

    const noClose = await setup({ close: false })
    expect(await noClose.changed()).toBeNull()
    expect(noClose.f.ib.logs).toEqual([])
  })
})

const REPLACE = 'These replace the orders sent earlier today.'

/** The plan logged as a `morning` row with the given delivery, then a fill that moves the orders: what `changed()` answers replaces it. */
async function sentThenMoved(delivery: IbDelivery | null) {
  const s = await setup()
  await s.log()
  s.f.ib.logs[0]!.kind = 'morning'
  s.f.ib.logs[0]!.delivery = delivery
  await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
  return s
}

describe('the replace head names only orders the owner may have got', () => {
  test.each(['telegram', 'web', 'pending', 'null'] as const)('the replace head is set when an earlier row of the day is delivery %s', async (delivery) => {
    const s = await sentThenMoved(delivery === 'null' ? null : delivery)
    const res = (await s.changed())!
    res.turn.done()
    expect(res.chunks[0]!.split('\n')[1]).toBe(REPLACE)
  })

  test('no replace head when every earlier row of the day is none', async () => {
    const s = await sentThenMoved('none')
    const res = (await s.changed())!
    res.turn.done()
    expect(res.plan).toMatchObject({ kind: 'first-half', shares: 9 })
    expect(res.chunks.join('\n')).not.toContain(REPLACE)
    expect(s.rows()).toEqual([['morning', IB_TODAY], ['resend', IB_TODAY]])
  })

  test('one earlier row that was delivered among rows that were not still sets the head', async () => {
    const s = await sentThenMoved('telegram')
    s.f.ib.logs.push({ ...s.f.ib.logs[0]!, id: 99, delivery: 'none' })
    const res = (await s.changed())!
    res.turn.done()
    expect(res.chunks[0]!.split('\n')[1]).toBe(REPLACE)
  })
})
