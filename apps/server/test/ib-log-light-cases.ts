import { test, expect } from 'bun:test'
import { wire } from '../src/domain/ib/day-log'
import type { IbDayLogRepo, IbLogKind, IbLogLight } from '../src/domain/ib/repo-types'

export interface LightSetup { repo: IbDayLogRepo; runId: number; otherRunId: number }

const NONE = { cycleSeq: null, stateKind: null, reverseDay: null, t: null, refPrice: null, refSource: null, lastClose: null }

/** The cases of `listLight` and `listForDate`, run on the fake and on the database. `make` hands out a fresh run each call. */
export function logLightCases(make: () => Promise<LightSetup>) {
  const log = (s: LightSetup, tradeDate: string, stateJson: string, kind: IbLogKind = 'morning', at?: number) =>
    s.repo.insert({ runId: s.runId, tradeDate, kind, stateJson, ordersJson: '[]', explainJson: '[]', engineVersion: 4, ...(at === undefined ? {} : { at }) })

  test('listLight reads kind, reverseDay, t, ref and lastClose of the state', async () => {
    const s = await make()
    const id = await log(s, '2026-11-03', wire({
      kind: 'reverse', reverseDay: 3, t: '12.345', ref: { price: 384000n, source: 'premarket' }, lastClose: 381000n, cycleSeq: 1, big: 'x'.repeat(500),
    }))
    const [row] = await s.repo.listLight(s.runId)
    expect(row).toEqual({
      id, tradeDate: '2026-11-03', kind: 'morning', at: expect.any(Number), cycleSeq: 1,
      stateKind: 'reverse', reverseDay: 3, t: '12.345', refPrice: 384000n, refSource: 'premarket', lastClose: 381000n,
    })
    expect(typeof row!.refPrice).toBe('bigint')
  })

  test('listLight answers nulls for a state that is not JSON, and for fields of another type or absent', async () => {
    const s = await make()
    const ids = [
      await log(s, '2026-11-03', 'not json'),
      await log(s, '2026-11-04', JSON.stringify({ kind: 7, reverseDay: '3', t: 12.3, ref: null, lastClose: 5 })),
      await log(s, '2026-11-05', JSON.stringify({ kind: 'sideways', reverseDay: 1.5, ref: { price: '-5', source: 'guess' }, lastClose: '12.5' })),
      await log(s, '2026-11-06', JSON.stringify({ ref: { price: 7, source: 3 } })),
      await log(s, '2026-11-09', 'null'),
      await log(s, '2026-11-10', '[1,2]'),
    ]
    const rows = await s.repo.listLight(s.runId)
    expect(rows.map((r) => r.id)).toEqual(ids)
    for (const r of rows) expect({ ...r, id: 0, tradeDate: '', kind: 'morning', at: 0 }).toEqual({ id: 0, tradeDate: '', kind: 'morning', at: 0, ...NONE })
  })

  test('listLight: cycleSeq is the state\'s integer; null for a string, a fraction, a missing field and a state that is not JSON', async () => {
    const s = await make()
    for (const [i, state] of ['{"cycleSeq":7}', '{"cycleSeq":"7"}', '{"cycleSeq":2.5}', '{"kind":"held"}', 'not json'].entries()) await log(s, `2026-11-0${3 + i}`, state)
    expect((await s.repo.listLight(s.runId)).map((r) => r.cycleSeq)).toEqual([7, null, null, null, null])
  })

  test('listLight: ascending id, every kind, the run\'s rows only, at = the insert\'s at', async () => {
    const s = await make()
    const kinds: IbLogKind[] = ['morning', 'resend', 'provisional', 'skipped', 'paused']
    const at = 1796290200
    const ids: number[] = []
    for (const [i, kind] of kinds.entries()) ids.push(await log(s, `2026-11-0${3 + i}`, wire({ kind: 'held', cycleSeq: 1 }), kind, at + i))
    await s.repo.insert({ runId: s.otherRunId, tradeDate: '2026-11-03', kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 4 })
    const rows: IbLogLight[] = await s.repo.listLight(s.runId)
    expect(rows.map((r) => [r.id, r.kind, r.at])).toEqual(ids.map((id, i) => [id, kinds[i], at + i]))
    expect(rows.every((r) => r.stateKind === 'held')).toBe(true)
  })

  test('listForDate answers the whole rows of that day, ascending id, with at', async () => {
    const s = await make()
    const at = 1796290200
    const first = await log(s, '2026-11-03', wire({ kind: 'first-buy', cycleSeq: 1 }), 'morning', at)
    await log(s, '2026-11-04', '{}')
    const second = await log(s, '2026-11-03', wire({ kind: 'first-buy', cycleSeq: 1 }), 'resend', at + 60)
    await s.repo.insert({ runId: s.otherRunId, tradeDate: '2026-11-03', kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 4 })
    const rows = await s.repo.listForDate(s.runId, '2026-11-03')
    expect(rows.map((r) => [r.id, r.kind, r.at, r.runId, r.tradeDate])).toEqual([
      [first, 'morning', at, s.runId, '2026-11-03'], [second, 'resend', at + 60, s.runId, '2026-11-03'],
    ])
    expect(rows[0]).toMatchObject({ stateJson: wire({ kind: 'first-buy', cycleSeq: 1 }), ordersJson: '[]', explainJson: '[]', engineVersion: 4, createdAt: expect.any(String) })
    expect(await s.repo.listForDate(s.runId, '2026-11-05')).toEqual([])
  })
}
