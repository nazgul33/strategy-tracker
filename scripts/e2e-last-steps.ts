/** The last steps of the operator e2e, in the order they run (scripts/e2e.ts calls them as one). */
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { checkCandleHealth } from './e2e-candle-health'
import type { E2eCtx } from './e2e-ctx'
import { checkIbSafeCandles } from './e2e-ib-safe-candles'
import type { Pool } from './e2e-price-bars-kit'
import { checkSplitHolds } from './e2e-split-holds'

export async function checkLastSteps(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[], repos: ReturnType<typeof getRepos>, pool: Pool): Promise<void> {
  await checkIbSafeCandles(c, dayDeps, httpDeps, repos, sent, pool) // IBSC: candles that disagree with the stored prices are dropped; a closed morning sends no IB orders
  await checkCandleHealth(c, dayDeps, httpDeps, repos, sent, pool) // CHLT: a failing ticker and a recovered one; RFZ: the split calendar's refusal and the owner's answer
  await checkSplitHolds(c, dayDeps, httpDeps, repos, pool) // SHMR and SHVR: an MR and a VR run held for a split, answered on Telegram and on the web, planned in the new terms
}
