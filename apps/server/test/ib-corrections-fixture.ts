import type { IbSplitTrigger } from '../src/domain/ib/repo-types'
import { priceAtLastClose } from './ib-day-fixture'
import { openHeld } from './ib-held-fixture'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

export const TUE_AM = '2026-12-08T15:00:00Z'

export const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
export const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
/** A split correction answers a recorded split: this is the record the owner's ratio entry writes first. */
export const recordSplit = (s: IbSetup, numerator = 2, denominator = 1) =>
  s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator, denominator })

/** Cycle 1 from 12-01 with no fill: the only state in which a cash correction is accepted. */
export async function noBuy() {
  const s = await ibSetup(TUE_AM)
  priceAtLastClose(s.f)
  const id = await newIbRun(s)
  startCycleOn(s, id, '2026-12-01')
  return { s, id }
}

/** `noBuy()` with a buy of 10 booked on 12-02. */
export async function withPosition() {
  const { s, id } = await noBuy()
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  return { s, id }
}

/** The run of `base` paused for a suspected split since 12-08. */
export async function heldRun(base: typeof withPosition = withPosition, trigger: IbSplitTrigger = 'closes') {
  const { s, id } = await base()
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await openHeld(s.f.repos, id, '2026-12-08', trigger)
  return { s, id }
}
