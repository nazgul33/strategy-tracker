import type { Lang } from '@st/telegram/i18n'
import { parseBarTickers } from '../domain/bar-tickers'
import type { SettingsRepo } from '../db/repos-settings'
import { resolveVisionTimeoutMs } from './deps'

export type SettingSource = 'settings' | 'env' | 'none'

export interface VisionNow {
  baseUrl: string | null
  baseUrlSource: SettingSource
  model: string | null
  modelSource: SettingSource
  apiKey: string | null
  apiKeySource: SettingSource
  timeoutMs: number
}

/** What `GET /api/settings` answers (less `defaultCostPpm`, which the route adds): the stored overrides, what is in effect and where it comes from. */
export interface SettingsView {
  visionBaseUrl: string
  visionModel: string
  digestLang: '' | Lang
  hasVisionApiKey: boolean
  visionTimeoutSec: number
  barTickers: string[]
  inEffect: {
    visionBaseUrl: { value: string | null; source: SettingSource }
    visionModel: { value: string | null; source: SettingSource }
    visionApiKey: { source: SettingSource }
    digestLang: { value: Lang; source: 'settings' | 'env' }
  }
}

export interface LiveSettings {
  /** The language in effect, from the cache (sync). */
  lang(): Lang
  /** Reads the settings table once, refreshes the cache and resolves the vision values by the one rule. */
  vision(): Promise<VisionNow>
  /** The environment's vision URL and model (cleaned like a stored one), null when unset: what applies once an override is cleared. */
  envVision(): { baseUrl: string | null; model: string | null }
  /** Re-reads the table into the cache; never throws (a failure is logged and the last cache stays). */
  refresh(): Promise<void>
  snapshot(): SettingsView
}

export interface LiveSettingsEnv {
  visionBaseUrl?: string
  visionModel?: string
  visionApiKey?: string
  digestLang: Lang
}

/** The one rule: a stored value that is not empty after trim wins, else the environment's, else none. `norm` cleans either one. */
function pick(stored: string | undefined, env: string | undefined, norm: (v: string) => string): { value: string | null; source: SettingSource } {
  const s = norm((stored ?? '').trim())
  if (s !== '') return { value: s, source: 'settings' }
  const e = norm((env ?? '').trim())
  if (e !== '') return { value: e, source: 'env' }
  return { value: null, source: 'none' }
}

const same = (v: string): string => v
const noSlash = (v: string): string => v.replace(/\/+$/, '')
const storedLang = (v: string | undefined): Lang | null => {
  const t = (v ?? '').trim()
  return t === 'en' || t === 'ko' ? t : null
}

function resolve(rows: Record<string, string>, env: LiveSettingsEnv): { vision: VisionNow; view: SettingsView } {
  const url = pick(rows.visionBaseUrl, env.visionBaseUrl, noSlash)
  const model = pick(rows.visionModel, env.visionModel, same)
  const key = pick(rows.visionApiKey, env.visionApiKey, same)
  const stored = storedLang(rows.digestLang)
  const timeoutMs = resolveVisionTimeoutMs(rows.visionTimeoutSec)
  const vision: VisionNow = {
    baseUrl: url.value, baseUrlSource: url.source, model: model.value, modelSource: model.source, apiKey: key.value, apiKeySource: key.source, timeoutMs,
  }
  const view: SettingsView = {
    visionBaseUrl: noSlash((rows.visionBaseUrl ?? '').trim()),
    visionModel: (rows.visionModel ?? '').trim(),
    digestLang: stored ?? '',
    hasVisionApiKey: (rows.visionApiKey ?? '').trim() !== '',
    visionTimeoutSec: timeoutMs / 1000,
    barTickers: parseBarTickers(rows.barTickers ?? '') ?? [],
    inEffect: {
      visionBaseUrl: url,
      visionModel: model,
      visionApiKey: { source: key.source },
      digestLang: stored ? { value: stored, source: 'settings' } : { value: env.digestLang, source: 'env' },
    },
  }
  return { vision, view }
}

export function makeLiveSettings(deps: { settingsRepo: SettingsRepo; env: LiveSettingsEnv }): LiveSettings {
  const { settingsRepo, env } = deps
  let cached = resolve({}, env)
  let started = 0
  let applied = 0
  // A read that started earlier never replaces the cache a later one has set (a slow read of the rows before a save would undo the save's refresh).
  const load = async (): Promise<ReturnType<typeof resolve>> => {
    const seq = ++started
    const out = resolve(await settingsRepo.getAll(), env)
    if (seq > applied) {
      applied = seq
      cached = out
    }
    return out
  }
  return {
    lang: () => cached.view.inEffect.digestLang.value,
    vision: async () => (await load()).vision,
    envVision: () => ({ baseUrl: pick(undefined, env.visionBaseUrl, noSlash).value, model: pick(undefined, env.visionModel, same).value }),
    refresh: async () => {
      try {
        await load()
      } catch (e) {
        console.error('[settings] refresh failed:', e)
      }
    },
    snapshot: () => cached.view,
  }
}
