import { maskSecrets, type PlatformInfo, type Registry, type WebSocketCtor } from '@st/brokers'
import { isDuplicateKey } from '../../db/duplicate-key'
import { parseAccountInput, type InputRefusal } from '../../domain/broker/account-input'
import { toCheckWire, type CheckWire } from '../../domain/broker/check-wire'
import { NICKNAME_UNIQUE, type BrokerAccountPatch, type BrokerAccountRepo, type BrokerAccountRow } from '../../domain/broker/repo-types'
import {
  BrokerAccountError, toAccountWire, type AccountsListWire, type AccountWire,
} from './accounts-wire'
import { openAccount, openSealed, sealAccount, type SealedSecrets } from './accounts-seal'
import type { SecretBox } from './secret-box'
import { makeBrokerSessions, SecretsUnreadable, type BrokerSessions } from './sessions'

export { BrokerAccountError } from './accounts-wire'
export type { AccountsListWire, AccountWire, PlatformWire } from './accounts-wire'

export interface BrokerAccountsDeps {
  repo: BrokerAccountRepo; registry: Registry; box: SecretBox | null
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; log: (line: string) => void
  /** The runs that are not closed and name the account. */
  runsUsing: (accountId: number) => Promise<{ id: number; name: string }[]>
  /** Any run or order row names the account: it is then retired instead of deleted. */
  hasRecords: (accountId: number) => Promise<boolean>
  WebSocket?: WebSocketCtor
  /** Told in the same turn as an edit or a removal drops the account's session; the live connections open a new one. */
  sessionDropped?: (accountId: number) => void
}

export interface BrokerAccounts {
  readonly storable: boolean
  /** The account sessions; null without a key. */
  readonly sessions: BrokerSessions | null
  list(): Promise<AccountsListWire>
  add(body: unknown): Promise<AccountWire>
  edit(id: number, body: unknown): Promise<AccountWire>
  remove(id: number): Promise<void>
  test(id: number): Promise<{ check: CheckWire; checkedAt: string }>
}

const DETAIL_MAX = 300
const has = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key)
const last4 = (accountNumber: string): string => accountNumber.slice(-4)
const refusal = (r: InputRefusal): BrokerAccountError => new BrokerAccountError(400, r.error, 'field' in r ? { field: r.field } : {})
const notFound = (): BrokerAccountError => new BrokerAccountError(404, 'not-found')

export function makeBrokerAccounts(deps: BrokerAccountsDeps): BrokerAccounts {
  const { repo, registry, box, log } = deps
  const sessions = box ? makeBrokerSessions({ ...deps, box }) : null

  const needBox = (): SecretBox => {
    if (!box) throw new BrokerAccountError(409, 'broker-key-missing')
    return box
  }
  const need = async (id: number): Promise<BrokerAccountRow> => (await repo.get(id)) ?? Promise.reject(notFound())
  const infoOf = (row: BrokerAccountRow): PlatformInfo => {
    const info = registry.get(row.platform)?.info
    if (!info || info.orders === null) throw new BrokerAccountError(400, 'invalid-platform')
    return info
  }

  /** No await between the drop and the call: nothing can open a session of the old row between them. */
  const dropSession = async (id: number): Promise<void> => {
    const dropping = sessions?.drop(id)
    deps.sessionDropped?.(id)
    await dropping
  }

  /** A `unique` field may not repeat on another account of the platform; a row that cannot be opened is skipped. */
  const assertUnique = async (b: SecretBox, info: PlatformInfo, given: Record<string, string>, exceptId: number | null): Promise<void> => {
    const fields = info.credentials.filter((f) => f.unique && has(given, f.key))
    if (fields.length === 0) return
    for (const other of await repo.list()) {
      if (other.platform !== info.id || other.id === exceptId) continue
      let sealed: SealedSecrets | null = null
      for (const f of fields) {
        let held: string | undefined
        if (!f.secret) held = other.settings.fields[f.key]
        else {
          try {
            sealed ??= await openSealed(b, other)
          } catch {
            log(`account ${other.id} skipped in the ${f.key} comparison: secrets unreadable`)
            continue
          }
          held = sealed.credentials[f.key]
        }
        if (held !== undefined && held === given[f.key]) throw new BrokerAccountError(409, 'credential-taken', { field: f.key })
      }
    }
  }

  const split = (info: PlatformInfo, given: Record<string, string>) => ({
    secrets: Object.fromEntries(Object.entries(given).filter(([k]) => info.credentials.find((f) => f.key === k)?.secret)),
    fields: Object.fromEntries(Object.entries(given).filter(([k]) => !info.credentials.find((f) => f.key === k)?.secret)),
  })

  const wireOf = async (id: number): Promise<AccountWire> => toAccountWire(await need(id))

  const add = async (body: unknown): Promise<AccountWire> => {
    const b = needBox()
    const input = parseAccountInput(body, { mode: 'add', platforms: registry.withOrders().map((p) => p.info) })
    if ('error' in input) throw refusal(input)
    const info = registry.get(input.platform!)!.info
    await assertUnique(b, info, input.credentials, null)
    const { secrets, fields } = split(info, input.credentials)
    let id: number
    try {
      id = await repo.insert({
        nickname: input.nickname!, platform: info.id, accountLast4: last4(input.accountNumber!),
        secretsEnc: await sealAccount(b, { accountNumber: input.accountNumber!, credentials: secrets }),
        settings: { fields, secretKeys: Object.keys(secrets) },
      })
    } catch (e) {
      if (isDuplicateKey(e, NICKNAME_UNIQUE)) throw new BrokerAccountError(409, 'nickname-taken')
      throw e
    }
    log(`account ${id} added`)
    return wireOf(id)
  }

  const edit = async (id: number, body: unknown): Promise<AccountWire> => {
    const b = needBox()
    const row = await need(id)
    const info = infoOf(row)
    const input = parseAccountInput(body, { mode: 'edit', info })
    if ('error' in input) throw refusal(input)
    await assertUnique(b, info, input.credentials, id)
    const { secrets: newSecrets, fields: newFields } = split(info, input.credentials)
    const patch: BrokerAccountPatch = {}
    if (input.nickname !== undefined) patch.nickname = input.nickname

    let secretKeys = row.settings.secretKeys
    if (input.accountNumber !== undefined || Object.keys(newSecrets).length > 0) {
      const complete = input.accountNumber !== undefined && info.credentials.every((f) => !f.secret || has(newSecrets, f.key))
      let old: SealedSecrets | null = null
      if (!complete) {
        try {
          old = await openSealed(b, row)
        } catch {
          throw new BrokerAccountError(409, 'secrets-unreadable')
        }
      }
      const accountNumber = input.accountNumber ?? old!.accountNumber
      const credentials = { ...old?.credentials, ...newSecrets }
      const changedSecret = old === null || Object.entries(newSecrets).some(([k, v]) => old.credentials[k] !== v)
      if (changedSecret) { patch.clearToken = true; patch.clearCheck = true }
      if (old === null || accountNumber !== old.accountNumber) patch.clearCheck = true
      patch.secretsEnc = await sealAccount(b, { accountNumber, credentials })
      patch.accountLast4 = last4(accountNumber)
      secretKeys = Object.keys(credentials)
    }
    if (Object.entries(newFields).some(([k, v]) => row.settings.fields[k] !== v)) { patch.clearToken = true; patch.clearCheck = true }
    patch.settings = { fields: { ...row.settings.fields, ...newFields }, secretKeys }

    try {
      if (!(await repo.update(id, patch))) throw notFound()
    } catch (e) {
      if (isDuplicateKey(e, NICKNAME_UNIQUE)) throw new BrokerAccountError(409, 'nickname-taken')
      throw e
    }
    await dropSession(id)
    log(`account ${id} edited`)
    return wireOf(id)
  }

  const remove = async (id: number): Promise<void> => {
    await need(id)
    const runs = await deps.runsUsing(id)
    if (runs.length > 0) throw new BrokerAccountError(409, 'account-in-use', { runs })
    // An account with history is kept, retired (its secrets wiped); one without is deleted.
    const retire = await deps.hasRecords(id)
    if (!(await (retire ? repo.retire(id) : repo.remove(id)))) throw notFound()
    await dropSession(id)
    log(`account ${id} ${retire ? 'retired' : 'removed'}`)
  }

  /** What a message of this account must never carry: the number (shown only as `****<last4>`), the credentials and the token. */
  const secretsOf = async (b: SecretBox, row: BrokerAccountRow): Promise<{ accountNumber: string | null; others: string[] }> => {
    let accountNumber: string | null = null
    const others: string[] = []
    try {
      const a = await openAccount(b, row)
      accountNumber = a.accountNumber
      others.push(...Object.values(a.credentials))
    } catch { /* nothing to mask */ }
    try {
      const t = await repo.getToken(row.id)
      if (t) others.push(await b.open(t.tokenEnc, 'broker-token'))
    } catch { /* nothing to mask */ }
    return { accountNumber, others }
  }

  const maskMessage = async (b: SecretBox, row: BrokerAccountRow, message: string): Promise<string> => {
    const { accountNumber, others } = await secretsOf(b, row)
    const shown = accountNumber && accountNumber.length > 4 ? `****${last4(accountNumber)}` : '****'
    return maskSecrets(accountNumber ? message.split(accountNumber).join(shown) : message, others)
  }

  const run = async (b: SecretBox, row: BrokerAccountRow): Promise<CheckWire> => {
    try {
      return toCheckWire(await (await sessions!.session(row)).check())
    } catch (e) {
      if (e instanceof SecretsUnreadable) return { ok: false, reason: 'secrets-unreadable', code: 'secrets', detail: '' }
      const message = e instanceof Error ? e.message : 'check failed'
      return { ok: false, reason: 'unexpected', code: 'error', detail: (await maskMessage(b, row, message)).slice(0, DETAIL_MAX) }
    }
  }

  const test = async (id: number): Promise<{ check: CheckWire; checkedAt: string }> => {
    const b = needBox()
    const row = await need(id)
    const check = await run(b, row)
    const at = await repo.putCheck(id, check)
    if (at === null) throw notFound()
    log(`account ${id} tested ${check.ok ? 'ok' : check.reason}`)
    return { check, checkedAt: new Date(at).toISOString() }
  }

  const list = async (): Promise<AccountsListWire> => ({
    storable: box !== null,
    platforms: registry.withOrders().map((p) => ({ id: p.info.id, credentials: [...p.info.credentials] })),
    accounts: (await repo.list()).map(toAccountWire),
  })

  return { storable: box !== null, sessions, list, add, edit, remove, test }
}
