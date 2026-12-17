import { DomainError } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import { listIbPending, type IbPendingDeps, type IbSeen } from '../src/domain/ib/pending'
import type { IbPendingLabel } from '../src/domain/ib/pending-labels'
import type { ViewLine } from '../src/domain/pending-view'
import type { IbRunRow, NewIbPending } from '../src/domain/ib/repo-types'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, assumedOf, assumedSetup, latestCycle } from './ib-assumed-fixture'
import { nyNow } from './ny-now-fixture'

/** Wednesday 2026-12-09, 10:00 New York: the order day, so 12-07 and 12-08 can be assumed days and a fill can be dated 12-09. */
export const WED = '2026-12-09'
export const NOW = nyNow(WED, '10:00')

export const codeOf = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e instanceof DomainError ? e.kind : e }
  return 'resolved'
}

/** The seen of the row as listed now: what a page would send. Task 7 removes it with the single confirm. */
export async function seenOf(t: { run: IbRunRow; deps: IbPendingDeps }, id: number): Promise<IbSeen> {
  const r = (await listIbPending(t.run, t.deps)).find((x) => x.id === id)!
  return { label: r.label, kind: r.bookKind, marked: r.dupPrice !== null }
}

/** What the page shows of a row as listed now. */
export interface Shown { label: IbPendingLabel; kind: string | null; marked: boolean }

export async function shownOf(t: { run: IbRunRow; deps: IbPendingDeps }, id: number): Promise<Shown> {
  const r = (await listIbPending(t.run, t.deps)).find((x) => x.id === id)!
  return { label: r.label, kind: r.bookKind, marked: r.dupPrice !== null }
}

/** A waiting row of another run (the caller creates it), a buy of one share of capture 9. */
export const foreignPending = (runId: number, filledOn: string): NewIbPending =>
  ({ runId, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn, dateRead: true, dupPrice: null, orderPrice: null })

/** The assumed-fills run behind domain deps with the clock on `WED`. */
export async function confirmSetup(ticker?: string, now: IbPendingDeps['now'] = NOW) {
  const s = await assumedSetup(ticker)
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  const deps = { repos: s.f.repos, now }
  /** The assumed days of the latest cycle with their flags, as a reader on the order day sees them. */
  const days = async () => assumedOf(await s.partsAt(WED)).days.map((d) => [d.date, d.flag])
  /** The shares the books show: booked fills plus the assumed ones that count. */
  const shares = async () => {
    const p = await s.partsAt(WED)
    return sliceOf(p, latestCycle(p)).fills.reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)
  }
  /** Everything a refused confirm must leave as it was. */
  const snapshot = async () => structuredClone({
    fills: s.f.ib.fills, cycles: s.f.ib.cycles, settled: s.f.ib.settled,
    rows: await s.f.repos.ibPendingRepo.listForRun(s.runId), images: s.f.captureImages.map((i) => i.captureId),
  })
  return { ...s, run, deps, days, shares, snapshot }
}
export type ConfirmSetup = Awaited<ReturnType<typeof confirmSetup>>

/**
 * 100 shares booked ($6,850 of cash left). 12-07 is assumed: its close of $31.02 fills the main buy of 12 (a fee of 26c).
 * 12-08 is assumed with nothing filled: its close of $32.00 reaches none of the orders sent.
 */
export async function threeDays(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, '2026-12-01')
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 310_200n)
  await t.sent(A_NEXT, DAY_ORDERS)
  await t.close(A_NEXT, 320_000n)
  return t
}

/** 100 shares booked; 12-07's orders are main 12 and average 12, and its close of $30.00 fills both. */
export async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}

/** A view line as its kind and the keys of its two boxes. */
export const pair = (l: ViewLine) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]

/** The books the readers show on `WED`: the booked fills plus the assumed fills that count. */
export async function books(t: ConfirmSetup) {
  const p = await t.partsAt(WED)
  const slice = sliceOf(p, latestCycle(p))
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return { shares: b.shares, avg: b.avg, cashCents: b.cashCents }
}
