import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { ibSetup, newIbRun, seedClose, type IbSetup } from './ib-http-fixture'
import { priceOfToday } from './ib-day-fixture'

const DAY = '2026-12-08'
const FIVE_TEN = '2026-12-08T10:10:00Z' // 05:10 New York
const NINE_FORTY = '2026-12-08T14:40:00Z' // 09:40 New York

/** Two active runs on TQQQ, both sent provisional orders (a `morning` row) at 04:30; the press stores 105_000n. */
async function twoRuns(at: string) {
  const s = await ibSetup(at, {
    askSplits: async () => false,
    fetchPriceOfToday: async (_t, d) => priceOfToday(105_000n, d),
    morningIdle: async () => {},
  })
  const a = await newIbRun(s, { name: 'A', costPpm: 0 })
  const b = await newIbRun(s, { name: 'B', costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  for (const id of [a, b]) {
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    await s.f.repos.ibDayLogRepo.insert({
      runId: id, tradeDate: DAY, kind: 'morning', engineVersion: 5, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1, provisional: true }), ordersJson: JSON.stringify(plan.orders),
    })
  }
  return { s, a, b }
}
const sentOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.sent
const press = (s: IbSetup, id: number) => s.req('POST', `/api/ib/runs/${id}/reference`)

describe('POST /api/ib/runs/:id/reference replaces the other runs on the ticker too', () => {
  test('at 05:10 the press on A stores the price: A and B each get one replacement message with the reason line', async () => {
    const { s, a, b } = await twoRuns(FIVE_TEN)
    expect(await press(s, a)).toEqual({ status: 200, body: { outcome: 'stored', resent: true, delivered: true } })
    expect(s.f.sent).toHaveLength(2)
    for (const m of s.f.sent) {
      const lines = m.text.split('\n')
      expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
      expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    }
    for (const id of [a, b]) expect(s.f.ib.logs.filter((l) => l.runId === id).map((l) => l.kind)).toEqual(['morning', 'resend'])
    expect(await sentOf(s, a)).toBe('same')
    expect(await sentOf(s, b)).toBe('same')
  })

  test('at 09:40 the press on A sends A\'s replacement only (the owner\'s own press has no limit); B reads differs', async () => {
    const { s, a, b } = await twoRuns(NINE_FORTY)
    expect(await press(s, a)).toEqual({ status: 200, body: { outcome: 'stored', resent: true, delivered: true } })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.ib.logs.filter((l) => l.runId === b).map((l) => l.kind)).toEqual(['morning'])
    expect(await sentOf(s, a)).toBe('same')
    expect(await sentOf(s, b)).toBe('differs')
  })

  test('a press whose row was stored already (final) replaces nobody', async () => {
    const { s, a, b } = await twoRuns(FIVE_TEN)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' })
    expect(await press(s, a)).toEqual({ status: 200, body: { outcome: 'final', resent: false, delivered: false } })
    expect(s.f.sent).toEqual([])
    expect(await sentOf(s, a)).toBe('differs')
    expect(await sentOf(s, b)).toBe('differs')
  })
})
