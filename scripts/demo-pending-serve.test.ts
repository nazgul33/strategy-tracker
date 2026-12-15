import { describe, expect, test } from 'bun:test'
import { readExpected } from './vision-samples-table'
import { parseArgs } from './demo-pending'
import { parseServeArgs, SERVER_ARGV, serveEnv, uploadLines } from './demo-pending-serve'
import { SAMPLE_STORY } from './demo-pending-vision'

describe('the pending demo serve script', () => {
  test('serveEnv carries only the six keys and no TELEGRAM_ or VISION_ key', () => {
    const real = { TELEGRAM_BOT_TOKEN: 'tg-secret', VISION_API_KEY: 'vision-secret', DATABASE_URL: 'mysql://prod', APP_PASSWORD: 'real', PATH: '/usr/bin', HOME: '/home/me' }
    const was = { ...process.env }
    Object.assign(process.env, real)
    try {
      const env = serveEnv({ dbName: 'st_demo_pending', port: 8090, password: 'demo', secret: 'demo-secret', path: process.env.PATH!, home: process.env.HOME! })
      expect(Object.keys(env).sort()).toEqual(['APP_PASSWORD', 'DATABASE_URL', 'HOME', 'PATH', 'PORT', 'SESSION_SECRET'])
      expect(env.DATABASE_URL).toBe('mysql://root:test@127.0.0.1:3307/st_demo_pending')
      expect(env.APP_PASSWORD).toBe('demo')
      expect(env.PORT).toBe('8090')
      expect(JSON.stringify(env)).not.toContain('tg-secret')
      expect(JSON.stringify(env)).not.toContain('vision-secret')
      expect(JSON.stringify(env)).not.toContain('mysql://prod')
    } finally {
      for (const k of Object.keys(real)) { if (k in was) process.env[k] = was[k]; else delete process.env[k] }
    }
  })

  test('the server is spawned with --no-env-file', () => {
    expect([...SERVER_ARGV]).toEqual(['bun', '--no-env-file', 'apps/server/src/main.ts'])
  })

  test('parseServeArgs defaults to st_demo_pending and 8090 and refuses a port that is not a whole number', () => {
    expect(parseServeArgs([])).toEqual({ dbName: 'st_demo_pending', port: 8090 })
    expect(parseServeArgs(['st_demo_x1', '--port', '8123'])).toEqual({ dbName: 'st_demo_x1', port: 8123 })
    expect(parseServeArgs(['--port=8124'])).toEqual({ dbName: 'st_demo_pending', port: 8124 })
    for (const bad of ['80.5', 'abc', '', '0', '70000', '-1']) expect(() => parseServeArgs(['--port', bad])).toThrow(/port/)
    expect(() => parseServeArgs(['--port'])).toThrow(/port/)
    expect(() => parseServeArgs(['st_other'])).toThrow(/st_demo_/)
    expect(() => parseServeArgs(['st_demo_a', 'st_demo_b'])).toThrow(/usage/)
    expect(() => parseServeArgs(['--nope'])).toThrow(/unknown option/)
  })

  test('parseArgs refuses a database name outside st_demo_ before anything is touched', () => {
    expect(parseArgs([])).toEqual({ dbName: 'st_demo_pending', at: null })
    expect(parseArgs(['st_demo_two', '--at', '2026-12-11T10:00:00-05:00']).at?.toISOString()).toBe('2026-12-11T15:00:00.000Z')
    for (const bad of ['st_test', 'st_demo_', 'st_demo_UP', 'st_demo_a;drop', 'st_demo_a`b', 'prod']) expect(() => parseArgs([bad])).toThrow(/st_demo_/)
    expect(() => parseArgs(['--at', '2026-12-11'])).toThrow(/--at/)
    expect(() => parseArgs(['--what'])).toThrow(/unknown option/)
  })

  test('every sample of the expected table feeds exactly one story, and the upload list names each file once', () => {
    const files = Object.keys(readExpected())
    expect(Object.keys(SAMPLE_STORY).sort()).toEqual(files.sort())
    expect(Object.entries(SAMPLE_STORY).filter(([, s]) => s === 'vr').map(([f]) => f).sort())
      .toEqual(['mpop/IMG_2109.jpg', 'mpop/IMG_2110.jpg', 'mpop/IMG_2111.jpg', 'mpop/IMG_2146.jpg'])
    const lines = uploadLines('http://10.0.0.5:8090', files)
    for (const f of files) expect(lines.filter((l) => l.endsWith(`http://10.0.0.5:8090/demo-uploads/${f}`)).length).toBe(1)
    expect(lines.find((l) => l.endsWith('/mpop/IMG_2109.jpg'))).toContain('VR (DEMOV)')
    expect(lines.find((l) => l.endsWith('/mpop/IMG_2112.jpg'))).toContain('IB (DEMOK)')
    expect(lines.find((l) => l.endsWith('/mpop/stop/IMG_2143.jpg'))).toContain('MR (DEMOM)')
  })
})
