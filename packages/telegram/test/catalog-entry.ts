import { CATALOG, isMsgKey, type MsgEntry, type MsgKey } from '../src/i18n'

/** The catalog entry of a code that is a catalog key, else undefined. */
export const catalogEntry = (code: string): MsgEntry | undefined => (isMsgKey(code) ? CATALOG[code] : undefined)

/** The keys of one area catalog, typed as catalog keys. */
export const catalogKeys = (area: Readonly<Record<string, MsgEntry>>): MsgKey[] => Object.keys(area).filter(isMsgKey)
