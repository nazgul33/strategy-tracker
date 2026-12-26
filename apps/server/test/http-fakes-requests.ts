import { expect } from 'bun:test'
import type { createApp } from '../src/http/app'

export const PASSWORD = 'secret'
export const SECRET = 'session-secret'

type App = ReturnType<typeof createApp>

export const json = { 'content-type': 'application/json' }

export async function loginAs(app: App) {
  const res = await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: json })
  return { Authorization: `Bearer ${(await res.json()).token}` }
}

export async function createRun(app: App, auth: Record<string, string>, body: Record<string, unknown>) {
  const res = await app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify(body), headers: { ...json, ...auth } })
  expect(res.status).toBe(201)
  return (await res.json()).id as number
}

export async function postFill(app: App, auth: Record<string, string>, id: number, body: Record<string, unknown>) {
  const res = await app.request(`/api/mr/runs/${id}/fills`, { method: 'POST', body: JSON.stringify(body), headers: { ...json, ...auth } })
  expect(res.status).toBe(200)
}
