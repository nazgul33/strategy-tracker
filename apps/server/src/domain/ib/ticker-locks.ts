import { DomainError } from '@st/core'
import { withRunLocks } from '../run-lock'
import { normTicker } from '../ticker'
import type { IbRunRepo, IbRunRow } from './repo-types'

export const TICKER_LOCK_TRIES = 3

const onTicker = (runs: IbRunRow[], ticker: string): IbRunRow[] => runs.filter((r) => normTicker(r.ticker) === ticker)

/**
 * Lists the IB runs on `ticker` (`normTicker`, every status) without a lock, takes `withRunLocks` over `extra` and their ids, then lists
 * again inside. A run on the ticker that is not locked (it appeared in between): the locks are let go and the whole thing starts again;
 * after `TICKER_LOCK_TRIES` tries `DomainError('ib-try-again')`. `fn` gets the runs listed inside, whose parts it reads under their locks.
 * The run lock is not reentrant: `fn` must not call `withRunLock` for a run held here.
 */
export async function withTickerLocks<T>(
  ticker: string, extra: readonly number[], repos: { ibRunRepo: Pick<IbRunRepo, 'list'> }, fn: (runs: IbRunRow[]) => Promise<T>,
): Promise<T> {
  const key = normTicker(ticker)
  for (let attempt = 0; attempt < TICKER_LOCK_TRIES; attempt++) {
    const locked = new Set([...extra, ...onTicker(await repos.ibRunRepo.list(), key).map((r) => r.id)])
    const done = await withRunLocks([...locked], async (): Promise<{ value: T } | null> => {
      const inside = onTicker(await repos.ibRunRepo.list(), key)
      if (inside.some((r) => !locked.has(r.id))) return null
      return { value: await fn(inside) }
    })
    if (done !== null) return done.value
  }
  throw new DomainError('ib-try-again')
}
