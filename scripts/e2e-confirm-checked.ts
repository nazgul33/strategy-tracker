/**
 * Confirm checked in the operator e2e: the view and the press of each strategy, end to end through the real HTTP app, on runs of their own
 * (CCVR, CCMR, CCIB). The press bodies come from the web's own tick model (e2e-confirm-checked-kit.ts).
 *   CCVR  e2e-confirm-checked-vr.ts: 30 rungs on three screenshots, three typed fills `same`, booked 27 and cleared 3, the typed fills take the order price
 *   CCMR  e2e-confirm-checked-mr.ts: a correction applied and a fill deleted in one day; a refused booking of a second day leaves its delete unwritten
 *   CCIB  e2e-confirm-checked-ib.ts: an assumed day settled by ticking its filled order, then undone
 */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import type { E2eCtx } from './e2e-ctx'
import { checkIbConfirmChecked } from './e2e-confirm-checked-ib'
import { checkMrConfirmChecked } from './e2e-confirm-checked-mr'
import { checkVrConfirmChecked } from './e2e-confirm-checked-vr'
import type { Pool, Repos } from './e2e-price-bars-kit'

export async function checkConfirmChecked(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, seeded: Repos, db: Pool): Promise<void> {
  await checkVrConfirmChecked(c, dayDeps, http, seeded, db) // the clock is the script's own: today
  await checkMrConfirmChecked(c, http, db)
  await checkIbConfirmChecked(c, dayDeps, http) // last: it moves the clock to 2028 and puts it back
}
