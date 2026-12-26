import { DomainError, type Bucket, type ClosedBucket, type ISODate, type RunState } from '@st/core'
import { roundDiv } from '@st/core/money'

export interface MrSplitApply { effectiveOn: ISODate; sharesBefore: number; sharesAfter: number; cashInLieuCents: number }

const isHeld = (b: Bucket): boolean => b.state === 'held' || b.state === 'force_sell'

/** The shares of the held and force_sell buckets. */
export function heldShares(state: RunState): number {
  return state.buckets.reduce((sum, b) => sum + (isHeld(b) ? b.shares : 0), 0)
}

/**
 * The state after an answered split: the held buckets share `sharesAfter` whole shares, each the floor of its exact share
 * (`shares × sharesAfter / sharesBefore`) and the shares left one each to the largest remainders (ties: the oldest `filledOn`, then the lower
 * index). A bucket keeps its cost (its buy price becomes cost / new shares, half up), its buy fee, its fill day, its state and its age; one left
 * with no whole share is closed on the split's day as a tranche sold at 0. The cash in lieu goes to the run's cash. Pure; throws
 * `DomainError('split-stale')` when the held shares are not `sharesBefore`.
 */
export function applyMrSplit(state: RunState, a: MrSplitApply): RunState {
  if (heldShares(state) !== a.sharesBefore || a.sharesBefore <= 0) throw new DomainError('split-stale')
  const held = state.buckets.filter(isHeld)
  const before = BigInt(a.sharesBefore)
  const after = BigInt(a.sharesAfter)
  const parts = held.map((b) => ({ b, whole: Number((BigInt(b.shares) * after) / before), rem: (BigInt(b.shares) * after) % before }))
  const left = a.sharesAfter - parts.reduce((sum, p) => sum + p.whole, 0)
  const order = [...parts].sort((x, y) => {
    if (x.rem !== y.rem) return x.rem > y.rem ? -1 : 1
    if (x.b.filledOn !== y.b.filledOn) return x.b.filledOn < y.b.filledOn ? -1 : 1
    return x.b.index - y.b.index
  })
  for (const p of order.slice(0, left)) p.whole += 1

  const next: RunState = {
    buckets: state.buckets.map((b) => ({ ...b })), cashCents: state.cashCents + a.cashInLieuCents, closed: [...state.closed], ages: { ...state.ages },
  }
  for (const p of parts) {
    const nb = next.buckets[next.buckets.findIndex((x) => x.index === p.b.index)]!
    if (p.whole > 0) {
      nb.shares = p.whole
      nb.buyPrice = roundDiv(p.b.buyPrice * BigInt(p.b.shares), BigInt(p.whole))
      continue
    }
    const tranche: ClosedBucket = {
      index: p.b.index, shares: p.b.shares, buyPrice: p.b.buyPrice, soldPrice: 0n, buyFeeCents: p.b.buyFeeCents, sellFeeCents: 0,
      openedOn: p.b.filledOn, closedOn: a.effectiveOn,
    }
    next.closed.push(tranche)
    Object.assign(nb, { state: 'empty', shares: 0, buyPrice: 0n, buyFeeCents: 0, filledOn: '' })
    delete next.ages[p.b.index]
  }
  return next
}
