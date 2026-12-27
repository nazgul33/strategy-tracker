import { test, expect } from 'bun:test'
import { parseId } from '../src/http/params'

// null: not an id
const ROWS: [string, number | null][] = [
  ['1', 1], ['42', 42], ['9007199254740991', 9007199254740991],
  ['0', null], ['01', null], ['0x1', null], ['1e0', null], ['1e2', null], ['+1', null], ['-1', null], ['1.0', null],
  [' 1', null], ['1 ', null], ['', null], ['abc', null], ['9007199254740993', null],
]

test('parseId takes a canonical positive safe integer and nothing else', () => {
  for (const [raw, id] of ROWS) expect([raw, parseId(raw)]).toEqual([raw, id])
})
