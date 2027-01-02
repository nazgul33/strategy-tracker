import { roundDiv } from '@st/core/money'
import type { VrFill, VrSplit } from '@st/strategies/value-rebalancing'
import type { RunSplitAnswerRow } from '../run-split-types'
import type { SplitPauseRun } from '../split-open'
import type { VrCycleRow, VrRunRow } from './repo-types'

/** The run as the split pause reads it. */
export const vrPauseRun = (r: VrRunRow): SplitPauseRun => (
  { id: r.id, strategy: 'vr', name: r.name, ticker: r.ticker, status: r.status, createdAt: r.createdAt, pauseCause: r.pauseCause }
)

const byDay = (a: RunSplitAnswerRow, b: RunSplitAnswerRow) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)

/**
 * The answers that change a VR run's shares: every one but `none` (a split nobody held), `auto` included (shares 0 on its day); an answer with
 * no ratio (a `none` or `auto` one of a hold whose ratio could not be read) applies none.
 */
export function vrSplitsOf(answers: readonly RunSplitAnswerRow[]): VrSplit[] {
  const out: VrSplit[] = []
  for (const a of [...answers].sort(byDay)) {
    if (a.kind === 'none' || a.sharesAfter === null || a.numerator === null) continue
    out.push({ effectiveOn: a.effectiveOn, sharesAfter: a.sharesAfter, cashInLieuCents: a.cashInLieuCents })
  }
  return out
}

/**
 * The answers a cycle row is read through: created after it, with a balance to scale by (`none`, and `auto` over no shares, have none), in day
 * order. Stored times have whole seconds and the test is strict (`>`), so a cycle and an answer made in the same second read as answer-first:
 * the cycle is taken to be in the answer's terms already (`takeBackSplit` is as strict the other way: `>=` is "a cycle since").
 */
export function answersAfterCycle(cycle: Pick<VrCycleRow, 'createdAt'>, answers: readonly RunSplitAnswerRow[]): RunSplitAnswerRow[] {
  return [...answers].sort(byDay).filter((a) => (
    a.kind !== 'none' && a.numerator !== null && a.denominator !== null && a.sharesBefore > 0 && (a.sharesAfter ?? 0) > 0 && a.createdAt > cycle.createdAt
  ))
}

const scale = (x: number, to: bigint, from: bigint): number => Number(roundDiv(BigInt(x) * to, from))

/**
 * The cycle in the terms of the answers created after it (decision 5): `openShares`, `buyLot` and `sellLot` scale by `sharesAfter / sharesBefore`
 * (the lots half up and at least 1), `prevClose` by the inverse; V, the band, the Pool and the budget are money and stay. The row is not written.
 */
export function cycleThroughAnswers(cycle: VrCycleRow, answers: readonly RunSplitAnswerRow[]): VrCycleRow {
  let c = cycle
  for (const a of answersAfterCycle(cycle, answers)) {
    const to = BigInt(a.sharesAfter!)
    const from = BigInt(a.sharesBefore)
    c = {
      ...c,
      openShares: scale(c.openShares, to, from),
      buyLot: Math.max(1, scale(c.buyLot, to, from)),
      sellLot: Math.max(1, scale(c.sellLot, to, from)),
      prevClose: c.prevClose === null ? null : roundDiv(c.prevClose * from, to),
    }
  }
  return c
}

/** The cycle's fills dated before an answer's day, in the terms of the answers created after the cycle: their shares times `numerator / denominator`, half up. */
export function cycleFillsThroughAnswers(fills: readonly VrFill[], cycle: VrCycleRow, answers: readonly RunSplitAnswerRow[]): VrFill[] {
  const through = answersAfterCycle(cycle, answers)
  return fills.map((f) => {
    let shares = f.shares
    for (const a of through) if (f.filledOn < a.effectiveOn) shares = scale(shares, BigInt(a.numerator!), BigInt(a.denominator!))
    return shares === f.shares ? f : { ...f, shares }
  })
}
