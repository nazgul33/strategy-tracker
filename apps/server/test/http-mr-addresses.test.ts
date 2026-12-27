import { describe, expect, test } from 'bun:test'
import { emptyState } from '@st/core'
import { createApp } from '../src/http/app'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

// One MR and one VR run, to tell the shared run addresses from the strategy's own.
async function world() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const mr = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name: 'mr', poolCents: 1_000_000, costPpm: 0, initialRunState: emptyState(10) })
  const made = await app.request('/api/vr/runs', { method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify({ name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 }) })
  expect(made.status).toBe(201)
  const vr = (await made.json()).id as number
  return { f, app, auth, mr, vr }
}

describe('the shared run addresses', () => {
  test('notifications, split and broker answer for an MR run and for a VR run', async () => {
    const { f, app, auth, mr, vr } = await world()
    await f.repos.notificationRepo.insert({ runId: mr, chatId: '42', text: 'mr notice' })
    await f.repos.notificationRepo.insert({ runId: vr, chatId: '42', text: 'vr notice' })
    const get = async (path: string) => {
      const res = await app.request(path, { headers: auth })
      expect([res.status, path]).toEqual([200, path])
      return res.json()
    }
    for (const [id, text] of [[mr, 'mr notice'], [vr, 'vr notice']] as const) {
      expect((await get(`/api/runs/${id}/notifications`)).map((n: { text: string }) => n.text)).toEqual([text])
      expect((await get(`/api/runs/${id}/split`)).answers).toEqual([])
      expect(await get(`/api/runs/${id}/broker`)).toEqual({ broker: null })
    }
  })
})

describe('the mean-reversion addresses', () => {
  test('GET /api/mr/runs/:id answers for the MR run and not for the VR run', async () => {
    const { app, auth, mr, vr } = await world()
    const own = await app.request(`/api/mr/runs/${mr}`, { headers: auth })
    expect(own.status).toBe(200)
    expect((await own.json()).id).toBe(mr)
    const other = await app.request(`/api/mr/runs/${vr}`, { headers: auth })
    expect([other.status, await other.json()]).toEqual([404, { error: 'not found' }])
  })
})
