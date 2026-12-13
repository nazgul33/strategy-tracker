import type { CaptureReadRepo, NewCaptureRead, PendingStrategy } from '../src/domain/vision-records-types'

/** A `row` read of a waiting row with nothing read of its order (`over` sets what the test needs). */
export function waitingRead(strategy: PendingStrategy, pendingId: number, over: Partial<NewCaptureRead> = {}): NewCaptureRead {
  return {
    visionCallId: 1, captureId: null, position: pendingId, side: 'buy', ticker: 'AAPL', shares: 1, price: 0n, fee: null, filledOn: null, orderType: null, orderPrice: null,
    orderPriceRead: false, orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: strategy, pendingId, correctionId: null, cites: null, setAsideUntil: null, ...over,
  }
}

/** Writes the read of a waiting row (what the intake does with the row's insert). */
export async function seedRead(repo: Pick<CaptureReadRepo, 'insertMany'>, strategy: PendingStrategy, pendingId: number, over: Partial<NewCaptureRead> = {}): Promise<void> {
  await repo.insertMany([waitingRead(strategy, pendingId, over)])
}
