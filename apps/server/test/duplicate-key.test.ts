import { describe, expect, test } from 'bun:test'
import { isDuplicateKey } from '../src/db/duplicate-key'

describe('isDuplicateKey', () => {
  test('recognises errno 1062 / ER_DUP_ENTRY directly and wrapped in cause, and nothing else', () => {
    expect(isDuplicateKey({ errno: 1062 })).toBe(true)
    expect(isDuplicateKey({ cause: { code: 'ER_DUP_ENTRY' } })).toBe(true)
    expect(isDuplicateKey({ errno: 1213 })).toBe(false)
    expect(isDuplicateKey(new Error('x'))).toBe(false)
    expect(isDuplicateKey(null)).toBe(false)
    expect(isDuplicateKey(undefined)).toBe(false)
  })

  test('with a key name, only a duplicate of that key counts, read from sqlMessage or message', () => {
    const dup = (sqlMessage: string) => ({ cause: { code: 'ER_DUP_ENTRY', errno: 1062, sqlMessage } })
    expect(isDuplicateKey(dup("Duplicate entry 'x' for key 'strategy_runs_name_unique'"), 'strategy_runs_name_unique')).toBe(true)
    expect(isDuplicateKey(dup("Duplicate entry 'x' for key 'PRIMARY'"), 'strategy_runs_name_unique')).toBe(false)
    expect(isDuplicateKey({ errno: 1062, message: "for key 'strategy_runs_name_unique'" }, 'strategy_runs_name_unique')).toBe(true)
    expect(isDuplicateKey({ errno: 1213, sqlMessage: 'strategy_runs_name_unique' }, 'strategy_runs_name_unique')).toBe(false)
    expect(isDuplicateKey({ cause: { code: 'ER_DUP_ENTRY' } }, 'strategy_runs_name_unique')).toBe(false)
    expect(isDuplicateKey(null, 'k')).toBe(false)
  })
})
