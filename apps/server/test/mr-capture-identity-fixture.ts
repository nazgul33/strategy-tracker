// Shared setup of the MR identity suites: a run holding 10 AAPL, the fills a screenshot reads, and read/book helpers.
import type { RawFill } from '@st/ingest'
import { confirmMrPendingFill, ingestMrCapture, type CaptureConflict, type PendingFillRow } from '../src/domain/mr/booking'
import { D, heldRun, type Ord } from './mr-sell-fixture'

export type BookedConflict = Extract<CaptureConflict, { matchedKind: 'booked' }>
export type Out = { pending?: PendingFillRow[]; conflicts?: CaptureConflict[] }

export const STOP = '매도/STOP(시장가)'
export const LEGS: Ord[] = [{ idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' }]
export const held = [{ shares: 10, price: '100.00', filledOn: '2026-11-01' }]
export const captured = <T extends { source: string }>(f: { _stores: { fills: T[] } }): T[] => f._stores.fills.filter((x) => x.source === 'capture')

export const stop = (shares: number, time = '22:00:25', over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'sell', ticker: 'AAPL', shares, price: '97.10', date: D, orderType: STOP, orderPrice: '0.0000', orderedShares: 10, orderTime: time, ...over })
export const buy = (shares: number, time = '22:00:25', over: Partial<RawFill> = {}): RawFill =>
  ({ side: 'buy', ticker: 'AAPL', shares, price: '50.00', date: D, orderType: '매수/LOC', orderPrice: '50.0000', orderedShares: 10, orderTime: time, ...over })

export async function setup() {
  const run = await heldRun(held, LEGS)
  let n = 0
  const read = async (...fills: RawFill[]) => await ingestMrCapture(run.runId, { base64: `IDENT-${n++}`, mime: 'image/png' }, { ok: true, fills }, run.deps) as Out | 'duplicate'
  // Reads the fill and confirms its one waiting row, so the order is booked with its evidence.
  const book = async (fill: RawFill) => {
    const out = await read(fill) as { pending: PendingFillRow[] }
    await confirmMrPendingFill(out.pending[0]!.id, null, run.deps)
  }
  return { ...run, read, book }
}
