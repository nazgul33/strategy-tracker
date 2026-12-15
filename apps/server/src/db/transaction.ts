import type { Db } from './db-type'
import { getRepos } from './repos'
import type { InTransaction } from '../domain/repo-types'

/**
 * Runs `fn` on repositories bound to one database transaction: it commits when `fn` resolves and rolls back every write of `fn` when it throws.
 * A repository that opens its own transaction inside `fn` runs as a savepoint of this one.
 */
export function makeInTransaction(db: Db, opts?: Parameters<typeof getRepos>[1]): InTransaction {
  return (fn) => db.transaction((tx) => fn(getRepos(tx, opts)))
}
