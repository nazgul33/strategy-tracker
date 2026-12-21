import { beforeAll, expect, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { describeIf } from './db-gate'
import { applyMigrations, getDb } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import { MrNameTakenError } from '../src/domain/repo-types'
import { VrNameTakenError } from '../src/domain/vr/repo-types'
import { IbNameTakenError } from '../src/domain/ib/repo-types'
import { defaultIbSettings } from '@st/strategies/infinite-buying'

describeIf('db integration: an account run is written with its broker link', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  let accountId: number
  const u = `${process.pid}${Date.now()}`
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    accountId = await repos.brokerAccountRepo.insert({
      nickname: `rb-${u}`, platform: 'meritz', accountLast4: '7801', secretsEnc: 'x', settings: { fields: {}, secretKeys: [] },
    })
  })

  const mr = (name: string, brokerAccountId?: number) => repos.runRepo.create({
    strategyKey: 'mean-reversion', ticker: 'TQQQ', name, poolCents: 100_000, costPpm: 0, ...(brokerAccountId === undefined ? {} : { brokerAccountId }),
  })
  const vr = (name: string, brokerAccountId?: number) => repos.vrRunRepo.create({
    ticker: 'SOXL', name, costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS,
    ...(brokerAccountId === undefined ? {} : { brokerAccountId }),
  })
  const ib = (name: string, brokerAccountId?: number) => repos.ibRunRepo.create({
    ...defaultIbSettings('SOXL', 200_000), ticker: 'SOXL', name, costPpm: 700, startDate: '2026-11-01', ...(brokerAccountId === undefined ? {} : { brokerAccountId }),
  })

  test('a run and its broker link are written together', async () => {
    for (const [kind, create] of [['mr', mr], ['vr', vr], ['ib', ib]] as const) {
      const id = await create(`${kind}-link-${u}`, accountId)
      expect(await repos.runBrokerRepo.get(id)).toMatchObject({ accountId, level: 'manual' })
      const plain = await create(`${kind}-plain-${u}`)
      expect(await repos.runBrokerRepo.get(plain)).toBeNull()
    }
    expect((await repos.runBrokerRepo.runsOnAccount(accountId)).map((r) => r.name).sort()).toEqual(['ib-link-' + u, 'mr-link-' + u, 'vr-link-' + u])
  })

  test('a duplicate name writes no link', async () => {
    const errors = { mr: MrNameTakenError, vr: VrNameTakenError, ib: IbNameTakenError }
    for (const [kind, create] of [['mr', mr], ['vr', vr], ['ib', ib]] as const) {
      await create(`dup-${kind}-${u}`, accountId)
      const before = (await repos.runBrokerRepo.runsOnAccount(accountId)).length
      await expect(create(`dup-${kind}-${u}`, accountId)).rejects.toBeInstanceOf(errors[kind])
      expect((await repos.runBrokerRepo.runsOnAccount(accountId)).length).toBe(before)
    }
  })
})
