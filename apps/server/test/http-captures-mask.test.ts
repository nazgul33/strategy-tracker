import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { form, post } from './http-captures-fixture'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { ACCOUNT, BAND_ROWS, blackRows, grey, visionWith } from './mask-fixtures'
import { staticVision } from './wire-capture-fakes'

const FILL = { side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10' }

async function setup(priv: readonly object[] | null | undefined) {
  const f = makeFakes()
  await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'NVDA', name: 'M', poolCents: 1_000_000, costPpm: 30 })
  const stored: Buffer[] = []
  f.repos.captureImageRepo.insertIgnore = async (row) => { stored.push(Buffer.from(row.bytes)); return true }
  const app = createApp({
    ...makeDeps(f),
    routeCapture: makeCaptureRouting({
      repos: f.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: visionWith([FILL], priv).fetchImpl, maskScreenshots: true,
    }),
  })
  const auth = await loginAs(app)
  const upload = async (file: File) => post(app, auth, form([['image', file], ['strategy', 'mr']]))
  return { f, stored, upload }
}

const pngFile = async () => new File([Buffer.from((await grey('png')).base64, 'base64')], 'a.png', { type: 'image/png' })

describe('POST /api/captures masks the screenshot before it is stored', () => {
  test('the web upload stores the masked image', async () => {
    const s = await setup([ACCOUNT])
    const res = await s.upload(await pngFile())
    expect(res.status).toBe(200)
    expect((await res.json()).events.map((e: { type: string }) => e.type)).toEqual(['outcome'])
    expect(s.stored).toHaveLength(1)
    expect(await blackRows(s.stored[0]!.toString('base64'))).toEqual(BAND_ROWS)
  })

  test('a read with no privacy answer is answered not-checked and nothing is stored', async () => {
    const s = await setup(undefined)
    const res = await s.upload(await pngFile())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ events: [{ type: 'not-checked' }] })
    expect(s.stored).toEqual([])
    expect(s.f.pending).toEqual([])
  })

  test('an image the library cannot decode is answered not-checked and nothing is stored', async () => {
    const s = await setup([ACCOUNT])
    const res = await s.upload(new File([new Uint8Array(4)], 'f.png', { type: 'image/png' }))
    expect(await res.json()).toEqual({ events: [{ type: 'not-checked' }] })
    expect(s.stored).toEqual([])
  })
})
