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
 * Flow: scratch DB st_e2e_<ts> (created + always dropped) → migrations → login
 * through the real Hono app → seeded run create → photo capture through
 * wire/capture against a fake vision model → duplicate guard → HTTP pending
 * confirm → state asserts → morning digest (+ cut-loss stops) → web viewmodels → stop-fill booking →
 * order-type attribution + future-dated fills → moving a sell between buckets + a buy into a chosen bucket → sim drafts (cached bars) → screenshot retention + vision review → web screenshot upload → deterministic sim → Value Rebalancing → VR screenshots →
 * the dashboard → Infinite Buying → on assumed fills → on screenshots → on the candles → intraday candles → the closes → IB candles in other terms. Steps live in e2e-*.ts.
 * Exit 0 = every pinned assertion below held.
 */
import { getDb, closeDb, applyMigrations } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureHandlers } from '../apps/server/src/wire/capture'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { bucketCells } from '../apps/web/src/viewmodels'
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { DEFAULT_MR_PARAMS } from '../packages/strategies/src/mean-reversion'
import { formatUsd, parseUsd } from '../packages/core/src/money'
import { CATALOG } from '../packages/telegram/src/i18n'
import { makeCachedBarReader } from '../apps/server/src/market/bars'
import { checksPassed, e2eDaily, jsonOf, ok, type E2eCtx, type VisionFill } from './e2e-ctx'
import { CUT_LOSS_PPM, checkPlannedStops, checkStopBooking } from './e2e-cutloss'
import { checkOrderType } from './e2e-order-type'
import { checkMoveFills } from './e2e-move-fills'
import { countingUpstream, checkSimDrafts } from './e2e-sim-drafts'
import { runVisionReview } from './e2e-vision-review'
import { checkWebUpload } from './e2e-web-upload'
import { checkDeterministicSim } from './e2e-sim'
import { checkVr, storingCloses } from './e2e-vr'
import { checkVrCapture } from './e2e-vr-capture'
import { checkDashboard } from './e2e-dashboard'
import { checkIbStories } from './e2e-ib-stories'
import { checkPriceBars } from './e2e-price-bars'
import { checkCloses } from './e2e-closes'
import { checkLastSteps } from './e2e-last-steps'
import { makePhoto } from './e2e-photo'

// ---- fixtures ------------------------------------------------------------
const PASSWORD = 'e2e-password'
const SECRET = 'e2e-session-secret'
const TODAY: ISODate = '2026-11-09' // Monday
const PREV: ISODate = prevTradingDay(TODAY) // previous open = Friday 2026-11-06
const IMG = { base64: 'ZTJlLWZhZ2UtcG5n', mime: 'image/png' } // 'e2e-fake-png'
const VISION_FILLS: VisionFill[] = [{ side: 'buy', ticker: 'NVDA', shares: 30, price: '179.50', fee: '0.50' }]

async function main(): Promise<void> {
  const parentUrl = process.env.TEST_DATABASE_URL ?? ''
  if (!/^mysql(2)?:\/\//.test(parentUrl)) {
    console.error('TEST_DATABASE_URL is required, e.g. mysql://root:test@127.0.0.1:3307/st_test')
    process.exit(1)
  }
  const u = new URL(parentUrl)
  const SCRATCH = `st_e2e_${Date.now().toString(36)}`
  const scratchUrl = `${u.protocol}//${u.username}:${u.password}@${u.host}/${SCRATCH}`

  const visionHits: any[] = []
  let visionFills = VISION_FILLS // what the fake model answers; ctx.photo swaps it per capture
  const vision = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      visionHits.push(await req.json().catch(() => null))
      return Response.json({ choices: [{ message: { content: JSON.stringify({ fills: visionFills }) } }] })
    },
  })
  console.log(`fake vision on http://127.0.0.1:${vision.port}/v1`)

  try {
    // ---- scratch database + migrations -------------------------------------
    ok(/^st_e2e_[a-z0-9]+$/.test(SCRATCH), `scratch db name '${SCRATCH}' matches st_e2e_*`)
    let db: Awaited<ReturnType<typeof getDb>> = await getDb(parentUrl)
    await db.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    await closeDb()
    db = await getDb(scratchUrl)
    await applyMigrations(db)
    const repos = getRepos(db, { onDailyChanged: e2eDaily.call })
    console.log(`  ok  migrations applied on fresh scratch db '${SCRATCH}'`)

    // ---- HTTP app (real Hono wiring, injected fakes) -------------------------
    const httpSends: { chat: string; text: string }[] = []
    const barSource = countingUpstream()
    const httpDeps: HttpDeps = {
      repos,
      password: PASSWORD,
      sessionSecret: SECRET,
      today: () => TODAY,
      defaultSettings: { visionBaseUrl: `http://127.0.0.1:${vision.port}/v1`, visionModel: 'e2e-vision', digestLang: 'en', defaultCostPpm: 700 },
      triggerMorning: async () => 'sent',
      fetchDailyBars: makeCachedBarReader({ upstream: async (t, from, to) => ({ bars: await barSource.upstream(t, from, to), splits: [] }), repos, today: () => TODAY }),
      allowedChatIds: ['chat-1'],
      send: async (chatId: string, text: string) => { httpSends.push({ chat: chatId, text }) },
      routeCapture: makeCaptureRouting({ repos, vision: { baseUrl: `http://127.0.0.1:${vision.port}/v1`, baseUrlSource: 'env', model: 'e2e-vision', modelSource: 'env' }, getVisionApiKey: async () => ({ key: 'e2e-key', source: 'env' as const }), today: () => httpDeps.today() }),
    }
    const app = createApp(httpDeps)
    const req = (method: string, path: string, body?: unknown, token?: string) =>
      app.request(`/api${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })

    const badLogin = await req('POST', '/login', { password: 'wrong' })
    ok(badLogin.status === 401 && (await jsonOf(badLogin)).error === 'invalid password', 'wrong password -> 401 invalid password')
    const gated = await req('GET', '/runs/1')
    ok(gated.status === 401 && (await jsonOf(gated)).error === 'unauthorized', 'no token -> 401 unauthorized')
    const login = await req('POST', '/login', { password: PASSWORD })
    ok(login.status === 200, 'login -> 200')
    const { token } = (await jsonOf(login)) as { token: string }
    ok((login.headers.get('set-cookie') ?? '').includes('st_session='), 'login also sets st_session cookie')

    // ---- run create via HTTP (seeded first bucket) ----------------------------
    const badSeed = await req('POST', '/runs', { name: 'X', ticker: 'NVDA', poolCents: 100, costPpm: 1000, seed: { cashCents: -5, buckets: [] } }, token)
    ok(badSeed.status === 400 && (await jsonOf(badSeed)).error === 'invalid seed', 'seed with negative cash -> 400 invalid seed')
    const created = await req('POST', '/runs', {
      name: 'E2E NVDA',
      ticker: 'NVDA',
      poolCents: 1_000_000,
      costPpm: 1_000,
      cutLossPpm: CUT_LOSS_PPM,
      seed: { cashCents: 700_000, buckets: [{ shares: 32, buyPrice: '178.50', filledOn: PREV }] },
    }, token)
    ok(created.status === 201, 'POST /api/runs (seeded) -> 201')
    const { id: runId } = (await jsonOf(created)) as { id: number }

    const detail = await jsonOf(await req('GET', `/runs/${runId}`, undefined, token))
    ok(detail.state.buckets.length === 10, 'default bucketCount is 10')
    const sb = detail.state.buckets[0]
    ok(sb.shares === 32 && sb.buyPrice === '1785000' && sb.filledOn === PREV,
      `seed bucket 0: 32 sh, buyPrice '1785000' myriadths-string, filledOn ${PREV}`)
    ok(detail.state.cashCents === 700_000 && detail.progressView.heldCount === 1, 'seeded cash 700000, heldCount 1')

    // ---- photo capture through wire/capture → fake vision → pending row ------
    const captureMsgs: { text: string; extra?: Record<string, unknown> }[] = []
    const capture = makeCaptureHandlers({
      repos,
      vision: { baseUrl: `http://127.0.0.1:${vision.port}/v1`, baseUrlSource: 'env', model: 'e2e-vision', modelSource: 'env' },
      getVisionApiKey: async () => ({ key: 'e2e-key', source: 'env' as const }),
      today: () => httpDeps.today(), // TODAY, except while a step moves the clock (the Infinite Buying steps do)
      allowedChatIds: ['chat-1'],
      send: async (_chatId: string, text: string, extra?: Record<string, unknown>) => { captureMsgs.push({ text, extra }) },
    })
    const photo = makePhoto(capture, captureMsgs, (fills) => { visionFills = fills ?? VISION_FILLS })
    const upload: E2eCtx['upload'] = async (fills, form) => {
      visionFills = fills
      try { return await app.request('/api/captures', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form }) } finally { visionFills = VISION_FILLS }
    }
    const bot: E2eCtx['bot'] = { ...capture, msgs: captureMsgs, setFills: (fills) => { visionFills = fills ?? VISION_FILLS } }
    const ctx: E2eCtx = { ok, req, token, photo, upload, bot }
    await photo(VISION_FILLS, IMG) // no run id in caption -> the question, answered for mean reversion
    ok(
      captureMsgs.some((m) => m.text === 'Booked NVDA buy 30 sh @ $179.50 on 2026-11-09 — confirm?\n⚠️ No usable trade date was read from the screenshot, so the capture date 2026-11-09 was used. Check the date and confirm this fill in the web app\'s Pending view.' && m.extra === undefined),
      'capture-booked prompt and capture-date notice verbatim, no buttons',
    )
    const pend = await repos.pendingRepo.listPending()
    ok(pend.length === 1 && pend[0]!.side === 'buy' && pend[0]!.shares === 30 &&
      pend[0]!.price === 1795000n && pend[0]!.fee === 50, 'pending row: buy 30 sh, price 1795000n (bigint), fee 50c')
    await photo(VISION_FILLS, IMG)
    ok(captureMsgs.some((m) => m.text === 'Duplicate capture — all fills already booked or pending, or a correction is waiting in Pending.'), 'same photo again -> duplicate-capture message')
    ok((await repos.pendingRepo.listPending()).length === 1, 'duplicate created no second pending row')
    ok(visionHits.length === 2 && visionHits[0]!.model === 'e2e-vision',
      'both photos hit fake vision (hash guard runs after extraction), model echoed')

    // ---- confirm through HTTP, assert booked state ---------------------------
    const pendingWire = await jsonOf(await req('GET', '/pending', undefined, token))
    ok(pendingWire.length === 1 && pendingWire[0].price === '1795000', 'GET /api/pending serialises bigint price as string')
    const confirm = await req('POST', `/pending/${pendingWire[0].id}/confirm`, {}, token)
    ok(confirm.status === 200, 'POST /api/pending/:id/confirm -> 200')
    const reConfirm = await req('POST', `/pending/${pendingWire[0].id}/confirm`, {}, token)
    ok(reConfirm.status === 409 && (await jsonOf(reConfirm)).error === 'not-pending', 'second confirm -> 409 not-pending')
    const cookieResp = await app.request(`/api/runs/${runId}`, { headers: { cookie: `st_session=${encodeURIComponent(token)}` } })
    ok(cookieResp.status === 200, 'st_session cookie also authenticates')
    const after = await jsonOf(await req('GET', `/runs/${runId}`, undefined, token))
    const cb = after.state.buckets[1]
    ok(cb.shares === 30 && cb.buyPrice === '1795000' && cb.filledOn === TODAY, 'confirmed fill booked into bucket 1')
    ok(after.state.cashCents === 161_450, 'cash = 700000 - cost 538500 - fee 50 (extracted pending fee kept on confirm)')
    ok(after.progressView.heldCount === 2, 'heldCount 2 after confirm')

    // ---- morning pipeline (injected closes + crossCheck) ----------------------
    const sent: { chat: string; text: string }[] = []
    const dayDeps: DayDeps = {
      today: () => TODAY,
      fetchLastClose: async () => ({ date: PREV, close: parseUsd('180.00') }),
      crossCheck: async () => ({ agree: true }),
      send: async (chatId: string, text: string) => { sent.push({ chat: chatId, text }) },
      allowedChatIds: ['chat-1'],
      repos,
      params: () => DEFAULT_MR_PARAMS,
      digestLang: 'en',
    }
    const morning = await runMorningPipeline(dayDeps)
    ok(morning === 'sent', 'runMorningPipeline -> sent')
    ok(sent.length === 1 && sent[0].chat === 'chat-1', 'exactly one digest delivered, to the allowed chat')
    const digest = sent.map((s) => s.text).join('\n')
    console.log('--- digest as sent ---\n' + digest + '\n--------------------')
    ok(digest.includes('E2E NVDA  NVDA'), 'digest header verbatim')
    ok(digest.includes(`Trade date: ${TODAY}  Last close: 180.00 (${PREV})`), 'digest trade-date line verbatim')
    ok(digest.includes('Buy  LOC  5 sh  @ 179.99  → bucket 3'), 'digest buy_loc line: 5 sh @ 179.99 (close−tick) into lowest empty bucket (index 2, shown as 3)')
    ok(digest.includes('Sell  LOC  32 sh  @ 178.867  → bucket 1'), 'digest sell_loc line for seeded bucket (index 0, shown as 1)')
    ok(digest.includes('Sell  LOC  30 sh  @ 179.869  → bucket 2'), 'digest sell_loc line for captured bucket (index 1, shown as 2)')
    ok(digest.includes('Sell  STOP  32 sh  trigger 172.25  → bucket 1') && digest.includes('Sell  STOP  30 sh  trigger 173.21  → bucket 2'), 'digest stop lines: trigger 172.25 (shown bucket 1) and 173.21 (shown bucket 2)')
    const aged = await jsonOf(await req('GET', `/runs/${runId}`, undefined, token))
    const stored = await repos.bucketRepo.loadState(runId)
    ok(stored.buckets[0]!.state === 'held' && stored.ages[0] === 1 && stored.ages[1] === 0, 'the morning stored seeded bucket 0 at age 1 (one trading day after its buy date) and the bucket bought today at age 0')
    ok(aged.state.buckets[0].state === 'held' && aged.state.ages['0'] === 1, 'the run detail reads seeded bucket 0 at age 1, held')

    await checkPlannedStops(ctx, runId, TODAY)

    // ---- web viewmodels on the live wire payload -----------------------------
    const cells = bucketCells(aged.state.buckets, aged.state.ages, 10, DEFAULT_MR_PARAMS.maxAgeDays)
    ok(cells.length === 10, 'bucketCells renders all 10 buckets')
    const heldCells = cells.filter((c) => c.filled)
    ok(heldCells.length === 2 && heldCells[0]!.index === 0 && heldCells[0]!.state === 'held' &&
      heldCells[0]!.shares === 32 && heldCells[0]!.buyPrice === '1785000' &&
      heldCells[0]!.notionalCents === 571_200 && heldCells[0]!.ageDays === 1 && !heldCells[0]!.forceSell,
      'cell 0: 32 sh, buyPrice 1785000, notional 571200c, age 1, no forceSell')
    ok(heldCells[1]!.index === 1 && heldCells[1]!.shares === 30 && heldCells[1]!.buyPrice === '1795000' &&
      heldCells[1]!.ageDays === 0, 'cell 1: captured fill 30 sh, age 0 (bought today: the morning does not age it a day early)')

    // ---- operator-cancelled order: cancel route + reason + Telegram fan-out --
    const openOrders = (await jsonOf(await req('GET', `/runs/${runId}/orders?date=${TODAY}`, undefined, token))) as any[]
    const sellLoc = openOrders.find((o) => o.status === 'open' && o.kind === 'sell_loc')
    ok(!!sellLoc, `morning plan left an open sell_loc to cancel: ${JSON.stringify(openOrders.map((o) => [o.kind, o.status]))}`)

    const cancelResp = await req('POST', `/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'stale-price' }, token)
    ok(cancelResp.status === 200, 'POST cancel -> 200')

    const afterCancel = (await jsonOf(await req('GET', `/runs/${runId}/orders?date=${TODAY}`, undefined, token))) as any[]
    const cancelled = afterCancel.find((o) => o.id === sellLoc.id)
    ok(cancelled.status === 'cancelled' && cancelled.cancelReason === 'stale-price' && cancelled.skipReason === null,
      `cancelled row carries cancelReason (skipReason null): ${JSON.stringify(cancelled)}`)

    const bogus = await req('POST', `/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'because-i-said-so' }, token)
    ok(bogus.status === 400 && (await jsonOf(bogus)).error === 'invalid-reason', 'unknown reason -> 400 invalid-reason')
    const doubleCancel = await req('POST', `/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'other' }, token)
    ok(doubleCancel.status === 409 && (await jsonOf(doubleCancel)).error === 'order-not-open', 'cancelling a cancelled order -> 409 order-not-open')

    const foreignRun = (await jsonOf(await req('POST', '/runs', { name: 'E2E Other', ticker: 'ZZZ', poolCents: 500_000, costPpm: 1_000 }, token))) as { id: number }
    const foreign = await req('POST', `/runs/${foreignRun.id}/orders/${sellLoc.id}/cancel`, { reason: 'other' }, token)
    ok(foreign.status === 404 && (await jsonOf(foreign)).error === 'order-not-found', 'cancelling via a foreign run -> 404 order-not-found')

    const expectedCancelMsg = `\u{1F6AB} Cancelled: ${sellLoc.kind} bucket ${sellLoc.bucketIdx + 1} \u2014 ${CATALOG['reason-stale-price'].en} (${formatUsd(BigInt(sellLoc.limitPrice))})`
    ok(httpSends.length === 1 && httpSends[0].chat === 'chat-1' && httpSends[0].text === expectedCancelMsg,
      `exactly one Telegram cancel push to the allowed chat, exact text: ${JSON.stringify(httpSends)}`)
    const notifs = (await jsonOf(await req('GET', `/runs/${runId}/notifications`, undefined, token))) as any[]
    const cancelNotifs = notifs.filter((n) => n.text === expectedCancelMsg)
    ok(cancelNotifs.length === 1 && cancelNotifs[0].chatId === 'chat-1',
      `exactly one durable cancel-notification row for the chat, beside the morning digest row: ${JSON.stringify(notifs.map((n) => n.text.slice(0, 20)))}`)

    // ---- cut-loss: sell booked at a trigger lands in its bucket, sibling sell_loc cancelled
    await checkStopBooking(ctx, runId, TODAY, httpSends)
    // ---- order-type attribution + refusing future-dated fills, on runs of their own
    await checkOrderType(ctx, TODAY, PREV, () => runMorningPipeline(dayDeps))
    await checkMoveFills(ctx, TODAY, PREV, prevTradingDay(PREV), () => runMorningPipeline(dayDeps)) // a sell moved to another bucket (orders untouched), a buy into a chosen empty bucket

    // ---- sim drafts: create -> apply (cache hit) -> save / discard
    await checkSimDrafts(ctx, barSource.calls)

    // ---- screenshot retention: keep a corrected one, sweep the rest, vision-review list
    await runVisionReview(ctx, { reviewRowCount: async (id) => (await repos.visionReviewRepo.listForCaptures([id])).length })

    // ---- web screenshot upload (pinned, by strategy, duplicate across bot and web), then the deterministic sim
    await checkWebUpload(ctx, TODAY)
    await checkDeterministicSim(ctx, repos.simRepo)
    await checkVr(ctx, TODAY, () => runMorningPipeline(storingCloses(dayDeps, repos.priceHistoryRepo)), sent) // Value Rebalancing: closes stored as main.ts does
    await checkVrCapture(ctx, TODAY, () => runMorningPipeline(storingCloses(dayDeps, repos.priceHistoryRepo)), sent) // VR screenshots: pinned upload, confirm, the cycle hold, a shared ticker
    await checkDashboard(ctx, TODAY, dayDeps, repos.priceHistoryRepo, httpDeps) // dashboard: every row and total from the lists and the stored closes; a paused VR run's close caught up
    await checkIbStories(ctx, dayDeps, httpDeps, sent, repos, db.$client) // Infinite Buying: the 04:30 job, orders, splits; assumed fills; screenshots; the candles
    await checkPriceBars(ctx, dayDeps, httpDeps, repos, db.$client) // intraday candles: the 34 runs a day, the guards, a split, the status route (own clock and fake provider)
    await checkCloses(ctx, dayDeps, httpDeps, repos, sent) // the closes: a gap backfilled, the paused-only re-check, a closed IB run's close day, the 19:00 and 07:30 lines, the final line
    await checkLastSteps(ctx, dayDeps, httpDeps, sent, repos, db.$client) // IBSC: safe candles; CHLT and RFZ: candle health, the split calendar's refusal; SHMR and SHVR: an MR and a VR run held for a split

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
