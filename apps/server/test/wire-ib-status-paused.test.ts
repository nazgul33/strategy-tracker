import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { makeCapture } from './wire-capture-fakes'

const MORNING = () => new Date('2026-11-10T15:00:00Z')

async function seedIb(h: ReturnType<typeof makeCapture>, name: string, ticker: string): Promise<number> {
  const runId = await h.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02' })
  await h.repos.ibFillRepo.insert({ runId, side: 'buy', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
  return runId
}

describe('IB blocks in /status: paused, held and closed runs', () => {
  test('a held run is listed with ib-status-held; a closed run is not listed', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const held = await seedIb(h, 'H', 'TQQQ')
    const closed = await seedIb(h, 'C', 'SOXL')
    await h.repos.ibRunRepo.updateStatus(held, 'paused', 'split-suspected')
    await h.repos.ibRunRepo.updateStatus(closed, 'closed', null)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(`IB run #${held} TQQQ\nPaused for a possible split: answer it on the run page.\nShares: 10  Cash: $1900.00\nNo orders were logged today.`)
  })
})
