import { describe, expect, test } from 'bun:test'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbDelivery } from '../src/domain/ib/repo-types'
import type { NyNow } from '../src/domain/ib/order-day'
import { logIbPlan, resendIfChanged } from '../src/domain/ib/resend'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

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
    /** The plan logged as the resend route logs it. */
    log: async () => {
      const logged = await logIbPlan(await run(), 'en', deps)
      if (logged === 'blocked') throw new Error('the plan is blocked')
      return logged
    },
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

    // The row and the message are the ones the resend route writes and sends.
    const twin = await setup()
    const logged = await twin.log()
    expect(res.chunks).toEqual(logged.chunks)
    expect(res.chunks[0]).toContain(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)
    const { id: _id, ...row } = s.f.ib.logs[0]!
    const { id: _twinId, ...twinRow } = twin.f.ib.logs[0]!
    expect(row).toEqual({ ...twinRow, runId: s.runId })
  })

  test('a row sent for another day, a provisional row and a skipped row of the day are not the day\'s sent orders', async () => {
    const s = await setup()
    // The plan's own orders, in rows that do not say they were sent for Tuesday.
    await s.log()
    const { ordersJson, stateJson } = s.f.ib.logs[0]!
    s.f.ib.logs.length = 0
    const row = { runId: s.runId, ordersJson, stateJson, explainJson: '[]', engineVersion: 3 }
    await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_PREV, kind: 'morning' })
    await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_TODAY, kind: 'provisional' })
    await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_TODAY, kind: 'skipped' })
    expect(await s.changed()).not.toBeNull()
    expect(s.rows()).toEqual([['morning', IB_PREV], ['provisional', IB_TODAY], ['skipped', IB_TODAY], ['resend', IB_TODAY]])
  })

  test.each(['morning', 'resend'] as const)('unchanged: the orders of the day\'s %s row are the plan\'s, so nothing is written', async (kind) => {
    const s = await setup()
    await s.log()
    s.f.ib.logs[0]!.kind = kind
    expect(await s.changed()).toBeNull()
    expect(s.rows()).toEqual([[kind, IB_TODAY]])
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
    await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    expect(await s.changed()).not.toBeNull()
    expect(s.f.ib.logs).toHaveLength(3)
  })

  test('a sent row that cannot be read counts as changed', async () => {
    const s = await setup()
    await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '{not json', explainJson: '[]', engineVersion: 3 })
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

  test('onlyReplace: a provisional plan and a blocked plan answer null even with orders sent for the day', async () => {
    const provisional = await setup({ ref: false })
    await provisional.f.repos.ibDayLogRepo.insert({ runId: provisional.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    expect(await resendIfChanged(await provisional.run(), 'en', provisional.deps, { onlyReplace: true })).toBeNull()

    const paused = await setup()
    await paused.f.repos.ibDayLogRepo.insert({ runId: paused.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await resendIfChanged(await paused.run(), 'en', paused.deps, { onlyReplace: true })).toBeNull()
    expect(paused.f.ib.logs).toHaveLength(1)
  })

  test('provisional: without the day\'s reference price nothing is answered and nothing is written', async () => {
    const s = await setup({ ref: false })
    expect(await s.changed()).toBeNull()
    expect(s.f.ib.logs).toEqual([])
    // The resend route does log such a plan, as a `resend` row from 04:30 of the order day.
    expect((await s.log()).chunks[0]).toContain('If one is stored before 09:30 New York, the orders that replace these are sent by themselves')
    expect(s.rows()).toEqual([['resend', IB_TODAY]])
    expect(await s.changed()).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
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
  ;(await s.log()).turn.done()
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

describe('resendIfChanged with undelivered', () => {
  const again = async (s: Awaited<ReturnType<typeof setup>>) => resendIfChanged(await s.run(), 'en', s.deps, { undelivered: true })

  test.each(['morning', 'resend'] as const)('undelivered sends the same orders again only after a %s row with none', async (kind) => {
    const s = await setup()
    ;(await s.log()).turn.done()
    s.f.ib.logs[0]!.kind = kind
    s.f.ib.logs[0]!.delivery = 'none'
    const res = (await again(s))!
    res.turn.done()
    expect(s.rows()).toEqual([[kind, IB_TODAY], ['resend', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[1]!.ordersJson)).toEqual(JSON.parse(s.f.ib.logs[0]!.ordersJson)) // the same orders, sent again
    expect(res.chunks.join('\n')).not.toContain(REPLACE)

    // The new row, once delivered, ends it.
    s.f.ib.logs[1]!.delivery = 'telegram'
    expect(await again(s)).toBeNull()
    expect(s.f.ib.logs).toHaveLength(2)
  })

  test.each(['telegram', 'web', 'pending', 'null'] as const)('undelivered answers null when the newest message row is delivery %s', async (delivery) => {
    const s = await setup()
    ;(await s.log()).turn.done()
    s.f.ib.logs[0]!.delivery = delivery === 'null' ? null : delivery
    expect(await again(s)).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
  })

  test('undelivered answers null for a provisional row with none', async () => {
    const s = await setup()
    ;(await s.log()).turn.done()
    s.f.ib.logs[0]!.kind = 'provisional'
    s.f.ib.logs[0]!.delivery = 'none'
    expect(await again(s)).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
  })

  test('undelivered answers null for a blocked plan and writes nothing', async () => {
    const s = await setup()
    ;(await s.log()).turn.done()
    s.f.ib.logs[0]!.kind = 'morning'
    s.f.ib.logs[0]!.delivery = 'none'
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await again(s)).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
  })

  test('a changed plan after a none row is logged as a resend row without the head, as without the option', async () => {
    const s = await sentThenMoved('none')
    const res = (await again(s))!
    res.turn.done()
    expect(res.plan).toMatchObject({ kind: 'first-half', shares: 9 })
    expect(res.chunks.join('\n')).not.toContain(REPLACE)
  })
})
