import { describe, test, expect, spyOn } from 'bun:test'
import { pinSessionUtc, SESSION_TIME_ZONE } from '../src/db/client'

type Conn = Parameters<Parameters<Parameters<typeof pinSessionUtc>[0]['on']>[1]>[0]

function fakePool() {
  let listener: ((conn: Conn) => void) | null = null
  return {
    pool: { on(event: 'connection', fn: (conn: Conn) => void) { expect(event).toBe('connection'); listener = fn; return this } },
    emit(conn: Conn) { listener!(conn) },
  }
}

describe('pinSessionUtc', () => {
  test('pinSessionUtc sets the session zone on each new connection', () => {
    const { pool, emit } = fakePool()
    pinSessionUtc(pool)
    const queries: string[] = []
    let destroyed = 0
    emit({ query(sql, done) { queries.push(sql); done(null); return undefined }, destroy() { destroyed++ } })
    expect(SESSION_TIME_ZONE).toBe('+00:00')
    expect(queries).toEqual(["SET time_zone = '+00:00'"])
    expect(destroyed).toBe(0)
  })

  test('a connection whose session could not be set is destroyed', () => {
    const { pool, emit } = fakePool()
    pinSessionUtc(pool)
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    let destroyed = 0
    try {
      emit({ query(_sql, done) { done(new Error('boom')); return undefined }, destroy() { destroyed++ } })
      expect(destroyed).toBe(1)
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      logged.mockRestore()
    }
  })
})
