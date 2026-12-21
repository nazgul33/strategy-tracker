import { describe, expect, spyOn, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { BrokerAccountError, type BrokerAccounts } from '../src/wire/broker/accounts'
import type { SecretBox } from '../src/wire/broker/secret-box'
import { MAC, addBody, makeHarness, type Harness } from './broker-accounts-harness'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

async function setup(opts: { box?: SecretBox | null; service?: BrokerAccounts | null } = {}) {
  const h: Harness = makeHarness(opts.box === undefined ? {} : { box: opts.box })
  const service = opts.service === undefined ? h.service : opts.service
  const app = createApp({ ...makeDeps(makeFakes()), ...(service === null ? {} : { brokerAccounts: service }) })
  const headers = await loginAs(app)
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { ...json, ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
  return { h, app, headers, call }
}

const ROUTES: [string, string][] = [['GET', '/api/broker/accounts'], ['POST', '/api/broker/accounts'], ['PATCH', '/api/broker/accounts/1'], ['DELETE', '/api/broker/accounts/1'], ['POST', '/api/broker/accounts/1/test']]

describe('the broker accounts routes: guard', () => {
  test('needs the login', async () => {
    const { app } = await setup()
    for (const [method, path] of ROUTES) expect((await app.request(path, { method })).status).toBe(401)
  })

  test('off without the service', async () => {
    const { call } = await setup({ service: null })
    for (const [method, path] of ROUTES) {
      const res = await call(method, path, method === 'POST' || method === 'PATCH' ? {} : undefined)
      expect([method, path, res.status, await res.json()]).toEqual([method, path, 503, { error: 'off' }])
    }
  })
})

describe('the broker accounts routes: the life of an account', () => {
  test('add, list, test, rename and remove', async () => {
    const { call } = await setup()
    const added = await call('POST', '/api/broker/accounts', addBody())
    expect(added.status).toBe(201)
    const account = await added.json()
    expect(account).toMatchObject({ nickname: 'Main US', platform: 'meritz', accountLast4: '5678', fields: { macAddress: MAC }, hasSecret: { appKey: true, appSecret: true }, lastCheck: null })

    const list = await (await call('GET', '/api/broker/accounts')).json()
    expect(list.storable).toBe(true)
    expect(list.platforms.map((p: { id: string }) => p.id)).toEqual(['meritz'])
    expect(list.platforms[0].credentials.map((c: { key: string }) => c.key)).toEqual(['appKey', 'appSecret', 'macAddress'])
    expect(list.accounts.map((a: { id: number }) => a.id)).toEqual([account.id])

    const tested = await call('POST', `/api/broker/accounts/${account.id}/test`)
    expect(tested.status).toBe(200)
    const out = await tested.json()
    expect(out.check.ok).toBe(true)
    expect(new Date(out.checkedAt).toISOString()).toBe(out.checkedAt)

    const renamed = await call('PATCH', `/api/broker/accounts/${account.id}`, { nickname: 'Second' })
    expect(renamed.status).toBe(200)
    expect((await renamed.json()).nickname).toBe('Second')

    const removed = await call('DELETE', `/api/broker/accounts/${account.id}`)
    expect([removed.status, await removed.json()]).toEqual([200, { ok: true }])
    expect((await (await call('GET', '/api/broker/accounts')).json()).accounts).toEqual([])
  })

  test('a failed check still answers 200', async () => {
    const { call, h } = await setup()
    const account = await (await call('POST', '/api/broker/accounts', addBody())).json()
    h.broker.seed.fail = 'login'
    const res = await call('POST', `/api/broker/accounts/${account.id}/test`)
    expect(res.status).toBe(200)
    expect((await res.json()).check.ok).toBe(false)
  })
})

describe('the broker accounts routes: refusals', () => {
  test('input refusals and conflicts', async () => {
    const { call, h } = await setup()
    const bad = await call('POST', '/api/broker/accounts', addBody({ accountNumber: 'abc' }))
    expect([bad.status, await bad.json()]).toEqual([400, { error: 'invalid-account-number' }])

    const account = await (await call('POST', '/api/broker/accounts', addBody())).json()
    const immutable = await call('PATCH', `/api/broker/accounts/${account.id}`, { platform: 'mpop' })
    expect([immutable.status, (await immutable.json()).error]).toEqual([400, 'immutable-field'])

    const taken = await call('POST', '/api/broker/accounts', addBody({}, { appKey: 'OTHERKEY-1' }))
    expect([taken.status, await taken.json()]).toEqual([409, { error: 'nickname-taken' }])

    const credential = await call('POST', '/api/broker/accounts', addBody({ nickname: 'Third' }))
    expect([credential.status, await credential.json()]).toEqual([409, { error: 'credential-taken', field: 'appKey' }])

    h.runs.push({ id: 7, name: 'Run seven' })
    const busy = await call('DELETE', `/api/broker/accounts/${account.id}`)
    expect([busy.status, await busy.json()]).toEqual([409, { error: 'account-in-use', runs: [{ id: 7, name: 'Run seven' }] }])
    expect(h.repo.rows.size).toBe(1)
  })

  test('an id that is not canonical or not stored is 404', async () => {
    const { call } = await setup()
    for (const path of ['/api/broker/accounts/0x1', '/api/broker/accounts/99', '/api/broker/accounts/01']) {
      for (const method of ['PATCH', 'DELETE']) {
        const res = await call(method, path, method === 'PATCH' ? { nickname: 'x' } : undefined)
        expect([method, path, res.status, await res.json()]).toEqual([method, path, 404, { error: 'not-found' }])
      }
      const test = await call('POST', `${path}/test`)
      expect([path, test.status, await test.json()]).toEqual([path, 404, { error: 'not-found' }])
    }
  })

  test('a body that is not a JSON object is 400 invalid-body on add and edit', async () => {
    const { call } = await setup()
    const account = await (await call('POST', '/api/broker/accounts', addBody())).json()
    const before = (await (await call('GET', '/api/broker/accounts')).json()).accounts[0].updatedAt
    for (const body of ['null', '[]', '"text"', '5', '{not json', '']) {
      const add = await call('POST', '/api/broker/accounts', body)
      expect([body, add.status, await add.json()]).toEqual([body, 400, { error: 'invalid-body' }])
      const edit = await call('PATCH', `/api/broker/accounts/${account.id}`, body)
      expect([body, edit.status, await edit.json()]).toEqual([body, 400, { error: 'invalid-body' }])
    }
    const after = (await (await call('GET', '/api/broker/accounts')).json()).accounts[0].updatedAt
    expect(after).toBe(before)
  })
})

describe('the broker accounts routes: no key', () => {
  test('list says storable false, add and test are 409 broker-key-missing', async () => {
    const { call, h } = await setup({ box: null })
    const list = await call('GET', '/api/broker/accounts')
    expect([list.status, (await list.json()).storable]).toEqual([200, false])
    const add = await call('POST', '/api/broker/accounts', addBody())
    expect([add.status, await add.json()]).toEqual([409, { error: 'broker-key-missing' }])
    await h.repo.insert({ nickname: 'Old', platform: 'meritz', accountLast4: '5678', secretsEnc: 'v1:x', settings: { fields: {}, secretKeys: [] } })
    const test = await call('POST', '/api/broker/accounts/1/test')
    expect([test.status, await test.json()]).toEqual([409, { error: 'broker-key-missing' }])
  })
})

describe('the broker accounts routes: an unexpected error', () => {
  test('answers 500 internal and echoes nothing', async () => {
    const MARKER = 'SEALED-MARKER-v1:abcdef'
    const boom = (): never => { throw new Error(`insert failed with params ${MARKER}`) }
    const service = { storable: true, list: boom, add: boom, edit: boom, remove: boom, test: boom } as unknown as BrokerAccounts
    const { call } = await setup({ service })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const [method, path] of ROUTES) {
        const res = await call(method, path, method === 'POST' || method === 'PATCH' ? {} : undefined)
        const text = await res.text()
        expect([method, path, res.status, text]).toEqual([method, path, 500, JSON.stringify({ error: 'internal' })])
      }
      expect(errors.mock.calls.length).toBe(ROUTES.length)
      expect(JSON.stringify(errors.mock.calls)).not.toContain(MARKER)
    } finally {
      errors.mockRestore()
    }
  })

  test('a BrokerAccountError thrown by the service keeps its status and extras', async () => {
    const service = { storable: true, list: async () => { throw new BrokerAccountError(409, 'account-in-use', { runs: [] }) } } as unknown as BrokerAccounts
    const { call } = await setup({ service })
    const res = await call('GET', '/api/broker/accounts')
    expect([res.status, await res.json()]).toEqual([409, { error: 'account-in-use', runs: [] }])
  })
})
