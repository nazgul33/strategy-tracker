import type { PlatformInfo } from '../types'

export const MERITZ_BASE_URL = 'https://openapi.imeritz.com:9443'
export const MERITZ_TIMEOUT_MS = 15_000
export const MERITZ_PACE_MS = 120

export const MERITZ_INFO: PlatformInfo = {
  id: 'meritz',
  markets: ['us'],
  credentials: [
    { key: 'appKey', labelKey: 'settings.accounts.field.meritz.appKey', secret: true, maxLength: 256, unique: true },
    { key: 'appSecret', labelKey: 'settings.accounts.field.meritz.appSecret', secret: true, maxLength: 256, unique: false },
    { key: 'macAddress', labelKey: 'settings.accounts.field.meritz.macAddress', secret: false, maxLength: 64, unique: false },
  ],
  orders: { types: ['limit', 'market', 'loc', 'moc', 'loo', 'moo'], stopOrders: false, reservations: true, cutoffBeforeCloseMin: 30 },
  fills: ['api'],
  livePrices: true,
}
