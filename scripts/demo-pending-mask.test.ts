import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDb } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { makeInTransaction } from '../apps/server/src/db/transaction'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { parseEnv, todayEt } from '../apps/server/src/wire/deps'
import { shownRows } from '../apps/server/test/ib-view-rows'
import { dayHelpers, DEMO_PASSWORD, DEMO_SECRET, storyDays } from './demo-pending-kit'
import { imageHash, sampleAnswers, startFakeVision, STORY_TICKER, type VisionAnswer } from './demo-pending-vision'
import { readExpected, TRADE_IMAGES_DIR } from './vision-samples-table'

const SAMPLE = 'mpop/IMG_2103.PNG'
const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

/** The serve script's path: the screenshots are masked after the read (`maskScreenshots` on, as the server wires it). */
describeIf('the IB sample with an account bar through the masking capture route', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let vision: ReturnType<typeof startFakeVision>

  beforeAll(async () => { db = await getDb(process.env.TEST_DATABASE_URL!) })
  afterAll(async () => { vision?.stop(); await db?.$client.end() })

  test('IMG_2103 reads its fills, lands waiting rows for DEMOK and is kept masked', async () => {
    const repos = getRepos(db)
    const bytes = new Uint8Array(readFileSync(join(TRADE_IMAGES_DIR, SAMPLE)))
    const expected = readExpected()[SAMPLE]!
    expect(expected.account).toBe(true)

    const { P } = dayHelpers(new Date())
    const answer = sampleAnswers({ [SAMPLE]: expected }, { ticker: STORY_TICKER.ib, days: storyDays('ib', P) }).get(SAMPLE)!
    const answers = new Map<string, VisionAnswer>([[await imageHash(bytes), answer]])
    vision = startFakeVision((hash) => answers.get(hash))

    const live = makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: vision.url, visionModel: 'demo-vision', visionApiKey: 'demo-key', digestLang: 'en' } })
    const http: HttpDeps = {
      repos: repos as unknown as HttpDeps['repos'], inTransaction: makeInTransaction(db), password: DEMO_PASSWORD, sessionSecret: DEMO_SECRET, today: todayEt,
      defaultSettings: { defaultCostPpm: parseEnv({ DATABASE_URL: 'x', APP_PASSWORD: 'x', SESSION_SECRET: 'x' }).defaultCostPpm },
      live, triggerMorning: async () => 'unused', fetchDailyBars: async () => [], allowedChatIds: [], send: async () => {},
      routeCapture: (request, emit) => routeCapture(request, emit),
    }
    const routeCapture = makeCaptureRouting({ maskScreenshots: true, repos: repos as never, getVision: live.vision, today: () => http.today() })
    const app = createApp(http)
    const { token } = (await (await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: DEMO_PASSWORD }) })).json()) as { token: string }
    const auth = { authorization: `Bearer ${token}` }
    const created = await app.request('/api/ib/runs', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'DEMOK mask', ticker: 'DEMOK', poolCents: 300_000, splits: 20, compounding: false }) })
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as { id: number }

    const form = new FormData()
    form.append('image', new File([bytes as BlobPart], 'img_2103.png', { type: 'image/png' }))
    form.append('runId', String(id))
    const res = await app.request('/api/captures', { method: 'POST', headers: auth, body: form })
    expect(res.status).toBe(200)
    const { events } = (await res.json()) as { events: any[] }
    expect(events.map((e) => e.type)).toEqual(['ib-outcome'])
    expect(events[0].outcome.waiting).toBe(answer.fills.length)

    const view = (await (await app.request(`/api/ib/runs/${id}/pending/view`, { headers: auth })).json()) as { groups: any[] }
    const rows = shownRows(view.groups)
    expect(rows.length).toBe(answer.fills.length)
    expect(rows.every((r) => r.hasImage === true)).toBe(true)

    // the kept picture is the masked one: the band is applied, the capture says so, and the bytes are not the sample's
    const [[capture]] = (await db.$client.query('SELECT masked FROM captures WHERE run_id = ?', [id])) as unknown as [{ masked: number }[]]
    expect(capture!.masked).toBeTruthy()
    const kept = await app.request(`/api/captures/${rows[0].captureId}/image`, { headers: auth })
    expect(kept.status).toBe(200)
    expect(Buffer.from(await kept.arrayBuffer()).equals(Buffer.from(bytes))).toBe(false)
  })
})
