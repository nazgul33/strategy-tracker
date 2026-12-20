import { describe, expect, test } from 'bun:test'
import { dropStaleScratch } from './test-db-sweep'

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0)
const SHOW = "SHOW DATABASES LIKE 'st\\_t\\_%'"
const drop = (name: string) => `DROP DATABASE IF EXISTS \`${name}\``

function fakeAdmin(names: string[], refused: string[] = []) {
  const queries: string[] = []
  const query = async (sql: string): Promise<unknown> => {
    queries.push(sql)
    if (sql === SHOW) return [names.map((n) => ({ 'Database (st\\_t\\_%)': n })), []]
    if (refused.some((n) => sql === drop(n))) throw new Error('drop refused')
    return [{}, []]
  }
  return { queries, query }
}

describe('the DB session sweep of stale scratch databases', () => {
  test('a stale database that cannot be dropped is logged and the sweep goes on', async () => {
    const admin = fakeAdmin(['st_t_20261201000000_aa', 'st_t_20261202000000_bb'], ['st_t_20261201000000_aa'])
    const warned: string[] = []
    expect(await dropStaleScratch(admin, NOW, (message) => void warned.push(message))).toEqual(['st_t_20261202000000_bb'])
    expect(admin.queries).toEqual([SHOW, drop('st_t_20261201000000_aa'), drop('st_t_20261202000000_bb')])
    expect(warned).toEqual(['could not drop stale scratch database st_t_20261201000000_aa:'])
  })

  test('a database a day old or younger, or of another name, is left alone', async () => {
    const admin = fakeAdmin(['st_t_20261219120001_cc', 'st_t_20261219120000_ee', 'st_t_20261219115959_dd', 'st_t_x', 'st_test'])
    const warn = (message: string) => { throw new Error(`unexpected warning: ${message}`) }
    expect(await dropStaleScratch(admin, NOW, warn)).toEqual(['st_t_20261219115959_dd'])
    expect(admin.queries).toEqual([SHOW, drop('st_t_20261219115959_dd')])
  })
})
