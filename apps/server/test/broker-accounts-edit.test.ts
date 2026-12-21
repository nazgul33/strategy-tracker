import { describe, expect, test } from 'bun:test'
import { BrokerAccountError } from '../src/wire/broker/accounts'
import { ACCOUNT_NUMBER, APP_KEY, APP_SECRET, BOX, MAC, addBody, makeHarness } from './broker-accounts-harness'

async function withToken() {
  const h = makeHarness()
  const out = await h.service.add(addBody())
  await h.service.test(out.id) // the fake platform stores a token on its first call
  expect(await h.repo.getToken(out.id)).not.toBeNull()
  expect((await h.service.list()).accounts[0]!.lastCheck).not.toBeNull()
  return { h, id: out.id }
}

async function code(run: () => Promise<unknown>): Promise<[number, string] | null> {
  try { await run() } catch (e) { return [(e as BrokerAccountError).status, (e as BrokerAccountError).code] }
  return null
}

describe('broker accounts: edit', () => {
  test('a blank secret keeps the stored value', async () => {
    const { h, id } = await withToken()
    await h.service.edit(id, { nickname: 'Renamed', accountNumber: '', credentials: { appKey: '', appSecret: '' } })
    await h.service.test(id)
    expect(h.broker.opened.at(-1)).toEqual({
      accountNumber: ACCOUNT_NUMBER, credentials: { appKey: APP_KEY, appSecret: APP_SECRET, macAddress: MAC },
    })
  })

  test('a new app key clears the token and the check, and keeps the other secret', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { credentials: { appKey: 'NEWKEY-abcdef12' } })
    expect(await h.repo.getToken(id)).toBeNull()
    expect(out.lastCheck).toBeNull()
    expect(out.lastCheckAt).toBeNull()
    expect(JSON.parse(await BOX.open(h.repo.rows.get(id)!.secretsEnc, 'broker-secrets'))).toEqual({
      accountNumber: ACCOUNT_NUMBER, credentials: { appKey: 'NEWKEY-abcdef12', appSecret: APP_SECRET },
    })
    expect(out.hasSecret).toEqual({ appKey: true, appSecret: true })
  })

  test('a new MAC address clears the token and the check', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { credentials: { macAddress: 'AA-BB-CC-DD-EE-FF' } })
    expect(await h.repo.getToken(id)).toBeNull()
    expect(out.lastCheck).toBeNull()
    expect(out.fields).toEqual({ macAddress: 'AA-BB-CC-DD-EE-FF' })
  })

  test('a new account number clears the check but keeps the token', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { accountNumber: '9988-7766' })
    expect(await h.repo.getToken(id)).not.toBeNull()
    expect(out.lastCheck).toBeNull()
    expect(out.accountLast4).toBe('7766')
  })

  test('the same values again clear nothing', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { credentials: { appKey: APP_KEY, macAddress: MAC } })
    expect(await h.repo.getToken(id)).not.toBeNull()
    expect(out.lastCheck).not.toBeNull()
  })

  test('an edit that supplies every secret and the number re-seals without opening the old one, so it clears', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { accountNumber: ACCOUNT_NUMBER, credentials: { appKey: APP_KEY, appSecret: APP_SECRET } })
    expect(await h.repo.getToken(id)).toBeNull()
    expect(out.lastCheck).toBeNull()
  })

  test('a nickname change keeps the token and the check', async () => {
    const { h, id } = await withToken()
    const out = await h.service.edit(id, { nickname: 'Renamed' })
    expect(out.nickname).toBe('Renamed')
    expect(await h.repo.getToken(id)).not.toBeNull()
    expect(out.lastCheck).not.toBeNull()
  })

  test('edit drops the cached session', async () => {
    const { h, id } = await withToken()
    expect(h.broker.opened).toHaveLength(1)
    await h.service.test(id)
    expect(h.broker.opened).toHaveLength(1)
    await h.service.edit(id, { nickname: 'Renamed' })
    await h.service.test(id)
    expect(h.broker.opened).toHaveLength(2)
  })

  test('edit of an unknown id is 404, and a platform in the body is immutable', async () => {
    const { h, id } = await withToken()
    expect(await code(() => h.service.edit(99, { nickname: 'x' }))).toEqual([404, 'not-found'])
    expect(await code(() => h.service.edit(id, { platform: 'meritz' }))).toEqual([400, 'immutable-field'])
  })

  test('a nickname taken by another account is 409, and an app key held by another is 409', async () => {
    const { h, id } = await withToken()
    const second = await h.service.add(addBody({ nickname: 'Second' }, { appKey: 'OTHERKEY-123456' }))
    expect(await code(() => h.service.edit(second.id, { nickname: 'Main US' }))).toEqual([409, 'nickname-taken'])
    expect(await code(() => h.service.edit(second.id, { credentials: { appKey: APP_KEY } }))).toEqual([409, 'credential-taken'])
    expect(await code(() => h.service.edit(id, { nickname: 'Main US' }))).toBeNull()
  })

  test('an edit logs one line without values', async () => {
    const { h, id } = await withToken()
    await h.service.edit(id, { credentials: { appKey: 'NEWKEY-abcdef12' } })
    expect(h.lines.at(-1)).toBe(`account ${id} edited`)
    expect(h.lines.join('\n')).not.toContain('NEWKEY')
  })
})
