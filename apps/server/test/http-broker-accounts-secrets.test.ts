import { expect, spyOn, test } from 'bun:test'
import { makeRegistry, meritzPlatform, mpopPlatform } from '@st/brokers'
import { createApp } from '../src/http/app'
import { makeBrokerAccounts } from '../src/wire/broker/accounts'
import { BOX, MAC } from './broker-accounts-harness'
import { makeBrokerRepoFake } from './broker-fakes'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

const APP_KEY = 'APPKEY-1234567890'
const APP_SECRET = 'SECRET-abcdefghijk'
const TOKEN = 'TOKEN-AAAAAAAA-0001'
const NUMBER = '12345678'

test('a Meritz answer echoing the secrets leaves no trace', async () => {
  const lines: string[] = []
  const spies = (['log', 'error', 'warn'] as const).map((name) =>
    spyOn(console, name).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')) }))
  try {
    const repo = makeBrokerRepoFake()
    const echo = { rsp_cd: 'IGW00000', rsp_msg: `${APP_KEY} ${APP_SECRET} ${TOKEN} ${NUMBER}` }
    const fetchFake = (async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input))
      if (url.pathname === '/oauth2/token') return new Response(JSON.stringify({ access_token: TOKEN, expires_in: 604_800 }), { status: 200 })
      return new Response(JSON.stringify(echo), { status: 500 })
    }) as unknown as typeof fetch
    const brokerAccounts = makeBrokerAccounts({
      repo, registry: makeRegistry([meritzPlatform, mpopPlatform]), box: BOX,
      fetch: fetchFake, now: Date.now, sleep: async () => {}, log: (l) => console.log(l), runsUsing: async () => [], hasRecords: async () => false,
    })
    const app = createApp({ ...makeDeps(makeFakes()), brokerAccounts })
    const headers = { ...json, ...(await loginAs(app)) }
    const texts: string[] = []
    const send = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const text = await res.text()
      texts.push(text)
      return { status: res.status, body: JSON.parse(text) }
    }

    const added = await send('POST', '/api/broker/accounts', {
      nickname: 'Echo', platform: 'meritz', accountNumber: NUMBER, credentials: { appKey: APP_KEY, appSecret: APP_SECRET, macAddress: MAC },
    })
    expect(added.status).toBe(201)
    const tested = await send('POST', `/api/broker/accounts/${added.body.id}/test`)
    expect(tested.status).toBe(200)
    expect(tested.body.check).toMatchObject({ ok: false, reason: 'refused', code: 'IGW00000' })
    const listed = await send('GET', '/api/broker/accounts')
    expect(listed.status).toBe(200)

    const stored = JSON.stringify(repo.rows.get(added.body.id)!.lastCheck)
    expect(stored).toContain('IGW00000')
    expect(lines.length).toBeGreaterThan(0)
    const everywhere = [...texts, stored, ...lines].join('\n')
    for (const secret of [APP_KEY, APP_SECRET, TOKEN, NUMBER]) expect(everywhere).not.toContain(secret)
    expect(texts.join('\n')).toContain('5678')
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
})
