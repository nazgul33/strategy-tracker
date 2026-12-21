import { maskKey } from '@st/ingest/mask-key'

const SHORT = 8

/** Masks every secret in the text, the longest first, so a short secret inside a long one cannot fragment it: long ones keep their ends (`maskKey`), short ones go whole. */
export function maskSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  let out = text
  const byLength = [...secrets].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))
  for (const s of byLength) {
    if (!s) continue
    out = s.length > SHORT ? maskKey(out, s) : out.split(s).join('....')
  }
  return out
}
