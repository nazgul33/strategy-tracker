import type { ISODate } from '@st/core'
import { DEFAULT_VR_SETTINGS, type VrFormula, type VrSettings } from '@st/strategies/value-rebalancing'
import type { RunStatus } from '../repo-types'
import { INT32_MAX } from '../int32'
import { isValidCostPpm } from '../ppm'
import { closeThroughAnswers } from '../run-split-prefill'
import { withRunLock } from '../run-lock'
import { openSplitDto, type OpenSplitDto, type OpenSplitRepos } from '../split-open'
import type { NewVrRun, VrRepos, VrRunRepo, VrRunRow } from './repo-types'
import { requireOpenVrRun } from './closed'
import { vrPauseRun } from './split-read'
import { buildVrDetail, buildVrSummary, type VrRunDetail, type VrRunSummary } from './view'

export class VrBadInput extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`)
  }
}

const MAX_NAME = 128
const MAX_TICKER = 16

function intIn(field: string, v: unknown, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new VrBadInput(field)
  return v as number
}

const present = (v: unknown) => v !== undefined

/** Create applies defaults for absent fields; with `withDefaults` false (and no `base`) every one of the five is required. */
export function parseVrSettings(body: any, withDefaults: boolean, base?: VrSettings): VrSettings {
  const fallback = base ?? (withDefaults ? DEFAULT_VR_SETTINGS : null)
  const pick = (k: keyof VrSettings) => (present(body?.[k]) || fallback === null ? body?.[k] : fallback[k])
  const g = intIn('g', pick('g'), 1, 1000)
  const formula = pick('formula')
  if (formula !== 'basic' && formula !== 'skill') throw new VrBadInput('formula')
  return {
    g,
    formula: formula as VrFormula,
    bandPpm: intIn('bandPpm', pick('bandPpm'), 1, 999_999),
    spendLimitPpm: intIn('spendLimitPpm', pick('spendLimitPpm'), 0, 1_000_000),
    cycleDepositCents: intIn('cycleDepositCents', pick('cycleDepositCents'), -INT32_MAX, INT32_MAX),
  }
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

export function parseVrCreate(body: any, defaultCostPpm: number, today: ISODate): NewVrRun {
  if (!nonEmpty(body?.name) || body.name.length > MAX_NAME) throw new VrBadInput('name')
  if (!nonEmpty(body?.ticker)) throw new VrBadInput('ticker')
  const ticker = body.ticker.trim().toUpperCase()
  if (ticker.length > MAX_TICKER) throw new VrBadInput('ticker')
  const cashCents = intIn('cashCents', body?.cashCents, 1, INT32_MAX)
  const initialStockCents = present(body?.initialStockCents) ? intIn('initialStockCents', body.initialStockCents, 1, cashCents) : Math.floor(cashCents / 2)
  const settings = parseVrSettings(body, true)
  const costPpm = present(body?.costPpm) ? body.costPpm : defaultCostPpm
  if (!isValidCostPpm(costPpm)) throw new VrBadInput('costPpm')
  return { ...settings, ticker, name: body.name, costPpm, initialVCents: initialStockCents, openingCashCents: cashCents, openedOn: today }
}

export function createVrRun(repo: Pick<VrRunRepo, 'create'>, input: NewVrRun): Promise<number> {
  return repo.create(input)
}

export async function setVrStatus(
  repo: Pick<VrRunRepo, 'get' | 'updateStatus'>, id: number, status: RunStatus, transitions: Record<RunStatus, RunStatus[]>,
): Promise<'ok' | 'not-found' | 'invalid-transition'> {
  return withRunLock(id, async () => {
    const run = await repo.get(id)
    if (!run) return 'not-found'
    if (!(transitions[run.status] ?? []).includes(status)) return 'invalid-transition'
    await repo.updateStatus(id, status)
    return 'ok'
  })
}

const VR_KEYS: (keyof VrSettings)[] = ['g', 'formula', 'bandPpm', 'spendLimitPpm', 'cycleDepositCents']

/**
 * A settings update that names only what changes: under the run lock the body is merged over the stored run, so a field the body leaves out
 * keeps its stored value. A body carrying none of the five is VrBadInput('settings'). False when the run does not exist.
 */
export function patchVrSettings(repo: Pick<VrRunRepo, 'get' | 'updateSettings'>, id: number, body: unknown): Promise<boolean> {
  return withRunLock(id, async () => {
    const run = await repo.get(id)
    if (!run) return false
    requireOpenVrRun(run)
    if (!VR_KEYS.some((k) => present((body as any)?.[k]))) throw new VrBadInput('settings')
    const stored = { g: run.g, formula: run.formula, bandPpm: run.bandPpm, spendLimitPpm: run.spendLimitPpm, cycleDepositCents: run.cycleDepositCents }
    await repo.updateSettings(id, parseVrSettings(body, false, stored))
    return true
  })
}

export interface VrReadDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrCycleRepo' | 'vrFillRepo' | 'vrCashRepo' | 'vrPendingRepo'> & OpenSplitRepos & {
    priceHistoryRepo: { latestClose(ticker: string): Promise<{ tradeDate: ISODate; close: bigint } | null> }
  }
  today: ISODate
}

async function loadParts(run: VrRunRow, deps: VrReadDeps) {
  const r = deps.repos
  const [fills, moves, cycle, latest, pendingCount, answers, splits] = await Promise.all([
    r.vrFillRepo.listForRun(run.id), r.vrCashRepo.listForRun(run.id), r.vrCycleRepo.latest(run.id), r.priceHistoryRepo.latestClose(run.ticker),
    r.vrPendingRepo.countPending(run.id), r.runSplitRepo.listForRun(run.id), r.priceSplitRepo.listForTicker(run.ticker),
  ])
  // The stored close is read through the run's answers until the provider records the split (C9).
  const lastClose = latest === null ? null : { date: latest.tradeDate, close: closeThroughAnswers({ date: latest.tradeDate, close: latest.close }, answers, splits, deps.today) }
  return { run, fills, moves, cycle, lastClose, pendingCount, answers }
}

/** `read` once per first argument; the others are the same on every call of one list. */
function oncePer<A extends unknown[], R>(read: (key: string, ...rest: A) => R): (key: string, ...rest: A) => R {
  const reads = new Map<string, R>()
  return (key, ...rest) => {
    let found = reads.get(key)
    if (found === undefined) reads.set(key, (found = read(key, ...rest)))
    return found
  }
}

/** The split the run is stopped for, also when he paused the run himself; null for a closed run. */
const splitOf = (run: VrRunRow, deps: VrReadDeps): Promise<OpenSplitDto | null> => (
  run.status === 'closed' ? Promise.resolve(null) : openSplitDto(deps.repos, vrPauseRun(run), deps.today)
)

export async function loadVrDetail(run: VrRunRow, deps: VrReadDeps): Promise<VrRunDetail & { splitHold: OpenSplitDto | null }> {
  return { ...buildVrDetail({ ...(await loadParts(run, deps)), today: deps.today }), splitHold: await splitOf(run, deps) }
}

/** Each summary names the run's open split (`splitHold`), or null. */
export async function loadVrSummaries(deps: VrReadDeps): Promise<(VrRunSummary & { splitHold: OpenSplitDto | null })[]> {
  const runs = await deps.repos.vrRunRepo.list()
  // The closes are read once per ticker however many runs share it: the newest one, and the days the open split's price check reads.
  const history = deps.repos.priceHistoryRepo
  const priceHistoryRepo = {
    latestClose: oncePer((t: string) => history.latestClose(t)),
    listForTicker: oncePer((t: string, from?: string) => history.listForTicker(t, from)),
  }
  const once: VrReadDeps = { ...deps, repos: { ...deps.repos, priceHistoryRepo } }
  return Promise.all(runs.map(async (run) => ({ ...buildVrSummary(await loadParts(run, once)), splitHold: await splitOf(run, once) })))
}
