import { BrokerError } from '../errors'
import type { AccountSecrets, PlatformDeps } from '../types'
import { codeOf, describeBody, makeMasker, maskedMessage, queryString, request, type Answer } from './http'
import { MERITZ_BASE_URL, MERITZ_PACE_MS } from './info'
import { makeTokenKeeper } from './token'

export interface MeritzBody { rsp_cd: string; rsp_msg?: string; rsp_sub_msg?: string; tr_cont?: string; tr_cont_key?: string; data?: unknown }
export interface MeritzClient {
  get(path: string, query: Record<string, string>): Promise<MeritzBody>
  pages(path: string, query: Record<string, string>): Promise<MeritzBody[]>
  log(line: string): void
  /** The token held now (or a fresh one), and a renewed one, for the live stream. */
  token(): Promise<string>
  renew(): Promise<string>
  /** Masks the app key, the app secret, the token held and the account number. */
  mask(text: string): string
}

const PAGE_CAP = 50
/** The codes of a good answer: none, `0000`, more (`5762`), done (`5766`) and nothing found (`5820`, `5822`). */
export const MERITZ_OK_CODES: ReadonlySet<string> = new Set(['', '0000', '5762', '5766', '5820', '5822'])
const LAST_PAGE_CODES = new Set(['5766', '5820', '5822'])
const REVOKED = 'EGW00121'

export function makeMeritzClient(secrets: AccountSecrets, deps: PlatformDeps, baseUrl: string = MERITZ_BASE_URL): MeritzClient {
  let lastAt: number | null = null
  // Every request, the token request included, waits its turn: the slot is taken before the sleep, so callers cannot overlap.
  const paced = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const now = deps.now()
    const at = lastAt === null ? now : Math.max(now, lastAt + MERITZ_PACE_MS)
    lastAt = at
    if (at > now) await deps.sleep(at - now)
    return deps.fetch(input, init)
  }) as unknown as typeof fetch

  const keeper = makeTokenKeeper(secrets, { ...deps, fetch: paced }, baseUrl)
  const mask = makeMasker(secrets, () => keeper.current())
  const log = (line: string) => deps.log(mask(line))

  async function once(path: string, query: Record<string, string>, token: string): Promise<Answer> {
    const qs = queryString(query)
    const headers = { authorization: `Bearer ${token}`, mac_address: secrets.credentials.macAddress ?? '' }
    const answer = await request(paced, mask, `${baseUrl}${path}${qs ? `?${qs}` : ''}`, { method: 'GET', headers })
    if (!answer.body) throw new BrokerError('unreachable', `http-${answer.status}`, maskedMessage(mask, `Meritz answered GET ${path} with a body that is not JSON (HTTP ${answer.status})`))
    return answer
  }

  const revoked = (a: Answer) => !a.ok && codeOf(a.body?.rsp_cd) === REVOKED

  function accept(path: string, answer: Answer): MeritzBody {
    const body = answer.body as Record<string, unknown>
    const code = codeOf(body.rsp_cd)
    if (!answer.ok) {
      throw new BrokerError('refused', code || `http-${answer.status}`, maskedMessage(mask, `Meritz refused GET ${path}: ${describeBody(body) || `HTTP ${answer.status}`}`))
    }
    // A 2xx answer with rows stays a success whatever its code (Meritz mixes NUL bytes into a good one); one without rows must carry a good code.
    if (!Array.isArray(body.data) && !MERITZ_OK_CODES.has(code)) {
      throw new BrokerError('refused', code, maskedMessage(mask, `Meritz refused GET ${path}: ${describeBody(body)}`))
    }
    return { ...body, rsp_cd: code } as unknown as MeritzBody
  }

  async function get(path: string, query: Record<string, string>): Promise<MeritzBody> {
    const token = await keeper.token()
    const first = await once(path, query, token)
    if (!revoked(first)) return accept(path, first)
    const renewed = await keeper.renew()
    // The refused token again, not yet ended by the local clock: Meritz has no new one to give.
    if (renewed === token) throw new BrokerError('unreachable', 'token-not-ready', maskedMessage(mask, `Meritz handed back the token it refused on GET ${path}; a new one is not ready yet`))
    const second = await once(path, query, renewed)
    if (revoked(second)) throw new BrokerError('login', REVOKED, maskedMessage(mask, `Meritz refused a fresh token on GET ${path}: ${describeBody(second.body)}`))
    return accept(path, second)
  }

  async function pages(path: string, query: Record<string, string>): Promise<MeritzBody[]> {
    const out: MeritzBody[] = []
    const seen = new Set<string>()
    let next = query
    for (let n = 1; ; n++) {
      if (n > PAGE_CAP) throw new BrokerError('parse', 'paging-cap', `GET ${path} went past ${PAGE_CAP} pages`)
      const body = await get(path, next)
      out.push(body)
      log(`GET ${path} page ${n} rsp_cd ${body.rsp_cd}${Array.isArray(body.data) ? ` rows ${body.data.length}` : ''}`)
      if (LAST_PAGE_CODES.has(body.rsp_cd)) return out
      if (body.rsp_cd !== '5762' && body.tr_cont !== '1') return out
      const key = body.tr_cont_key
      if (typeof key !== 'string' || !/\S/.test(key)) {
        log('paging stopped: more signalled without a key')
        return out
      }
      if (seen.has(key)) throw new BrokerError('parse', 'paging-repeat', `GET ${path} repeated a paging key`)
      seen.add(key)
      next = { ...query, tr_cont: '1', tr_cont_key: key }
    }
  }

  return { get, pages, log, token: () => keeper.token(), renew: () => keeper.renew(), mask }
}
