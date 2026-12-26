import { describe, expect, test } from 'bun:test'
import { DAY, world } from './run-split-answer-fixture'

describe('a seeded MR run with a split answered edited with a ratio', () => {
  test('Recalc answers deltaCents 0 and books no ledger row', async () => {
    const w = await world()
    const seed = {
      cashCents: 100_000,
      buckets: ['2026-11-02', '2026-11-03', '2026-11-04'].map((filledOn) => ({ shares: 15, buyPrice: '100.0000', filledOn })),
    }
    const created = await w.call('POST', '/mr/runs', { name: 'seeded', ticker: 'SOXL', costPpm: 0, poolCents: 1000, seed })
    expect(created.status).toBe(201)
    const id = created.body.id as number

    const answered = await w.call('POST', `/runs/${id}/split-answers`, {
      effectiveOn: DAY, kind: 'edited', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500, numerator: 1, denominator: 10,
    })
    expect(answered.status).toBe(201)
    expect(answered.body.answer).toMatchObject({ kind: 'edited', sharesAfter: 4, cashInLieuCents: 2500 })
    const ledgerRows = w.f.ledger.length

    const res = await w.call('POST', `/mr/runs/${id}/recalc`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, deltaCents: 0, fillCount: 3 })
    expect(w.f.ledger).toHaveLength(ledgerRows)
    expect(w.f.ledger.filter((l) => l.runId === id && l.kind === 'adjust')).toHaveLength(0)
  })
})
