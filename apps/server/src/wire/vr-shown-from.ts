import { VR_SHOWN_FROM } from '../domain/vr/repo-types'

/**
 * Stores the highest `captures.id` (0 with none) in `vrShownFrom` at the first start after the deploy, when the key is absent: the VR screenshots
 * read before it have no shown records, so Confirm all replaces nothing on their days and sides. A key that is present is never touched. A failure
 * is logged and never stops the start.
 */
export async function ensureVrShownFrom(
  settings: { getAll(): Promise<Record<string, string>>; set(k: string, v: string): Promise<void> },
  captures: { maxId(): Promise<number> },
): Promise<void> {
  try {
    const all = await settings.getAll()
    if (Object.prototype.hasOwnProperty.call(all, VR_SHOWN_FROM)) return
    await settings.set(VR_SHOWN_FROM, String(await captures.maxId()))
  } catch (e) {
    console.error(`[main] could not store ${VR_SHOWN_FROM}:`, e)
  }
}
