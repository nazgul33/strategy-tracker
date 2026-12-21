import {
  NICKNAME_UNIQUE, type BrokerAccountPatch, type BrokerAccountRepo, type BrokerAccountRow, type BrokerSymbolRepo,
  type NewBrokerAccount,
} from '../src/domain/broker/repo-types'

export interface BrokerRepoFake extends BrokerAccountRepo {
  /** The stored rows, for a test to read or to overwrite a field. */
  rows: Map<number, BrokerAccountRow>
}

/** An in-memory `BrokerAccountRepo`; a taken nickname throws the driver's duplicate-key error. */
export function makeBrokerRepoFake(now: () => number = Date.now): BrokerRepoFake {
  const rows = new Map<number, BrokerAccountRow>()
  const retired = new Set<number>()
  const tokens = new Map<number, { tokenEnc: string; expiresAt: number }>()
  let nextId = 1
  const taken = (nickname: string, except: number | null): boolean =>
    [...rows.values()].some((r) => r.nickname === nickname && r.id !== except && !retired.has(r.id))
  const dup = (): Error => Object.assign(new Error('dup ' + NICKNAME_UNIQUE), { code: 'ER_DUP_ENTRY' })

  return {
    rows,
    async list() { return [...rows.values()].filter((r) => !retired.has(r.id)).sort((a, b) => a.id - b.id) },
    async get(id) { return retired.has(id) ? null : rows.get(id) ?? null },
    async insert(row: NewBrokerAccount) {
      if (taken(row.nickname, null)) throw dup()
      const id = nextId++
      const at = now()
      rows.set(id, { ...row, id, lastCheck: null, lastCheckAt: null, createdAt: at, updatedAt: at })
      return id
    },
    async update(id, patch: BrokerAccountPatch) {
      const row = rows.get(id)
      if (!row) return false
      if (patch.nickname !== undefined && taken(patch.nickname, id)) throw dup()
      const next = { ...row, updatedAt: now() }
      if (patch.nickname !== undefined) next.nickname = patch.nickname
      if (patch.accountLast4 !== undefined) next.accountLast4 = patch.accountLast4
      if (patch.secretsEnc !== undefined) next.secretsEnc = patch.secretsEnc
      if (patch.settings !== undefined) next.settings = patch.settings
      if (patch.clearToken === true) tokens.delete(id)
      if (patch.clearCheck === true) { next.lastCheck = null; next.lastCheckAt = null }
      rows.set(id, next)
      return true
    },
    async remove(id) { tokens.delete(id); return rows.delete(id) },
    async getToken(id) { return tokens.get(id) ?? null },
    async putToken(id, tokenEnc, expiresAt) { tokens.set(id, { tokenEnc, expiresAt }) },
    async clearToken(id) { tokens.delete(id) },
    async retire(id) {
      const row = rows.get(id)
      if (!row || retired.has(id)) return false
      retired.add(id)
      tokens.delete(id)
      rows.set(id, { ...row, secretsEnc: '', settings: { fields: {}, secretKeys: [] }, lastCheck: null, lastCheckAt: null, updatedAt: now() })
      return true
    },
    async labelOf(id) {
      const row = rows.get(id)
      return row ? { nickname: row.nickname, platform: row.platform, accountLast4: row.accountLast4, retired: retired.has(id) } : null
    },
    async putCheck(id, check) {
      const row = rows.get(id)
      if (!row) return null
      const at = now()
      rows.set(id, { ...row, lastCheck: JSON.parse(JSON.stringify(check)), lastCheckAt: at })
      return at
    },
  }
}

/** An in-memory `BrokerSymbolRepo`. */
export function makeSymbolRepoFake(now: () => number = Date.now): BrokerSymbolRepo {
  const rows = new Map<string, { orderExchange: string; priceExchange: string; resolvedAt: number }>()
  return {
    async get(platform, ticker) { return rows.get(`${platform}:${ticker}`) ?? null },
    async put(platform, ref) {
      rows.set(`${platform}:${ref.ticker}`, { orderExchange: ref.orderExchange, priceExchange: ref.priceExchange, resolvedAt: now() })
    },
  }
}
