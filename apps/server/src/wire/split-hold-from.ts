import type { ISODate } from '@st/core'
import { SPLIT_HOLD_FROM } from '../domain/repo-types'

/**
 * Stores the New York day of the first start after the deploy in `splitHoldFrom` when the key is absent; a split dated before it holds no
 * run (no back-fill). A key that is present is never touched. A failure is logged and never stops the start.
 */
export async function ensureSplitHoldFrom(
  settings: { getAll(): Promise<Record<string, string>>; set(k: string, v: string): Promise<void> },
  today: ISODate,
): Promise<void> {
  try {
    const all = await settings.getAll()
    if (Object.prototype.hasOwnProperty.call(all, SPLIT_HOLD_FROM)) return
    await settings.set(SPLIT_HOLD_FROM, today)
  } catch (e) {
    console.error(`[main] could not store ${SPLIT_HOLD_FROM}:`, e)
  }
}
