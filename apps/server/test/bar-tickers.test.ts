import { describe, expect, test } from 'bun:test'
import { parseBarTickers, simBarTickers } from '../src/domain/bar-tickers'

const names = (n: number) => Array.from({ length: n }, (_, i) => `T${i + 1}`)

describe('parseBarTickers', () => {
  test('upper-cases, trims, and takes commas, spaces and line breaks in any mix', () => {
    expect(parseBarTickers('tqqq, soxl\nUPRO')).toEqual(['TQQQ', 'SOXL', 'UPRO'])
    expect(parseBarTickers('  a ,\r\n b\t,,  c  ')).toEqual(['A', 'B', 'C'])
    expect(parseBarTickers('brk.b, bf-b, 7203')).toEqual(['BRK.B', 'BF-B', '7203'])
  })

  test('drops a duplicate keeping the first', () => {
    expect(parseBarTickers('SOXL, tqqq, soxl, TQQQ')).toEqual(['SOXL', 'TQQQ'])
  })

  test('an empty string, blanks and separators alone are an empty list', () => {
    expect(parseBarTickers('')).toEqual([])
    expect(parseBarTickers(' ,\n, ')).toEqual([])
  })

  test('20 tickers are a list, 21 are not; duplicates do not count twice', () => {
    expect(parseBarTickers(names(20).join(','))).toEqual(names(20))
    expect(parseBarTickers(names(21).join(','))).toBeNull()
    expect(parseBarTickers([...names(20), 'T1', 't2'].join(','))).toEqual(names(20))
  })

  test('1 to 10 characters: 10 pass, 11 do not', () => {
    expect(parseBarTickers('ABCDEFGHIJ')).toEqual(['ABCDEFGHIJ'])
    expect(parseBarTickers('ABCDEFGHIJK')).toBeNull()
  })

  test('a character outside A-Z, 0-9, "." and "-" makes the whole list null', () => {
    expect(parseBarTickers('TQ QQ$')).toBeNull()
    expect(parseBarTickers('TQQQ, SO_XL')).toBeNull()
    expect(parseBarTickers('TQQQ;SOXL')).toBeNull()
    expect(parseBarTickers('TQQQ, \u00c5BC')).toBeNull()
  })

  test('a letter outside ASCII is refused even when upper-casing would turn it into ASCII', () => {
    expect(parseBarTickers('stra\u00dfe')).toBeNull(); // "STRASSE"
    expect(parseBarTickers('\ufb01')).toBeNull(); // "FI"
    expect(parseBarTickers('\u0131')).toBeNull(); // "I"
    expect(parseBarTickers('TQQQ, \u0131')).toBeNull();
  })

  test('an array of strings is joined and parsed the same way; anything else is null', () => {
    expect(parseBarTickers(['tqqq', 'soxl, upro'])).toEqual(['TQQQ', 'SOXL', 'UPRO'])
    expect(parseBarTickers([])).toEqual([])
    expect(parseBarTickers(['TQQQ', 5])).toBeNull()
    for (const bad of [undefined, null, 5, true, {}, { 0: 'A' }]) expect(parseBarTickers(bad)).toBeNull()
  })
})

describe('simBarTickers', () => {
  test('asks for the days from 59 days before today', async () => {
    const asked: string[] = []
    const repo = { tickers: { simTickers: async (from: string) => { asked.push(from); return ['CCC'] } } }
    expect(await simBarTickers(repo, '2027-03-01')).toEqual(['CCC'])
    expect(asked).toEqual(['2027-01-01'])
  })
})
