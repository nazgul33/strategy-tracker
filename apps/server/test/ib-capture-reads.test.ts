import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { ingestIbCapture } from '../src/domain/ib/capture'
import type { IntakeCall } from '../src/domain/capture-reads'
import { A_DAY, A_NEXT, A_TICKER, assumedSetup } from './ib-assumed-fixture'
import { fakeRepos } from './booking-fakes'

const TODAY = A_NEXT
const img = (n: number) => ({ base64: Buffer.from(`ib-reads-${n}`).toString('base64'), mime: 'image/png' })
const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: A_TICKER, shares: 12, price: '31.02', date: A_DAY, ...over })

async function setup() {
  const s = await assumedSetup()
  const b = fakeRepos()
  const repos = { ...s.f.repos, captureRepo: b.repos.captureRepo }
  const run = (await repos.ibRunRepo.get(s.runId))!
  const take = (image: ReturnType<typeof img>, fills: RawFill[], id = 1) => {
    const call: IntakeCall = { id, positionOf: (f) => fills.indexOf(f) }
    return ingestIbCapture(run, image, fills, { repos, today: TODAY, call })
  }
  return { ...s, b, repos, run, take, reads: s.f.records.reads }
}

describe('an IB intake writes its reads', () => {
  test('one read per fill, linked to its waiting row, with what the model read', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ orderPrice: '31.40', fee: '0.32', orderType: 'LOC' }), fill({ side: 'sell', shares: 2, price: '36.20', date: undefined, orderPrice: '0' })])
    const rows = await s.repos.ibPendingRepo.listForRun(s.runId, 'pending')
    expect(rows).toHaveLength(2)
    const byPos = [...s.reads].sort((a, b) => a.position - b.position)
    expect(byPos).toMatchObject([
      { visionCallId: 1, captureId: 1, position: 0, side: 'buy', price: 310_200n, fee: 32, filledOn: A_DAY, orderType: 'LOC', orderPrice: 314_000n, orderPriceRead: true, disposition: 'row', pendingStrategy: 'ib', ticker: A_TICKER },
      { position: 1, side: 'sell', filledOn: null, orderPrice: 0n, orderPriceRead: true, disposition: 'row', pendingStrategy: 'ib' },
    ])
    // each read is of the row with its values, whatever the list's order is
    for (const r of byPos) {
      const row = rows.find((x) => x.id === r.pendingId)!
      expect([row.side, row.shares, row.price]).toEqual([r.side, r.shares, r.price])
    }
    // the old copies are still written
    expect(rows.map((r) => r.detectedShares!).sort((a, b) => a - b)).toEqual([2, 12])
  })

  test('a fill dropped as already known is a duplicate read that cites its entry and has no row', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    await s.take(img(2), [fill(), fill({ shares: 5, price: '32.00' })], 2)
    expect(s.reads.filter((r) => r.visionCallId === 2).map((r) => [r.position, r.disposition, r.pendingId === null])).toEqual([[0, 'duplicate', true], [1, 'row', false]])
    expect(s.reads.find((r) => r.disposition === 'duplicate')).toMatchObject({ captureId: 2, cites: { kind: 'waiting', id: s.f.ib.pending[0]!.id, day: A_DAY, shares: 12, price: 310_200n } })
  })

  test('a screenshot whose fills were all dropped is still recorded, with its capture and no row', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const out = await s.take(img(2), [fill()], 2)
    expect(out).toMatchObject({ waiting: 0, dropped: 1 })
    expect(s.reads.at(-1)).toMatchObject({ visionCallId: 2, disposition: 'duplicate', pendingId: null })
  })

  test('the same screenshot sent again writes no reads', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    expect(await s.take(img(1), [fill()], 2)).toBe('duplicate')
    expect(s.reads).toHaveLength(1)
  })

  test('a stray fill of another ticker is not a read of this intake', async () => {
    const s = await setup()
    await s.take(img(1), [fill(), fill({ ticker: 'AAPL' })])
    expect(s.reads.map((r) => r.ticker)).toEqual([A_TICKER])
  })

  test('without a call nothing is recorded', async () => {
    const s = await setup()
    await ingestIbCapture(s.run, img(1), [fill()], { repos: s.repos, today: TODAY })
    expect(s.reads).toEqual([])
  })
})
