import { describe, expect, test } from 'bun:test'
import { MERITZ_INFO, type AccountCheck, type Platform } from '@st/brokers'
import { BrokerAccountError } from '../src/wire/broker/accounts'
import { ACCOUNT_NUMBER, APP_KEY, APP_SECRET, BOX, MAC, OTHER_BOX, addBody, makeHarness } from './broker-accounts-harness'

async function refused(run: () => Promise<unknown>): Promise<BrokerAccountError> {
  try { await run() } catch (e) {
    expect(e).toBeInstanceOf(BrokerAccountError)
    return e as BrokerAccountError
  }
  throw new Error('expected a BrokerAccountError')
}

describe('broker accounts: add and list', () => {
  test('add stores sealed secrets and answers no secret', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    expect(out).toMatchObject({
      nickname: 'Main US', platform: 'meritz', accountLast4: '5678', fields: { macAddress: MAC },
      hasSecret: { appKey: true, appSecret: true }, lastCheck: null,
    })
    const text = JSON.stringify(out)
    for (const secret of [ACCOUNT_NUMBER, APP_KEY, APP_SECRET]) expect(text).not.toContain(secret)
    const row = h.repo.rows.get(out.id)!
    expect(row.secretsEnc.startsWith('v1:')).toBe(true)
    expect(JSON.stringify(row)).not.toContain(APP_KEY)
    expect(JSON.stringify(row)).not.toContain(APP_SECRET)
    expect(row.settings).toEqual({ fields: { macAddress: MAC }, secretKeys: ['appKey', 'appSecret'] })
    expect(JSON.parse(await BOX.open(row.secretsEnc, 'broker-secrets'))).toEqual({
      accountNumber: ACCOUNT_NUMBER, credentials: { appKey: APP_KEY, appSecret: APP_SECRET },
    })
    expect(new Date(out.createdAt).toISOString()).toBe(out.createdAt)
  })

  test('the log holds no credential and no full number', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    await h.service.test(out.id)
    await h.service.remove(out.id)
    expect(h.lines).toEqual([`account ${out.id} added`, `account ${out.id} tested ok`, `account ${out.id} removed`])
    const text = h.lines.join('\n')
    for (const secret of [ACCOUNT_NUMBER, APP_KEY, APP_SECRET]) expect(text).not.toContain(secret)
  })

  test('a refused input is a 400 with its code and field', async () => {
    const h = makeHarness()
    const e = await refused(() => h.service.add(addBody({}, { appKey: 'k'.repeat(300) })))
    expect([e.status, e.code, e.extra]).toEqual([400, 'invalid-credential', { field: 'appKey' }])
    const e2 = await refused(() => h.service.add(addBody({ platform: 'mpop' })))
    expect([e2.status, e2.code]).toEqual([400, 'invalid-platform'])
  })

  test('list works without opening secrets', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    h.repo.rows.set(out.id, { ...h.repo.rows.get(out.id)!, secretsEnc: 'v1:garbage' })
    const list = await h.service.list()
    expect(list.storable).toBe(true)
    expect(list.platforms.map((p) => p.id)).toEqual(['meritz'])
    expect(list.platforms[0]!.credentials.map((c) => c.key)).toEqual(['appKey', 'appSecret', 'macAddress'])
    expect(list.accounts.map((a) => a.nickname)).toEqual(['Main US'])
  })

  test('a stored check of an odd shape lists as null', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    await h.repo.putCheck(out.id, { nonsense: true })
    expect((await h.service.list()).accounts[0]!.lastCheck).toBeNull()
  })

  test('the same app key twice is refused, as is a taken nickname', async () => {
    const h = makeHarness()
    await h.service.add(addBody())
    const key = await refused(() => h.service.add(addBody({ nickname: 'Second' })))
    expect([key.status, key.code, key.extra.field]).toEqual([409, 'credential-taken', 'appKey'])
    const nick = await refused(() => h.service.add(addBody({}, { appKey: 'OTHERKEY-1' })))
    expect([nick.status, nick.code]).toEqual([409, 'nickname-taken'])
    expect(h.repo.rows.size).toBe(1)
  })

  test('a row whose secrets cannot be opened is skipped in the app key comparison and logged', async () => {
    const h = makeHarness()
    const first = await h.service.add(addBody())
    h.repo.rows.set(first.id, { ...h.repo.rows.get(first.id)!, secretsEnc: 'v1:garbage' })
    const second = await h.service.add(addBody({ nickname: 'Second' }))
    expect(second.id).not.toBe(first.id)
    expect(h.lines.some((l) => l.includes(`account ${first.id}`) && l.includes('skipped'))).toBe(true)
  })
})

describe('broker accounts: no key and another key', () => {
  test('without a box nothing is stored, but list and remove work', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    const keyless = h.another(null)
    expect(keyless.storable).toBe(false)
    expect((await refused(() => keyless.add(addBody({ nickname: 'B' }, { appKey: 'KEY-B-1' })))).code).toBe('broker-key-missing')
    expect((await refused(() => keyless.edit(out.id, { nickname: 'C' }))).code).toBe('broker-key-missing')
    expect((await refused(() => keyless.test(out.id))).code).toBe('broker-key-missing')
    expect((await refused(() => keyless.add(addBody({ nickname: 'B' })))).status).toBe(409)
    const list = await keyless.list()
    expect(list.storable).toBe(false)
    expect(list.accounts).toHaveLength(1)
    await keyless.remove(out.id)
    expect(h.repo.rows.size).toBe(0)
  })

  test('with another key: test stores secrets-unreadable and calls nothing, a partial edit is refused, a full one works', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    const other = h.another(OTHER_BOX)
    const t = await other.test(out.id)
    expect(t.check).toEqual({ ok: false, reason: 'secrets-unreadable', code: 'secrets', detail: '' })
    expect(h.broker.calls).toEqual([])
    expect((await other.list()).accounts[0]!.lastCheck).toEqual(t.check)

    const e = await refused(() => other.edit(out.id, { credentials: { appSecret: 'NEW-SECRET-xyz123' } }))
    expect([e.status, e.code]).toEqual([409, 'secrets-unreadable'])

    await other.edit(out.id, { accountNumber: ACCOUNT_NUMBER, credentials: { appKey: 'NEWKEY-abcdef12', appSecret: 'NEW-SECRET-xyz123' } })
    const again = await other.test(out.id)
    expect(again.check).toMatchObject({ ok: true })
    expect(h.broker.opened.at(-1)).toEqual({
      accountNumber: ACCOUNT_NUMBER,
      credentials: { appKey: 'NEWKEY-abcdef12', appSecret: 'NEW-SECRET-xyz123', macAddress: MAC },
    })
  })

  test('a nickname-only edit works while the secrets are unreadable', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    const edited = await h.another(OTHER_BOX).edit(out.id, { nickname: 'Renamed' })
    expect(edited.nickname).toBe('Renamed')
  })
})

describe('broker accounts: test connection', () => {
  test('test stores the check and answers the stored instant', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    const t = await h.service.test(out.id)
    expect(t.check).toEqual({ ok: true, accountNumber: 'match', usdOrderable: '1234567', holdings: 0, prices: 'realtime' })
    expect(t.checkedAt).toBe(new Date(h.repo.rows.get(out.id)!.lastCheckAt!).toISOString())
    const listed = (await h.service.list()).accounts[0]!
    expect(listed.lastCheck).toEqual(t.check)
    expect(listed.lastCheckAt).toBe(t.checkedAt)
  })

  test('a failing platform is stored and test still resolves', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    h.broker.seed.fail = 'unreachable'
    const t = await h.service.test(out.id)
    expect(t.check).toMatchObject({ ok: false, reason: 'unreachable' })
    expect(h.lines.at(-1)).toBe(`account ${out.id} tested unreachable`)
  })

  test('a check that throws is stored as unexpected, masked and cut', async () => {
    const h = makeHarness({
      platform: (): Platform => ({
        info: MERITZ_INFO,
        open: () => ({
          check: async (): Promise<AccountCheck> => { throw new Error(`boom ${APP_KEY} ${APP_SECRET} ${ACCOUNT_NUMBER} ${'x'.repeat(400)}`) },
        }) as never,
      }),
    })
    const out = await h.service.add(addBody())
    const t = await h.service.test(out.id)
    expect(t.check.ok).toBe(false)
    if (t.check.ok) return
    expect([t.check.reason, t.check.code]).toEqual(['unexpected', 'error'])
    for (const secret of [APP_KEY, APP_SECRET, ACCOUNT_NUMBER]) expect(t.check.detail).not.toContain(secret)
    expect(t.check.detail.startsWith('boom')).toBe(true)
    expect(t.check.detail.length).toBeLessThanOrEqual(300)
    expect((await h.service.list()).accounts[0]!.lastCheck).toEqual(t.check)
  })

  test('a thrown message holds a long account number only as ****<last4>', async () => {
    const h = makeHarness({
      platform: (): Platform => ({
        info: MERITZ_INFO,
        open: () => ({
          check: async (): Promise<AccountCheck> => { throw new Error('boom 9988776655 and 9988776655 key ' + APP_KEY) },
        }) as never,
      }),
    })
    const out = await h.service.add(addBody({ accountNumber: '9988776655' }))
    const t = await h.service.test(out.id)
    if (t.check.ok) throw new Error('expected a failed check')
    expect(t.check.detail).toBe('boom ****6655 and ****6655 key APPK....7890')
    expect(JSON.stringify(h.repo.rows.get(out.id)!.lastCheck)).not.toContain('9988')
  })

  test('test of an unknown id is 404', async () => {
    const h = makeHarness()
    const e = await refused(() => h.service.test(99))
    expect([e.status, e.code]).toEqual([404, 'not-found'])
  })
})

describe('broker accounts: remove', () => {
  test('remove is refused while a run uses the account', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    h.runs.push({ id: 7, name: 'TQQQ IB' })
    const e = await refused(() => h.service.remove(out.id))
    expect([e.status, e.code, e.extra.runs]).toEqual([409, 'account-in-use', [{ id: 7, name: 'TQQQ IB' }]])
    expect(h.repo.rows.has(out.id)).toBe(true)
    h.runs.length = 0
    await h.service.remove(out.id)
    expect(h.repo.rows.has(out.id)).toBe(false)
  })

  test('remove of an unknown id is 404', async () => {
    const h = makeHarness()
    expect((await refused(() => h.service.remove(5))).status).toBe(404)
  })
})
