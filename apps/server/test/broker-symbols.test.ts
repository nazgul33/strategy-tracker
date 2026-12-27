import { describe, expect, test } from 'bun:test'
import type { SymbolRef } from '@st/brokers'
import { resolveCached } from '../src/domain/broker/symbols'
import { makeSymbolRepoFake } from './broker-fakes'

const TQQQ: SymbolRef = { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' }

function setup() {
  const symbolRepo = makeSymbolRepoFake()
  const calls: string[] = []
  const session = { resolve: async (t: string) => { calls.push(t); return t === 'TQQQ' ? TQQQ : null } }
  return { symbolRepo, calls, deps: { symbolRepo, platform: 'meritz', session } }
}

describe('resolveCached', () => {
  test('a cached ticker is not resolved again, a lowercase or padded one being resolved and cached upper-case', async () => {
    const { symbolRepo, calls, deps } = setup()
    for (const ticker of ['tqqq', 'TQQQ', ' tqqq ', 'Tqqq']) expect(await resolveCached(deps, ticker)).toEqual(TQQQ)
    expect(calls).toEqual(['TQQQ'])
    expect(await symbolRepo.get('meritz', 'TQQQ')).not.toBeNull()
  })

  test('a miss is not cached', async () => {
    const { symbolRepo, calls, deps } = setup()
    expect(await resolveCached(deps, 'ZZZZ')).toBeNull()
    expect(await resolveCached(deps, 'ZZZZ')).toBeNull()
    expect(calls).toEqual(['ZZZZ', 'ZZZZ'])
    expect(await symbolRepo.get('meritz', 'ZZZZ')).toBeNull()
  })

  test('the cache is per platform', async () => {
    const { symbolRepo, calls, deps } = setup()
    await resolveCached(deps, 'TQQQ')
    await resolveCached({ ...deps, platform: 'other' }, 'TQQQ')
    expect(calls).toEqual(['TQQQ', 'TQQQ'])
    expect(await symbolRepo.get('other', 'TQQQ')).not.toBeNull()
  })
})
