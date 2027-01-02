/**
 * Operator end-to-end smoke test against a throwaway scratch database.
 *
 * Prereq (see AGENTS.md "Test matrix"): the MariaDB test container is up.
 * Run from the repo ROOT (applyMigrations resolves apps/server/db/migrations from cwd):
 *
 *   TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts
 *
 * One process, real wiring, loopback-only network (MariaDB + our own fake vision
 * endpoint on 127.0.0.1). Bars, closes and the calendar cross-check are injected —
 * nothing here touches Yahoo or howmanytradingdays.com.
 *
 * Flow: scratch DB st_e2e_<ts> (created + always dropped) → migrations → the opening (scripts/e2e-mr-opening.ts):
 * login through the real Hono app → seeded run create → photo capture through
 * wire/capture against a fake vision model → duplicate guard → HTTP pending
 * confirm → state asserts → morning digest (+ cut-loss stops) → web viewmodels → stop-fill booking →
 * order-type attribution + future-dated fills → moving a sell between buckets + a buy into a chosen bucket → sim drafts (cached bars) → screenshot retention + vision review → web screenshot upload → masking → deterministic sim → Value Rebalancing → VR screenshots →
 * the dashboard → Infinite Buying → on assumed fills → on screenshots → on the candles → intraday candles → the closes → IB candles in other terms → Confirm checked in VR, MR and IB → runs on a broker account (BRK). After the split hold stories come the split pause stories (SPAL, SPST, SPPD, SPJP, SPOW). Steps live in e2e-*.ts.
 * Exit 0 = every pinned assertion below held.
 */
import { getDb, closeDb, applyMigrations } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { makeInTransaction } from '../apps/server/src/db/transaction'
import { seedingRepos } from '../apps/server/test/price-seed'
import { runMorningPipeline } from '../apps/server/src/pipeline/day'
import { prevTradingDay } from '../packages/calendar/src/index'
import { ensureSplitPause } from '../apps/server/src/wire/split-pause-from'
import { checksPassed, e2eDaily, ok, storyAt } from './e2e-ctx'
import { checkStopBooking } from './e2e-mr-cutloss'
import { checkOrderCancel } from './e2e-mr-order-cancel'
import { checkOrderType } from './e2e-mr-order-type'
import { checkMoveFills } from './e2e-mr-move-fills'
import { checkClosedRun } from './e2e-mr-closed-run'
import { checkSimDrafts } from './e2e-mr-sim-drafts'
import { runVisionReview } from './e2e-vision-review'
import { checkWebUpload } from './e2e-web-upload'
import { checkMasking } from './e2e-masking'
import { checkDeterministicSim } from './e2e-mr-sim'
import { checkVr, storingCloses } from './e2e-vr'
import { checkVrCapture } from './e2e-vr-capture'
import { checkVrClosedRun } from './e2e-vr-closed'
import { checkDashboard } from './e2e-dashboard'
import { checkIbStories } from './e2e-ib-stories'
import { checkPriceBars } from './e2e-price-bars'
import { checkCloses } from './e2e-closes'
import { checkLastSteps } from './e2e-last-steps'
import { checkSplitPause } from './e2e-split-pause'
import { checkSplitJump } from './e2e-split-pause-jump'
import { checkSplitOldPrice, checkSplitPending } from './e2e-split-pause-late'
import { checkSplitRemoved } from './e2e-split-pause-removed'
import { checkConfirmChecked } from './e2e-confirm-checked'
import { checkBrokerRuns } from './e2e-broker'
import { PREV, TODAY, makeHarness, startFakeVision } from './e2e-harness'
import { checkMrOpening } from './e2e-mr-opening'


async function main(): Promise<void> {
  const parentUrl = process.env.TEST_DATABASE_URL ?? ''
  if (!/^mysql(2)?:\/\//.test(parentUrl)) {
    console.error('TEST_DATABASE_URL is required, e.g. mysql://root:test@127.0.0.1:3307/st_test')
    process.exit(1)
  }
  const u = new URL(parentUrl)
  const SCRATCH = `st_e2e_${Date.now().toString(36)}`
  const scratchUrl = `${u.protocol}//${u.username}:${u.password}@${u.host}/${SCRATCH}`

  const fakeVision = startFakeVision()
  const vision = fakeVision.server

  try {
    // ---- scratch database + migrations -------------------------------------
    ok(/^st_e2e_[a-z0-9]+$/.test(SCRATCH), `scratch db name '${SCRATCH}' matches st_e2e_*`)
    let db: Awaited<ReturnType<typeof getDb>> = await getDb(parentUrl)
    await db.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    await closeDb()
    db = await getDb(scratchUrl)
    await applyMigrations(db)
    const reposOpts = { onDailyChanged: e2eDaily.call }
    const repos = getRepos(db, reposOpts)
    console.log(`  ok  migrations applied on fresh scratch db '${SCRATCH}'`)
    // As main.ts does at its first start: `splitPauseFrom` is stored, so a split dated from then on pauses an IB run. `splitHoldFrom`, its MR and VR
    // twin, is stored by the split hold stories only, which show that the stories before them run without it.
    await ensureSplitPause(repos, TODAY, storyAt(TODAY, '04:00'))

    const harness = makeHarness(repos, vision, makeInTransaction(db, reposOpts), db.$client)
    const { httpSends, barSource, httpDeps } = harness
    const { ctx, runId, dayDeps, sent } = await checkMrOpening(harness, repos, fakeVision)

    // ---- operator-cancelled order: cancel route + reason + Telegram fan-out
    await checkOrderCancel(ctx, runId, TODAY, httpSends)

    // ---- cut-loss: sell booked at a trigger lands in its bucket, sibling sell_loc cancelled
    await checkStopBooking(ctx, runId, TODAY, httpSends)
    // ---- order-type attribution + refusing future-dated fills, on runs of their own
    await checkOrderType(ctx, TODAY, PREV, () => runMorningPipeline(dayDeps))
    await checkMoveFills(ctx, TODAY, PREV, prevTradingDay(PREV), () => runMorningPipeline(dayDeps)) // a sell moved to another bucket (orders untouched), a buy into a chosen empty bucket
    await checkClosedRun(ctx, PREV, TODAY, () => runMorningPipeline(dayDeps)) // a closed run refuses a manual fill, a recalculation, a pool edit and a pinned screenshot

    // ---- sim drafts: create -> apply (cache hit) -> save / discard
    await checkSimDrafts(ctx, barSource.calls)

    // ---- screenshot retention: keep a corrected one, sweep the rest, vision-review list
    await runVisionReview(ctx, { decidedCount: async (id) => (await repos.visionDecisionRepo.latestForReads((await repos.captureReadRepo.listForCaptures([id])).map((r) => r.id))).size })

    // ---- web screenshot upload (pinned, by strategy, duplicate across bot and web), then the deterministic sim
    await checkWebUpload(ctx, TODAY, db.$client)
    await checkMasking(ctx, repos, httpDeps, TODAY, db.$client) // screenshots masked before they are stored: the web upload and a Telegram photo (masking on, a real PNG)
    await checkDeterministicSim(ctx, repos.simRepo)
    const seeded = seedingRepos(db, repos) // closes are seeded through the tests' writer, as `getRepos` has none
    await checkVr(ctx, TODAY, () => runMorningPipeline(storingCloses(dayDeps, seeded.priceHistoryRepo)), sent) // Value Rebalancing: closes stored as main.ts does
    await checkVrCapture(ctx, TODAY, () => runMorningPipeline(storingCloses(dayDeps, seeded.priceHistoryRepo)), sent, db.$client) // VR screenshots: pinned upload, confirm, the cycle hold, a shared ticker
    await checkVrClosedRun(ctx, TODAY) // VR: Confirm checked on the view, then a closed run is a record
    await checkDashboard(ctx, TODAY, dayDeps, seeded.priceHistoryRepo, httpDeps) // dashboard: every row and total from the lists and the stored closes; a paused VR run's close caught up
    await checkIbStories(ctx, dayDeps, httpDeps, sent, seeded, db.$client) // Infinite Buying: the 04:30 job, orders, splits; assumed fills; screenshots; the candles
    await checkPriceBars(ctx, dayDeps, httpDeps, seeded, db.$client) // intraday candles: the 34 runs a day, the guards, a split, the status route (own clock and fake provider)
    await checkCloses(ctx, dayDeps, httpDeps, seeded, sent) // the closes: a gap backfilled, the paused-only re-check, a closed IB run's close day, the 19:00 and 07:30 lines, the final line
    await checkLastSteps(ctx, dayDeps, httpDeps, sent, seeded, db.$client) // IBSC: safe candles; CHLT and RFZ: candle health, the split calendar's refusal; SHMR and SHVR: an MR and a VR run held for a split
    await checkSplitPause(ctx, dayDeps, httpDeps, seeded, db.$client) // SPAL: one split pauses an MR, a VR and an IB run on one ticker; each is answered and gets one new list
    await checkSplitOldPrice(ctx, dayDeps, httpDeps, seeded, db.$client) // SPST: a price on the old share count keeps the day's list back until the source is right
    await checkSplitPending(ctx, dayDeps, httpDeps, seeded, db.$client) // SPPD: a pending split pauses on its day; the retry records it
    await checkSplitJump(ctx, dayDeps, httpDeps, seeded, db.$client) // SPJP: a price jump pauses an MR, a VR and an IB run; three ways to answer
    await checkSplitRemoved(ctx, dayDeps, httpDeps, seeded, db.$client) // SPOW: a split he entered and then removed pauses the other runs that counted it
    await checkConfirmChecked(ctx, dayDeps, httpDeps, seeded, db.$client) // Confirm checked: CCVR (30 rungs on three screenshots), CCMR (a correction and a delete; a refused day rolled back), CCIB (an assumed day settled and undone)
    await checkBrokerRuns(ctx, repos, httpDeps, db.$client) // BRK: runs on a broker account at Manual: the account, the run link, no upload, the sweeps, Pending rows, the routing ask, retiring, the runtime WebSocket

    // ---- teardown + idempotency proof -----------------------------------------
    await closeDb()
    const parent = await getDb(parentUrl)
    await parent.$client.query(`DROP DATABASE \`${SCRATCH}\``)
    const [left] = (await parent.$client.query(`SHOW DATABASES LIKE '${SCRATCH}'`)) as [any[], unknown]
    await closeDb()
    ok(left.length === 0, `scratch database ${SCRATCH} dropped after the run`)
    console.log(`e2e OK — ${checksPassed()} assertions passed`)
  } finally {
    vision.stop(true)
    try { await closeDb() } catch { /* already closed */ }
    try {
      const p = await getDb(parentUrl)
      await p.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
      await closeDb()
    } catch { /* scratch drop is best-effort on failure paths */ }
  }
}

try {
  await main()
} catch (err) {
  console.error(err)
  process.exitCode = 1
}

