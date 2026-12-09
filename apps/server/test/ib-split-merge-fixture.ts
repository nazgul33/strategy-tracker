import { expect } from 'bun:test'
import type { IbSplitDeps } from '../src/domain/ib/split-others'
import { ibSetup, seedClose, seedIbCorrection, seedIbFill, type IbSetup } from './ib-http-fixture'
import { addRun, enter, TUE_AM } from './ib-owner-split-fixture'
import { nyNow } from './ny-now-fixture'

// Shared by the ib-split-merge*.test.ts and http-ib-split-merge*.test.ts files: a run on TQQQ that entered a 2-for-1 split for Thursday
// 2026-12-03, and the provider's record of the same split for Friday 2026-12-04. Tuesday 2026-12-08, 10:00 New York.
export const OWNER_ON = '2026-12-03'
export const PROVIDER_ON = '2026-12-04'
export const PAIR = { ownerOn: OWNER_ON, providerOn: PROVIDER_ON, ratioNum: 2, ratioDen: 1 }
export const SPLIT = { ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 }
export const NOW = nyNow('2026-12-08', '10:00')

export const ownerEntry = { effectiveOn: OWNER_ON, ratioNum: 2, ratioDen: 1 }
export const merge = (s: IbSetup, id: number, body: unknown = { action: 'merge' }, ownerOn = OWNER_ON) => s.req('POST', `/api/ib/runs/${id}/splits/${ownerOn}/merge`, body)
/** The provider's record of the split of `effectiveOn`, as the recorder stores it. */
export const provider = (s: IbSetup, effectiveOn = PROVIDER_ON, numerator = 2, denominator = 1) =>
  s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn, numerator, denominator }, [])
export const depsOf = (s: IbSetup): IbSplitDeps => ({ repos: s.f.repos, now: NOW })
/** A split answer the run has for the owner's day, as one stored by an entry (no route check runs). */
export const answer = (s: IbSetup, runId: number, effectiveOn = OWNER_ON, kind: 'split' | 'none' = 'split') =>
  seedIbCorrection(s, runId, kind === 'split' ? { kind, effectiveOn, ratioNum: 2, ratioDen: 1 } : { kind, effectiveOn })
export const sell = (s: IbSetup, runId: number, shares: number, filledOn = '2026-12-07') => seedIbFill(s, runId, 'sell', shares, 900_000n, filledOn)

/** Run `id` holds 10 shares since 2026-12-02 and has entered the owner's split (its answer is the run's); the provider's record is stored. */
export async function paired() {
  const s = await ibSetup(TUE_AM)
  const id = await addRun(s, 10, 'a')
  expect((await enter(s, id, ownerEntry)).status).toBe(201)
  await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
  await provider(s)
  return { s, id }
}

export const days = (s: IbSetup) => s.f.priceSplits.map((r) => [r.effectiveOn, r.source])
export const answerDays = (s: IbSetup, runId: number) => s.f.ib.corrections.filter((c) => c.runId === runId).map((c) => c.effectiveOn)
