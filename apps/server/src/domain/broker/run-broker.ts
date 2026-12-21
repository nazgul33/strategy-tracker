import { BrokerError, type Registry } from '@st/brokers'
import type { BrokerSessions } from '../../wire/broker/sessions'
import type { BrokerAccountRepo, BrokerSymbolRepo } from './repo-types'
import { resolveCached } from './symbols'

/** A refusal of a run create that names a broker account: the status and the error code the route answers. */
export class RunBrokerRefusal extends Error {
  constructor(readonly status: 400 | 404 | 422 | 502 | 503, readonly code: string) {
    super(code)
    this.name = 'RunBrokerRefusal'
  }
}

const MAX_ID = 2 ** 31 - 1

/** The body's `brokerAccountId`; undefined when the key is absent (an mPOP run); anything but a positive integer is refused. */
export function brokerAccountIdOf(body: unknown): number | undefined {
  const given = typeof body === 'object' && body !== null ? (body as { brokerAccountId?: unknown }).brokerAccountId : undefined
  if (given === undefined) return undefined
  if (typeof given !== 'number' || !Number.isInteger(given) || given < 1 || given > MAX_ID) throw new RunBrokerRefusal(400, 'invalid brokerAccountId')
  return given
}

export interface RunBrokerCreate {
  /** Refuses with a `RunBrokerRefusal` or answers nothing; a ticker the platform resolves is cached. */
  check(accountId: number, ticker: string): Promise<void>
}

export function makeRunBrokerCreate(deps: {
  accountRepo: Pick<BrokerAccountRepo, 'list'>; symbolRepo: BrokerSymbolRepo; sessions: BrokerSessions; registry: Registry; log: (line: string) => void
}): RunBrokerCreate {
  return {
    async check(accountId, ticker) {
      const account = (await deps.accountRepo.list()).find((a) => a.id === accountId)
      if (!account) throw new RunBrokerRefusal(404, 'broker-account-unknown')
      if (!deps.registry.get(account.platform)?.open) throw new RunBrokerRefusal(503, 'broker-off')
      let ref
      try {
        const session = await deps.sessions.session(account)
        ref = await resolveCached({ symbolRepo: deps.symbolRepo, platform: account.platform, session }, ticker)
      } catch (e) {
        // unreadable secrets and a broker failure (login, network, refusal, parse) read as an account that cannot be reached; any other error is a bug
        const kind = e instanceof BrokerError ? e.kind : e instanceof Error && e.name === 'SecretsUnreadable' ? 'secrets-unreadable' : null
        if (kind === null) throw e
        deps.log(`run create: broker check failed: ${kind}`)
        throw new RunBrokerRefusal(502, 'broker-unreachable')
      }
      if (!ref) throw new RunBrokerRefusal(422, 'broker-ticker-unknown')
    },
  }
}

/** The account id a create names, checked: undefined for an mPOP run. No service (no secret key) refuses an account run with 503 `broker-off`. */
export async function prepareBroker(runBroker: RunBrokerCreate | undefined, body: unknown, ticker: string): Promise<number | undefined> {
  const accountId = brokerAccountIdOf(body)
  if (accountId === undefined) return undefined
  if (!runBroker) throw new RunBrokerRefusal(503, 'broker-off')
  await runBroker.check(accountId, ticker)
  return accountId
}
