import { DomainError } from '@st/core'
import { sha256 } from '../hash'
import type { VrIdempotencyRepo, VrIdempotencyWrite, VrRepos, VrRunRow } from './repo-types'

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000
const KEY_SHAPE = /^[A-Za-z0-9-]{1,64}$/

export interface VrIdempotencyDeps {
  repos: Pick<VrRepos, 'vrIdempotencyRepo'>
}

/** The `Idempotency-Key` header value: undefined when the header is absent, 400 `invalid-idempotency-key` when it is not 1 to 64 letters, digits or hyphens. */
export function parseIdempotencyKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  if (!KEY_SHAPE.test(raw)) throw new DomainError('invalid-idempotency-key')
  return raw
}

/** Deletes the keys of every run stored more than 24 hours before `now`. A failing sweep is logged and returns 0: it never fails the keyed write it runs before (an old key may then replay once more). */
export async function sweepVrIdempotency(repo: Pick<VrIdempotencyRepo, 'sweep'>, now: Date): Promise<number> {
  try {
    return await repo.sweep(new Date(now.getTime() - IDEMPOTENCY_TTL_MS))
  } catch (e) {
    console.error('[vr] idempotency key sweep failed (continuing):', e)
    return 0
  }
}

/**
 * Runs the booking `write` of a POST that may carry an `Idempotency-Key`. Call inside the run lock, after the closed check.
 * No key: `write(undefined)`. A key this run has seen with the same route and body: the id the first request created, nothing written, even when
 * that entry is gone since. The same key with another route or body: 409 `idempotency-key-reused`. A new key: `write` gets the key to store in the
 * same transaction as the entry. Every keyed call sweeps the keys past their 24 hours first, so a key older than that is gone before the lookup, when the sweep succeeds.
 */
export async function withVrIdempotency(
  run: Pick<VrRunRow, 'id'>, key: string | undefined, route: 'fill' | 'cash', body: unknown,
  write: (idem: VrIdempotencyWrite | undefined) => Promise<number>, deps: VrIdempotencyDeps,
): Promise<number> {
  if (key === undefined) return write(undefined)
  const bodyHash = await sha256(new TextEncoder().encode(JSON.stringify(body)))
  await sweepVrIdempotency(deps.repos.vrIdempotencyRepo, new Date())
  const hit = await deps.repos.vrIdempotencyRepo.get(run.id, key)
  if (hit && (hit.route !== route || hit.bodyHash !== bodyHash)) throw new DomainError('idempotency-key-reused')
  return hit ? hit.entityId : write({ key, route, bodyHash })
}
