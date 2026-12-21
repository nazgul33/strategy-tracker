import { makeRegistry, mpopPlatform, type Platform } from '@st/brokers'
import { fakePlatform, makeFakeBroker, type FakeBroker } from '@st/brokers/fake'
import { makeBrokerAccounts, type BrokerAccounts } from '../src/wire/broker/accounts'
import { makeSecretBox, type SecretBox } from '../src/wire/broker/secret-box'
import { makeBrokerRepoFake, type BrokerRepoFake } from './broker-fakes'

export const APP_KEY = 'APPKEY-1234567890'
export const APP_SECRET = 'APPSECRET-abcdefghij'
export const ACCOUNT_NUMBER = '12345678'
export const MAC = '00-11-22-33-44-55'
export const BOX = makeSecretBox(new Uint8Array(32).fill(5))
export const OTHER_BOX = makeSecretBox(new Uint8Array(32).fill(6))

export function addBody(over: Record<string, unknown> = {}, creds: Record<string, string> = {}) {
  return {
    nickname: 'Main US', platform: 'meritz', accountNumber: '12-3456 78',
    credentials: { appKey: APP_KEY, appSecret: APP_SECRET, macAddress: MAC, ...creds }, ...over,
  }
}

export interface Harness {
  broker: FakeBroker
  repo: BrokerRepoFake
  lines: string[]
  runs: { id: number; name: string }[]
  service: BrokerAccounts
  /** A second service over the same repository, with another box (or none) and another platform set. */
  another(box: SecretBox | null, platform?: Platform): BrokerAccounts
}

export function makeHarness(opts: { box?: SecretBox | null; platform?: (broker: FakeBroker) => Platform } = {}): Harness {
  const broker = makeFakeBroker({ usdOrderable: 1_234_567n, accountNumber: 'match' })
  let clock = 1_800_000_000_000
  const now = () => (clock += 1000)
  const repo = makeBrokerRepoFake(now)
  const lines: string[] = []
  const runs: { id: number; name: string }[] = []
  const build = (box: SecretBox | null, platform: Platform): BrokerAccounts =>
    makeBrokerAccounts({
      repo, registry: makeRegistry([platform, mpopPlatform]), box,
      fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch,
      now, sleep: async () => {}, log: (l) => { lines.push(l) }, runsUsing: async () => runs,
    })
  const first = (opts.platform ?? fakePlatform)(broker)
  return {
    broker, repo, lines, runs,
    service: build(opts.box === undefined ? BOX : opts.box, first),
    another: (box, platform = first) => build(box, platform),
  }
}
