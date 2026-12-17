import { formatUsd } from '@st/core'

export const MAX_CHUNK = 4000

export const usd = (cents: number): string => (cents < 0 ? '-$' : '$') + formatUsd(BigInt(Math.abs(cents)) * 100n)

/** Star percent from ppm, integer maths: at most two decimals, trailing zeros trimmed, the sign kept unless the value rounds to zero. */
export function formatPct(ppm: number): string {
  const hundredths = Math.floor((Math.abs(ppm) + 50) / 100)
  const whole = Math.floor(hundredths / 100)
  const frac = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '')
  return `${ppm < 0 && hundredths > 0 ? '-' : ''}${whole}${frac ? `.${frac}` : ''}%`
}

/**
 * Cuts a message into chunks of whole lines. An array is a block of lines kept in one chunk: when it does not fit the rest of the chunk
 * it moves whole to the next one, so no chunk starts in the middle of it. Only a block longer than a chunk is cut by line.
 * A single line longer than a chunk is cut every `MAX_CHUNK` characters.
 */
export function chunk(parts: (string | string[])[]): string[] {
  const chunks: string[] = []
  let cur = ''
  const add = (l: string): void => {
    if (l.length > MAX_CHUNK) {
      if (cur) chunks.push(cur)
      let rest = l
      while (rest.length > MAX_CHUNK) {
        chunks.push(rest.slice(0, MAX_CHUNK))
        rest = rest.slice(MAX_CHUNK)
      }
      cur = rest
      return
    }
    const next = cur ? cur + '\n' + l : l
    if (next.length > MAX_CHUNK) {
      if (cur) chunks.push(cur)
      cur = l
    } else {
      cur = next
    }
  }
  for (const part of parts) {
    if (typeof part === 'string') {
      add(part)
      continue
    }
    const size = part.join('\n').length
    if (cur && size <= MAX_CHUNK && cur.length + 1 + size > MAX_CHUNK) {
      chunks.push(cur)
      cur = ''
    }
    for (const l of part) add(l)
  }
  if (cur) chunks.push(cur)
  return chunks.length ? chunks : ['']
}
