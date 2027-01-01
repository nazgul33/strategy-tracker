import { describe, expect, test } from 'bun:test'
import type { IbDelivery, IbLogKind } from '../src/domain/ib/repo-types'
import { ibSetup, newIbRun, seedClose } from './ib-http-fixture'
import { silence } from './ib-day-fixture'
import { fixedDay, insertLogRow } from './ib-plan-fixture'

const DAY = '2026-12-08'
const AM = '2026-12-08T10:00:00Z' // 05:00 New York

async function setup() {
  const s = await ibSetup(AM)
  const id = await newIbRun(s, { costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  const row = (kind: IbLogKind, delivery: IbDelivery | null, tradeDate = DAY) => insertLogRow(s.f.repos, {
    runId: id, tradeDate, kind, engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }), ordersJson: '[]', delivery,
  })
  const undelivered = async () => (await s.req('GET', `/api/ib/runs/${id}`)).body.undelivered
  return { row, undelivered }
}

describe('GET /api/ib/runs/:id undelivered', () => {
  test('false with no message row of the day, then follows the newest one', async () => {
    const s = await setup()
    expect(await s.undelivered()).toBe(false)
    await s.row('morning', 'none')
    expect(await s.undelivered()).toBe(true)
    await s.row('resend', 'telegram')
    expect(await s.undelivered()).toBe(false)
  })

  test('undelivered reads the newest morning or resend row: an old provisional row is not read', async () => {
    const s = await setup()
    await s.row('resend', 'telegram')
    await s.row('provisional', 'none')
    expect(await s.undelivered()).toBe(false)
  })

  test('a skipped row after a none row does not clear it', async () => {
    const s = await setup()
    await s.row('morning', 'none')
    await s.row('skipped', null)
    expect(await s.undelivered()).toBe(true)
  })

  test('web, pending and unknown deliveries are not undelivered, and another day\'s none row is not read', async () => {
    const s = await setup()
    await s.row('morning', 'none', '2026-12-07')
    expect(await s.undelivered()).toBe(false)
    for (const delivery of ['web', 'pending', null] as const) {
      await s.row('resend', delivery)
      expect(await s.undelivered()).toBe(false)
    }
  })
})

describe('POST /api/ib/runs/:id/resend and undelivered', () => {
  test('a Resend that reaches a chat clears it', async () => {
    const restore = silence()
    try {
      const s = await fixedDay()
      s.f.ib.logs[0]!.delivery = 'none'
      const undelivered = async () => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body.undelivered
      expect(await undelivered()).toBe(true)
      expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`)).body).toMatchObject({ sent: true, delivered: true })
      expect(await undelivered()).toBe(false)
    } finally {
      restore()
    }
  })
})
