/** The Infinite Buying steps of the operator e2e, in the order they run: each lives on a ticker and a run of its own. */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import type { E2eCtx } from './e2e-ctx'
import { checkIb } from './e2e-ib'
import { checkIbAssumed } from './e2e-ib-assumed'
import { checkIbCandles } from './e2e-ib-candles'
import { checkIbCapture } from './e2e-ib-capture'
import { checkIbClosed } from './e2e-ib-closed'
import { checkIbDelivery } from './e2e-ib-delivery'
import { checkIbFinalDay } from './e2e-ib-final-day'
import { checkFractionEnd } from './e2e-ib-fraction-end'
import { checkIbFills } from './e2e-ib-fills'
import { checkOneStepEnd } from './e2e-ib-oneshot'
import { checkIbPrice } from './e2e-ib-price'
import { checkIbReverse } from './e2e-ib-reverse'
import { checkIbSplitAmend } from './e2e-ib-split-amend'
import { checkIbSplitMorning } from './e2e-ib-split-morning'
import type { Pool, Repos } from './e2e-price-bars-kit'
import { checkIbSplitCalendar } from './e2e-split-calendar-ib'

export async function checkIbStories(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[], repos: Repos, pool: Pool): Promise<void> {
  await checkIb(c, dayDeps, httpDeps, sent) // the 04:30 job, orders, reverse mode, a provider's split assumed and answered, cycle 2, a split by hand, a split hold
  await checkIbAssumed(c, dayDeps, httpDeps, sent) // the block and its button, settling by the button and by hand, typed fills, a sell-out, a flagged day
  await checkIbCapture(c, dayDeps, httpDeps, sent) // screenshots: waiting rows and their labels, confirm, Confirm checked, reject, Telegram, a shared ticker
  await checkIbSplitCalendar(c, dayDeps, httpDeps, sent, repos) // the split calendar: a run blocked on a split morning, the provider's report, a split entered by hand that sends the day's first orders
  await checkIbCandles(c, dayDeps, httpDeps, sent, repos, pool) // the candles: a take-profit judged by them, told and counted during the day, the sent orders kept when the books change, the reference price
  await checkIbReverse(c, dayDeps, httpDeps, sent) // the reverse threshold: a change saved after the orders went out, dated the next day, one from the next trading day, the check route
  await checkIbPrice(c, dayDeps, httpDeps, sent) // the price trigger: reverse mode entered on a close below the line, normal again above it; the cash correction before the first buy only
  await checkIbFills(c, dayDeps, httpDeps, sent) // typed and confirmed fills against assumed days: the settle's Undo, a saved order kind, a cycle end that is asked for and books the open days
  await checkIbSplitMorning(c, dayDeps, httpDeps, sent) // a split on its own morning: no price, a pre-market jump held, the answer that sends the first orders, the split that cancels the day; a fractional move told
  await checkIbSplitAmend(c, dayDeps, httpDeps, sent) // a split whose ratio is corrected: told, and the day cancelled with one cancel message
  await checkIbDelivery(c, dayDeps, httpDeps, sent) // an orders message that reached no chat: shown on the run page, sent again by the web resend and by the next pass
  await checkOneStepEnd(c, dayDeps, httpDeps, sent) // a typed sell-out over assumed buys asks once and books them with the token; the next order day opens cycle 2
  await checkFractionEnd(c, dayDeps, httpDeps, sent) // a reverse split's cash for the fraction ends the cycle that held it: asked once, its result and the next pool, the end morning closed, a split dated before the first fill refused
  await checkIbClosed(c, dayDeps, httpDeps, sent) // a closed run is a record: its books and closes frozen at the close date, later splits listed, writes after it refused, the other run's owner split kept
  await checkIbFinalDay(c, dayDeps, httpDeps, sent) // a day whose orders are final: a late fill told once, a resend, a restart, a split and a pause that cancel the day, a settings save
}
