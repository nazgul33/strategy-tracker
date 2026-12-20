import { MERITZ_INFO } from './meritz/info'
import type { Platform, PlatformId, PlatformInfo } from './types'

export const MPOP_INFO: PlatformInfo = {
  id: 'mpop',
  markets: ['us'],
  credentials: [],
  orders: null,
  fills: ['screenshot'],
  livePrices: false,
}

export const mpopPlatform: Platform = { info: MPOP_INFO }

export function isPlatformId(v: unknown): v is PlatformId {
  return v === 'meritz' || v === 'mpop'
}

export interface Registry {
  get(id: string): Platform | null
  list(): readonly Platform[]
  withOrders(): readonly Platform[]
}

export function makeRegistry(platforms: readonly Platform[]): Registry {
  const byId = new Map<string, Platform>()
  for (const p of platforms) {
    if (byId.has(p.info.id)) throw new Error(`duplicate platform ${p.info.id}`)
    byId.set(p.info.id, p)
  }
  const list = [...platforms]
  return {
    get: (id) => byId.get(id) ?? null,
    list: () => list,
    withOrders: () => list.filter((p) => p.info.orders !== null),
  }
}

export function defaultRegistry(): Registry {
  return makeRegistry([{ info: MERITZ_INFO }, mpopPlatform])
}
