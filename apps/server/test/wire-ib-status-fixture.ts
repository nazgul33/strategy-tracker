import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { makeCapture } from './wire-capture-fakes'

export type Harness = ReturnType<typeof makeCapture>

export const TODAY = '2026-11-10'

// 10:00 New York on the harness's today (2026-11-10): the /orders tests do not depend on the hour they run at.
export const MORNING = () => new Date('2026-11-10T15:00:00Z')

// A run that holds 10 shares bought at $10.00 on 2026-11-03; today is 2026-11-10.
export async function seedIb(h: Harness, name = 'I', ticker = 'TQQQ'): Promise<number> {
  const runId = await h.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02' })
  await h.repos.ibFillRepo.insert({ runId, side: 'buy', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
  return runId
}

export const buy = { side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }
export const sellMarket = { side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 2, remarks: [] }

export const IB_NO_LOG = 'IB run #200001 TQQQ\nShares: 10  Cash: $1900.00\nNo orders were logged today.'
