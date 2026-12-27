import { CATALOG, isMsgKey, type MsgEntry } from '../src/i18n'

/** The catalog entry of a code that is a catalog key, else undefined. */
export const catalogEntry = (code: string): MsgEntry | undefined => (isMsgKey(code) ? CATALOG[code] : undefined)
