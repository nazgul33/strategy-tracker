import type { ISODate } from '@st/core'
import { BrokerError } from '../errors'
import { MERITZ_INFO } from '../meritz/info'
import type {
  AccountCheck, AccountSecrets, Execution, Holding, NoticeHandlers, OrderRef, OrderState, Platform, PlatformDeps,
  PlatformInfo, PlatformSession, ReservationState, SymbolRef,
} from '../types'
import { openFakeStream, type FakeStream } from './fake-stream'

export interface FakeSeed {
  usdOrderable?: bigint; holdings?: Holding[]; orders?: OrderState[]; history?: OrderState[]
  executions?: Record<string, Execution[]>
  reservations?: ReservationState[]; symbols?: Record<string, SymbolRef>
  prices?: 'realtime' | 'delayed' | 'unknown'; accountNumber?: 'match' | 'mismatch' | 'unchecked'
  fail?: 'login' | 'unreachable' | null
}
export interface FakeBroker { seed: FakeSeed; calls: string[]; opened: AccountSecrets[]; streams: FakeStream[] }

export * from './fake-cues'
export * from './fake-stream'

const TOKEN_LIFE_MS = 604_800_000

export function makeFakeBroker(seed: FakeSeed = {}): FakeBroker {
  return { seed, calls: [], opened: [], streams: [] }
}

function openSession(broker: FakeBroker, deps: PlatformDeps): PlatformSession {
  let started = false
  const begin = async (call: string): Promise<void> => {
    broker.calls.push(call)
    if (started) return
    started = true
    if ((await deps.tokenStore.get()) === null) {
      await deps.tokenStore.put({ token: 'fake-token', expiresAt: deps.now() + TOKEN_LIFE_MS })
    }
  }
  const guard = async (call: string): Promise<FakeSeed> => {
    await begin(call)
    const { fail } = broker.seed
    if (fail) throw new BrokerError(fail, 'fake')
    return broker.seed
  }
  return {
    async check(): Promise<AccountCheck> {
      await begin('check')
      const s = broker.seed
      if (s.fail) return { ok: false, reason: s.fail, code: 'fake', detail: 'fake ' + s.fail }
      const held = new Set((s.holdings ?? []).filter((h) => h.shares > 0 || h.fraction).map((h) => h.ticker))
      return {
        ok: true, accountNumber: s.accountNumber ?? 'unchecked', usdOrderable: s.usdOrderable ?? 0n,
        holdings: held.size, prices: s.prices ?? 'realtime',
      }
    },
    async cash() { return { usdOrderable: (await guard('cash')).usdOrderable ?? 0n } },
    async holdings() { return [...((await guard('holdings')).holdings ?? [])] },
    async resolve(ticker: string) { return (await guard('resolve:' + ticker)).symbols?.[ticker] ?? null },
    async todayOrders() { return [...((await guard('todayOrders')).orders ?? [])] },
    async ordersBetween(from: ISODate, to: ISODate) {
      const s = await guard(`ordersBetween:${from}:${to}`)
      return (s.history ?? []).filter((o) => o.ref.orderDate >= from && o.ref.orderDate <= to)
    },
    async executions(ref: OrderRef) { return [...((await guard('executions:' + ref.orderNo)).executions?.[ref.orderNo] ?? [])] },
    async reservations(from: ISODate, to: ISODate) {
      const s = await guard(`reservations:${from}:${to}`)
      return (s.reservations ?? []).filter((r) => r.firstDay <= to && r.lastDay >= from)
    },
    async close() {
      broker.calls.push('close')
      for (const s of broker.streams) s.closed = true
    },
    ...(deps.WebSocket ? { notices: (h: NoticeHandlers) => openFakeStream(broker, h) } : {}),
  }
}

export function fakePlatform(broker: FakeBroker, info: PlatformInfo = MERITZ_INFO): Platform {
  return {
    info,
    open(account: AccountSecrets, deps: PlatformDeps) {
      broker.opened.push(account)
      return openSession(broker, deps)
    },
  }
}
