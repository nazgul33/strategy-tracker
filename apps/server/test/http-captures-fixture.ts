import type { createApp } from '../src/http/app'

type App = ReturnType<typeof createApp>

export function png(size = 4): File {
  return new File([new Uint8Array(size)], 'f.png', { type: 'image/png' })
}

export function form(fields: Array<[string, string | File]>): FormData {
  const body = new FormData()
  for (const [k, v] of fields) body.append(k, v)
  return body
}

export function post(app: App, auth: Record<string, string>, body: FormData, headers: Record<string, string> = {}) {
  return app.request('/api/captures', { method: 'POST', body, headers: { ...auth, ...headers } })
}
