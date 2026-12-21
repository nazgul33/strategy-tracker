import { describe, expect, test } from 'bun:test'
import { makeTokenStore } from '../src/wire/broker/token-store'
import { makeSecretBox } from '../src/wire/broker/secret-box'
import type { BrokerAccountRepo } from '../src/domain/broker/repo-types'
import { makeBrokerRepoFake } from './broker-fakes'

const box = makeSecretBox(new Uint8Array(32).fill(1))
const otherBox = makeSecretBox(new Uint8Array(32).fill(2))
const TOKEN = 'TOKEN-abcdefghijklmnop-123456'

async function setup() {
  const repo = makeBrokerRepoFake()
  const id = await repo.insert({ nickname: 'A', platform: 'meritz', accountLast4: '5678', secretsEnc: 'x', settings: { fields: {}, secretKeys: [] } })
  const lines: string[] = []
  return { repo, id, lines, log: (l: string) => { lines.push(l) } }
}

describe('token store', () => {
  test('put then get round-trips through the box, and the stored text is sealed', async () => {
    const { repo, id, log } = await setup()
    const store = makeTokenStore({ repo, box, accountId: id, log })
    expect(await store.get()).toBeNull()
    await store.put({ token: TOKEN, expiresAt: 1_800_000_000_000 })
    const stored = await repo.getToken(id)
    expect(stored?.tokenEnc.startsWith('v1:')).toBe(true)
    expect(stored?.tokenEnc).not.toContain(TOKEN)
    expect(stored?.expiresAt).toBe(1_800_000_000_000)
    expect(await store.get()).toEqual({ token: TOKEN, expiresAt: 1_800_000_000_000 })
  })

  test('clear nulls it', async () => {
    const { repo, id, log } = await setup()
    const store = makeTokenStore({ repo, box, accountId: id, log })
    await store.put({ token: TOKEN, expiresAt: 5 })
    await store.clear()
    expect(await repo.getToken(id)).toBeNull()
    expect(await store.get()).toBeNull()
  })

  test('a token sealed under another key reads as null and logs token unreadable', async () => {
    const { repo, id, lines, log } = await setup()
    await makeTokenStore({ repo, box: otherBox, accountId: id, log }).put({ token: TOKEN, expiresAt: 5 })
    expect(await makeTokenStore({ repo, box, accountId: id, log }).get()).toBeNull()
    expect(lines).toContain('token unreadable')
  })

  test('a token sealed for another purpose reads as null', async () => {
    const { repo, id, lines, log } = await setup()
    await repo.putToken(id, await box.seal(TOKEN, 'broker-secrets'), 5)
    expect(await makeTokenStore({ repo, box, accountId: id, log }).get()).toBeNull()
    expect(lines).toContain('token unreadable')
  })

  test('a repository error is rethrown without its message, which can carry the token', async () => {
    const { repo, id, lines, log } = await setup()
    const leak = new Error(`insert into broker_accounts (token_enc) values ('${TOKEN}')`)
    const bad: BrokerAccountRepo = {
      ...repo,
      getToken: async () => { throw leak },
      putToken: async () => { throw leak },
      clearToken: async () => { throw leak },
    }
    const store = makeTokenStore({ repo: bad, box, accountId: id, log })
    const messages: string[] = []
    for (const run of [() => store.get(), () => store.put({ token: TOKEN, expiresAt: 5 }), () => store.clear()]) {
      try { await run() } catch (e) { messages.push((e as Error).message) }
    }
    expect(messages).toEqual([
      `token store get failed for account ${id}`,
      `token store put failed for account ${id}`,
      `token store clear failed for account ${id}`,
    ])
    expect(messages.join()).not.toContain(TOKEN)
    expect(lines.join()).not.toContain(TOKEN)
  })

  test('a box error on put is rethrown without its message', async () => {
    const { repo, id, log } = await setup()
    const failing = { seal: async () => { throw new Error(`seal failed for ${TOKEN}`) }, open: box.open }
    const store = makeTokenStore({ repo, box: failing, accountId: id, log })
    let message = ''
    try { await store.put({ token: TOKEN, expiresAt: 5 }) } catch (e) { message = (e as Error).message }
    expect(message).toBe(`token store put failed for account ${id}`)
  })
})
