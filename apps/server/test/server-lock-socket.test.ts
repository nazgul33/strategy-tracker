import { test, expect, afterEach, spyOn } from 'bun:test'
import { createServer, type Server, type Socket } from 'node:net'
import mysql from 'mysql2/promise'
import { takeServerLock, mysqlConnect, type Connect, type ServerLock } from '../src/db/server-lock'
import { DB, GET, GONE, settle } from './server-lock-fakes'

const packet = (sequence: number, body: Buffer) => Buffer.concat([Buffer.from([body.length, 0, 0, sequence]), body])
// MySQL protocol 10: enough of a greeting and an OK for the driver to connect
const GREETING = packet(0, Buffer.concat([
  Buffer.from([10]), Buffer.from('11.0.0-silent\0'), Buffer.from([1, 0, 0, 0]), Buffer.from('abcdefgh\0'),
  Buffer.from([0xdf, 0xf7, 33, 2, 0, 0x08, 0x00, 21]), Buffer.alloc(10), Buffer.from('ijklmnopqrst\0'), Buffer.from('mysql_native_password\0'),
]))
const OK = packet(2, Buffer.from([0, 0, 0, 2, 0, 0, 0]))

const cleanups: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A server that lets the driver in and then answers nothing, not even a goodbye. */
async function silentServer() {
  const open = new Set<Socket>()
  const state = { accepted: 0, statements: 0, greetAfterMs: 0 }
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    state.accepted++
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => void open.delete(socket))
    socket.once('data', () => {
      socket.write(OK)
      socket.on('data', () => state.statements++)
    })
    setTimeout(() => socket.write(GREETING), state.greetAfterMs)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const socket of open) socket.destroy()
    return new Promise((resolve) => server.close(resolve))
  })
  const url = `mysql://u:p@127.0.0.1:${(server.address() as { port: number }).port}/st_db_prod`
  // a socket the client closed for good answers a write with a reset; one it only half closed takes the write
  const stillOpen = async () => {
    for (let i = 0; i < 20 && open.size; i++) {
      for (const socket of open) socket.write('.')
      await Bun.sleep(5)
    }
    return open.size
  }
  return { url, state, stillOpen }
}

/** The lock on a real connection of `url`, its statements answered by hand until `mode` changes. */
async function lockOn(url: string, checkTimeoutMs?: number) {
  const real = mysqlConnect(url)
  const link = { mode: 'answers' as 'answers' | 'silent' | 'dead' }
  let connects = 0
  const connect: Connect = async () => {
    const conn = await real()
    if (connects++) return conn
    return {
      ...conn,
      async query(sql, params) {
        if (link.mode === 'silent') return conn.query(sql, params)
        if (link.mode === 'dead') throw new Error('connection lost')
        return sql === DB ? [{ db: 'st_db_prod', id: 1 }] : sql === GET ? [{ got: 1 }] : []
      },
    }
  }
  let fn = () => {}
  const lines: string[] = []
  const lost: string[] = []
  const result = await takeServerLock(connect, {
    onLost: (database) => lost.push(database),
    log: (line) => lines.push(line),
    every: (_ms, check) => {
      fn = check
      return { stop: () => {} }
    },
    checkTimeoutMs,
  })
  if (!result.held) throw new Error('the lock was refused')
  const lock: ServerLock = result.lock
  cleanups.push(() => lock.release())
  const tick = async () => {
    fn()
    await settle()
  }
  return { lock, link, tick, lines, lost }
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await Bun.sleep(2)
  }
}

test('a first take on a server that answers no statement throws and leaves no socket open', async () => {
  const server = await silentServer()
  // not `expect().rejects`, which waits past the test timeout
  const taking = takeServerLock(mysqlConnect(server.url), { onLost: () => {}, checkTimeoutMs: 100 })
  expect(await taking.then(() => 'taken', (e: Error) => e.message)).toBe('no answer within 100 ms')
  expect(await server.stillOpen()).toBe(0)
})

test('checks that time out leave no socket open, however many there are', async () => {
  const server = await silentServer()
  const { link, tick, lines, lost } = await lockOn(server.url, 100)
  link.mode = 'silent'
  for (let check = 1; check <= 3; check++) {
    await tick()
    await until(() => lines.length === 1 + check)
    expect(await server.stillOpen()).toBe(0)
    expect(server.state.accepted).toBe(1 + check)
  }
  expect(lost).toEqual([])
})

test('a connection that arrives after its connect timed out is closed', async () => {
  const server = await silentServer()
  const { link, tick, lines } = await lockOn(server.url, 100)
  server.state.greetAfterMs = 150
  link.mode = 'dead'
  await tick()
  await until(() => lines.length === 2)
  // probing before the greeting would garble it
  await Bun.sleep(150)
  expect(server.state.accepted).toBe(2)
  expect(await server.stillOpen()).toBe(0)
})

for (const [where, mode] of [['the lock connection', 'silent'], ['a replacement', 'dead']] as const) {
  test(`release during a check hung on ${where} returns at once and leaves no socket open`, async () => {
    const server = await silentServer()
    const { lock, link, tick, lines } = await lockOn(server.url)
    link.mode = mode
    await tick()
    await until(() => server.state.statements === 1)
    const started = Date.now()
    await lock.release()
    expect(Date.now() - started).toBeLessThan(500)
    expect(await server.stillOpen()).toBe(0)
    // only a check that got past the lock connection has said that the lock is gone
    expect(lines).toEqual(mode === 'dead' ? [GONE] : [])
  })
}

test('release of an idle lock whose server has gone silent leaves no socket open', async () => {
  const server = await silentServer()
  const { lock } = await lockOn(server.url)
  await lock.release()
  expect(await server.stillOpen()).toBe(0)
})

/** `mysqlConnect` over a stand-in for the driver's connection, whose inside is `inner`. */
async function connOver(inner: unknown, destroy: () => void) {
  const driver = { on: () => {}, connection: inner, destroy }
  const made = spyOn(mysql, 'createConnection').mockResolvedValue(driver as unknown as mysql.Connection)
  cleanups.push(() => made.mockRestore())
  return mysqlConnect('mysql://u:p@127.0.0.1:1/st_db_prod')()
}

test('a forced close without the driver\'s socket falls back to the driver\'s destroy', async () => {
  for (const inner of [undefined, {}, { stream: {} }]) {
    let destroyed = 0
    const conn = await connOver(inner, () => void destroyed++)
    conn.destroy()
    expect(destroyed).toBe(1)
  }
})

test('a forced close never throws', async () => {
  const fail = () => {
    throw new Error('already gone')
  }
  const logged = spyOn(console, 'error').mockImplementation(() => {})
  cleanups.push(() => logged.mockRestore())
  for (const inner of [{}, { stream: { destroy: fail } }]) {
    const conn = await connOver(inner, fail)
    expect(() => conn.destroy()).not.toThrow()
  }
  expect(logged).toHaveBeenCalledTimes(2)
})
