import { maskKey } from '@st/ingest/mask-key'

const SHORT = 8

/** Masks every secret in the text: long ones keep their ends (`maskKey`), short ones go whole. */
export function maskSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  let out = text
  for (const s of secrets) {
    if (!s) continue
    out = s.length > SHORT ? maskKey(out, s) : out.split(s).join('....')
  }
  return out
}
