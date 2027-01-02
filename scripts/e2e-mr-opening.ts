// The opening of the operator smoke: login, a seeded mean-reversion run, a photo capture and its duplicate, the confirm, the morning digest,
// the planned stops and the web view model. Returns what the later steps share.
import { makeCaptureHandlers } from '../apps/server/src/wire/capture'
import { makeInlineLane } from '../apps/server/src/wire/capture-lane'
import { makeStatusHandlers } from '../apps/server/src/wire/capture-status'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { bucketCells } from '../apps/web/src/viewmodels'
import { DEFAULT_MR_PARAMS } from '../packages/strategies/src/mean-reversion'
import { parseUsd } from '../packages/core/src/money'
import { jsonOf, ok, storyAt, type E2eCtx } from './e2e-ctx'
import { CUT_LOSS_PPM, checkPlannedStops } from './e2e-mr-cutloss'
import { PASSWORD, PREV, TODAY, IMG, VISION_FILLS, type FakeVision, type Harness, type Repos } from './e2e-harness'
import { makePhoto } from './e2e-photo'

export async function checkMrOpening(
  h: Harness,
  repos: Repos,
  { server: vision, fake }: FakeVision,
): Promise<{ ctx: E2eCtx; runId: number; dayDeps: DayDeps; sent: { chat: string; text: string }[] }> {
  const { app, req, httpDeps } = h
  const badLogin = await req('POST', '/login', { password: 'wrong' })
  ok(badLogin.status === 401 && (await jsonOf(badLogin)).error === 'invalid password', 'wrong password -> 401 invalid password')
  const gated = await req('GET', '/mr/runs/1')
  ok(gated.status === 401 && (await jsonOf(gated)).error === 'unauthorized', 'no token -> 401 unauthorized')
  const login = await req('POST', '/login', { password: PASSWORD })
  ok(login.status === 200, 'login -> 200')
  const { token } = (await jsonOf(login)) as { token: string }
  ok((login.headers.get('set-cookie') ?? '').includes('st_session='), 'login also sets st_session cookie')

  // ---- run create via HTTP (seeded first bucket) ----------------------------
  const badSeed = await req('POST', '/mr/runs', { name: 'X', ticker: 'NVDA', poolCents: 100, costPpm: 1000, seed: { cashCents: -5, buckets: [] } }, token)
  ok(badSeed.status === 400 && (await jsonOf(badSeed)).error === 'invalid seed', 'seed with negative cash -> 400 invalid seed')
  const created = await req('POST', '/mr/runs', {
    name: 'E2E NVDA',
    ticker: 'NVDA',
    poolCents: 1_000_000,
    costPpm: 1_000,
    cutLossPpm: CUT_LOSS_PPM,
    seed: { cashCents: 700_000, buckets: [{ shares: 32, buyPrice: '178.50', filledOn: PREV }] },
  }, token)
  ok(created.status === 201, 'POST /api/mr/runs (seeded) -> 201')
  const { id: runId } = (await jsonOf(created)) as { id: number }

  const detail = await jsonOf(await req('GET', `/mr/runs/${runId}`, undefined, token))
  ok(detail.state.buckets.length === 10, 'default bucketCount is 10')
  const sb = detail.state.buckets[0]
  ok(sb.shares === 32 && sb.buyPrice === '1785000' && sb.filledOn === PREV,
    `seed bucket 0: 32 sh, buyPrice '1785000' myriadths-string, filledOn ${PREV}`)
  ok(detail.state.cashCents === 700_000 && detail.progressView.heldCount === 1, 'seeded cash 700000, heldCount 1')

  // ---- photo capture through wire/capture → fake vision → pending row ------
  const captureMsgs: { text: string; extra?: Record<string, unknown> }[] = []
  const captureDeps = { maskScreenshots: false,
    lane: makeInlineLane(),
    repos,
    getVision: httpDeps.live.vision,
    today: () => httpDeps.today(), // TODAY, except while a step moves the clock (the Infinite Buying steps do)
    allowedChatIds: ['chat-1'],
    send: async (_chatId: string, text: string, extra?: Record<string, unknown>) => { captureMsgs.push({ text, extra }) },
  }
  const capture = makeCaptureHandlers(captureDeps)
  // /status and /orders judge the order day by the time, so they get the app's clock. The photo queue keeps the machine's: it compares it with the times the database stamps on a waiting photo.
  const status = makeStatusHandlers({ ...captureDeps, now: () => httpDeps.now!() }, 'en')
  const photo = makePhoto(capture, captureMsgs, (fills) => { fake.fills = fills ?? VISION_FILLS })
  const upload: E2eCtx['upload'] = async (fills, form) => {
    fake.fills = fills
    try { return await app.request('/api/captures', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form }) } finally { fake.fills = VISION_FILLS }
  }
  const bot: E2eCtx['bot'] = { ...capture, ...status, msgs: captureMsgs, setFills: (fills) => { fake.fills = fills ?? VISION_FILLS } }
  const ctx: E2eCtx = { ok, req, token, photo, upload, bot, visionCalls: () => fake.hits.length }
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
  ok(fake.hits.length === 2 && fake.hits[0]!.model === 'e2e-vision',
    'both photos hit fake vision (hash guard runs after extraction), model echoed')

  // ---- confirm through HTTP, assert booked state ---------------------------
  const pendingWire = await jsonOf(await req('GET', '/mr/pending', undefined, token))
  ok(pendingWire.length === 1 && pendingWire[0].price === '1795000', 'GET /api/mr/pending serialises bigint price as string')
  const confirm = await req('POST', `/mr/pending/${pendingWire[0].id}/confirm`, {}, token)
  ok(confirm.status === 200, 'POST /api/mr/pending/:id/confirm -> 200')
  const reConfirm = await req('POST', `/mr/pending/${pendingWire[0].id}/confirm`, {}, token)
  ok(reConfirm.status === 409 && (await jsonOf(reConfirm)).error === 'not-pending', 'second confirm -> 409 not-pending')
  const cookieResp = await app.request(`/api/mr/runs/${runId}`, { headers: { cookie: `st_session=${encodeURIComponent(token)}` } })
  ok(cookieResp.status === 200, 'st_session cookie also authenticates')
  const after = await jsonOf(await req('GET', `/mr/runs/${runId}`, undefined, token))
  const cb = after.state.buckets[1]
  ok(cb.shares === 30 && cb.buyPrice === '1795000' && cb.filledOn === TODAY, 'confirmed fill booked into bucket 1')
  ok(after.state.cashCents === 161_450, 'cash = 700000 - cost 538500 - fee 50 (extracted pending fee kept on confirm)')
  ok(after.progressView.heldCount === 2, 'heldCount 2 after confirm')

  // ---- morning pipeline (injected closes + crossCheck) ----------------------
  const sent: { chat: string; text: string }[] = []
  const dayDeps: DayDeps = {
    today: () => TODAY,
    now: () => storyAt(dayDeps.today(), '07:30'),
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
  ok(digest.includes('Buy  LOC  7 sh  @ 179.99  → bucket 3'), 'digest buy_loc line: 7 sh @ 179.99 (close−tick; the pool is 700000 + 571200 = 1271200, a tenth is 127120) into lowest empty bucket (index 2, shown as 3)')
  ok(digest.includes('Sell  LOC  32 sh  @ 178.867  → bucket 1'), 'digest sell_loc line for seeded bucket (index 0, shown as 1)')
  ok(digest.includes('Sell  LOC  30 sh  @ 179.869  → bucket 2'), 'digest sell_loc line for captured bucket (index 1, shown as 2)')
  ok(digest.includes('Sell  STOP  32 sh  trigger 172.25  → bucket 1') && digest.includes('Sell  STOP  30 sh  trigger 173.21  → bucket 2'), 'digest stop lines: trigger 172.25 (shown bucket 1) and 173.21 (shown bucket 2)')
  const aged = await jsonOf(await req('GET', `/mr/runs/${runId}`, undefined, token))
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
  return { ctx, runId, dayDeps, sent }
}
