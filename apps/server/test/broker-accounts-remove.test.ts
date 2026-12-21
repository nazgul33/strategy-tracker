import { describe, expect, test } from 'bun:test'
import { BrokerAccountError } from '../src/wire/broker/accounts'
import { addBody, makeHarness } from './broker-accounts-harness'

async function refused(run: () => Promise<unknown>): Promise<BrokerAccountError> {
  try { await run() } catch (e) {
    expect(e).toBeInstanceOf(BrokerAccountError)
    return e as BrokerAccountError
  }
  throw new Error('expected a BrokerAccountError')
}

describe('broker accounts: remove retires an account with history', () => {
  test('remove names the runs that are not closed', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    h.runs.push({ id: 7, name: 'TQQQ IB' })
    h.closed.push({ id: 6, name: 'old run' })
    const e = await refused(() => h.service.remove(out.id))
    expect([e.status, e.code, e.extra.runs]).toEqual([409, 'account-in-use', [{ id: 7, name: 'TQQQ IB' }]])
    expect(h.repo.rows.get(out.id)!.secretsEnc).not.toBe('')
  })

  test('an account with only closed runs is retired: gone from the list, its secrets and token wiped, its session dropped', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    expect((await h.service.test(out.id)).check.ok).toBe(true)
    expect(await h.repo.getToken(out.id)).not.toBeNull()
    h.closed.push({ id: 6, name: 'old run' })
    h.broker.calls.length = 0

    expect(await h.service.remove(out.id)).toBeUndefined()
    expect(h.broker.calls.at(-1)).toBe('close')
    expect((await h.service.list()).accounts).toEqual([])
    expect(await h.repo.get(out.id)).toBeNull()
    expect(await h.repo.getToken(out.id)).toBeNull()
    const row = h.repo.rows.get(out.id)!
    expect(row.secretsEnc).toBe('')
    expect(row.settings).toEqual({ fields: {}, secretKeys: [] })
    expect(await h.repo.labelOf(out.id)).toMatchObject({ nickname: 'Main US', retired: true })
    expect(h.lines.at(-1)).toBe(`account ${out.id} retired`)
    expect((await refused(() => h.service.remove(out.id))).status).toBe(404)
    // the nickname is free again
    await h.service.add(addBody({}, { appKey: 'ANOTHER-KEY-123456' }))
  })

  test('an account with no records is deleted as before', async () => {
    const h = makeHarness()
    const out = await h.service.add(addBody())
    await h.service.test(out.id)
    h.broker.calls.length = 0
    await h.service.remove(out.id)
    expect(h.repo.rows.has(out.id)).toBe(false)
    expect(h.broker.calls.at(-1)).toBe('close')
    expect(h.lines.at(-1)).toBe(`account ${out.id} removed`)
  })
})
