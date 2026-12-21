import { DEFAULT_VISION_TIMEOUT_SEC, MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { parseBrokerKey } from './broker/secret-box';

export interface TelegramEnv {
  token: string;
  allowedChatIds: string[];
}

export interface EnvConfig {
  port: number;
  databaseUrl: string;
  appPassword: string;
  sessionSecret: string;
  digestLang: 'en' | 'ko';
  /** per-side trading cost in ppm; from DEFAULT_COST_PERCENT, 700 (0.07 %) when unset */
  defaultCostPpm: number;
  /** null when TELEGRAM_BOT_TOKEN is unset/empty — the bot is disabled */
  telegram: TelegramEnv | null;
  /** read with or without a token; '' when unset (the Settings page can supply them, so no variable is required) */
  visionBaseUrl: string;
  visionModel: string;
  visionApiKey: string;
  /** staging rehearsals only: the fake market's base URL, no trailing slash; null when unset */
  marketFakeUrl: string | null;
  /** the 32-byte key that seals broker credentials and tokens; null when BROKER_SECRET_KEY is unset */
  brokerSecretKey: Uint8Array | null;
}

const DEFAULT_COST_PPM = 700;
const PERCENT_RE = /^(\d{1,3})(?:\.(\d{1,3}))?$/;

/** "0.125" -> 1250. Integer math only (1 % = 10_000 ppm); null when malformed or above 100 %. */
function percentToPpm(raw: string): number | null {
  const m = PERCENT_RE.exec(raw);
  if (m === null) return null;
  const ppm = Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(3, '0')) * 10;
  return ppm <= 1_000_000 ? ppm : null;
}

/**
 * Hand-rolled validation so the failure message can list EVERY offending
 * variable name in one shot (docker-compose debugging, task 15 spec).
 */
export function parseEnv(raw: Record<string, string | undefined> = process.env): EnvConfig {
  const get = (name: string): string | undefined => {
    const v = raw[name];
    return v !== undefined && v.trim() !== '' ? v.trim() : undefined;
  };

  const missing: string[] = [];
  const require = (name: string): string => {
    const v = get(name);
    if (v === undefined) missing.push(name);
    return v ?? '';
  };

  const databaseUrl = require('DATABASE_URL');
  const appPassword = require('APP_PASSWORD');
  const sessionSecret = require('SESSION_SECRET');

  const token = get('TELEGRAM_BOT_TOKEN');
  let telegram: TelegramEnv | null = null;
  if (token !== undefined) {
    const allowedChatIdsRaw = require('TELEGRAM_ALLOWED_CHAT_IDS');
    telegram = {
      token,
      allowedChatIds: allowedChatIdsRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    };
  }

  let port = 8080;
  const portRaw = get('PORT');
  if (portRaw !== undefined) {
    const n = Number(portRaw);
    if (!/^\d+$/.test(portRaw) || !Number.isInteger(n) || n <= 0) missing.push('PORT');
    else port = n;
  }

  let digestLang: 'en' | 'ko' = 'en';
  const langRaw = get('DIGEST_LANG');
  if (langRaw !== undefined) {
    if (langRaw === 'en' || langRaw === 'ko') digestLang = langRaw;
    else missing.push('DIGEST_LANG');
  }

  let defaultCostPpm = DEFAULT_COST_PPM;
  const costRaw = get('DEFAULT_COST_PERCENT');
  if (costRaw !== undefined) {
    const ppm = percentToPpm(costRaw);
    if (ppm === null) missing.push('DEFAULT_COST_PERCENT');
    else defaultCostPpm = ppm;
  }

  let marketFakeUrl: string | null = null;
  const fakeRaw = get('MARKET_FAKE_URL');
  if (fakeRaw !== undefined) {
    try {
      const protocol = new URL(fakeRaw).protocol;
      if (protocol !== 'http:' && protocol !== 'https:') missing.push('MARKET_FAKE_URL');
      else marketFakeUrl = fakeRaw.replace(/\/+$/, '');
    } catch {
      missing.push('MARKET_FAKE_URL');
    }
  }

  let brokerSecretKey: Uint8Array | null = null;
  const brokerKeyRaw = get('BROKER_SECRET_KEY');
  if (brokerKeyRaw !== undefined) {
    brokerSecretKey = parseBrokerKey(brokerKeyRaw);
    if (brokerSecretKey === null) missing.push('BROKER_SECRET_KEY');
  }

  if (missing.length > 0) {
    throw new Error(`invalid environment: ${missing.join(', ')}`);
  }

  return {
    port,
    databaseUrl,
    appPassword,
    sessionSecret,
    digestLang,
    defaultCostPpm,
    telegram,
    visionBaseUrl: get('VISION_BASE_URL') ?? '',
    visionModel: get('VISION_MODEL') ?? '',
    visionApiKey: get('VISION_API_KEY') ?? '',
    marketFakeUrl,
    brokerSecretKey,
  };
}

export { DEFAULT_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC, MAX_VISION_TIMEOUT_SEC };

/** Whole seconds within the range, or null. Accepts a number or a string of digits. */
export function parseVisionTimeoutSec(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= MIN_VISION_TIMEOUT_SEC && n <= MAX_VISION_TIMEOUT_SEC ? n : null;
}

/** The limit in milliseconds for a stored setting; the default when it is missing or not usable. */
export function resolveVisionTimeoutMs(saved: string | undefined): number {
  return (parseVisionTimeoutSec(saved) ?? DEFAULT_VISION_TIMEOUT_SEC) * 1000;
}

export { etTime, todayEt } from '../domain/ny-time';
