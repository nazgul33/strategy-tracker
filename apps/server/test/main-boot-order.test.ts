import { test, expect } from 'bun:test'

// main() has no seam to inject a fake bot or server, so the order is pinned on the source: the
// screenshot janitor and the review rebuild are only safe while no confirm can be in flight.
test('main runs the boot sweeps before it starts the bot, the jobs and the HTTP server', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const sweeps = at('await runBootSweeps(')
  for (const later of ['createBot(', 'startJobs(', 'Bun.serve(']) expect(sweeps).toBeLessThan(at(later))
})

test('main reports the boot sweep\'s expired screenshots after the bot exists', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = 'handlers.reportExpired(swept.expiredChoices)'
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('createBot('))
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('await runBootSweeps('))
})

test('main asks again about the re-queued screenshots after the bot exists and the expired ones were reported', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = 'handlers.reportRequeued(swept.requeued)'
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('createBot('))
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('handlers.reportExpired(swept.expiredChoices)'))
})

test('main starts the re-queued screenshots after the HTTP server, without awaiting them (a pinned photo is read at once)', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = 'void handlers.reportRequeued(swept.requeued).catch('
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('Bun.serve('))
  expect(src).not.toContain('await handlers.reportRequeued(')
})

test('main runs the IB start-up pass after it starts the jobs, without awaiting it', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = 'await runIbStartupPass('
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('startJobs('))
  // awaited only inside the detached async function that `void` starts: main itself goes on to serve HTTP
  expect(src.slice(src.indexOf('startJobs('), src.indexOf(call))).toContain('void (async () => {')
  expect(src).not.toContain('\n  await runIbStartupPass(')
})

test('main runs the IB start-up check after the start-up pass, in its promise chain', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const start = 'void (async () => {'
  const pass = 'await runIbStartupPass(dayDeps, '
  const check = 'await runIbStartupResend(dayDeps, '
  expect(src).toContain(start)
  expect(src.indexOf(pass)).toBeGreaterThan(src.indexOf(start))
  expect(src.indexOf(check)).toBeGreaterThan(src.indexOf(pass))
  expect(src).not.toContain('\n  await runIbStartupResend(')
})

test('main sends the start-up check from a finally after the pass, so a pass that throws does not skip it, and logs the chain\'s failure', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const chain = src.slice(src.indexOf('void (async () => {'), src.indexOf('const app = createApp('))
  expect(chain).toMatch(/try \{\s*await runIbStartupPass\(dayDeps, logJob\)\s*\} finally \{\s*await runIbStartupResend\(dayDeps, logJob\)\s*\}/)
  expect(chain).toMatch(/\}\)\(\)\.catch\(/)
})

test('the HTTP server allows 255 idle seconds, and the capture deps read the time limit from settings on every capture', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toMatch(/Bun\.serve\(\{\s*port: env\.port,\s*idleTimeout: 255,/)
  expect(src).toContain('getVisionTimeoutMs: async () => resolveVisionTimeoutMs((await repos.settingsRepo.getAll()).visionTimeoutSec)')
})

test('the start-time vision values, sources and language come from the live settings (the one rule), the key from a vision() read', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  expect(at('await live.refresh()')).toBeLessThan(at('live.snapshot().inEffect'))
  expect(src).toContain('const visionBaseUrl = inEffect.visionBaseUrl.value ?? \'\'')
  expect(src).toContain('const visionModel = inEffect.visionModel.value ?? \'\'')
  expect(src).toContain('const digestLang = inEffect.digestLang.value')
  expect(src).toContain('baseUrlSource: startSource(inEffect.visionBaseUrl.source)')
  expect(src).toContain('modelSource: startSource(inEffect.visionModel.source)')
  expect(src).toContain('const v = await live.vision()')
  for (const raw of ['settings.visionBaseUrl', 'settings.visionModel', 'settings.digestLang', 'visionSource(', 'resolveVisionApiKey(', 'env.visionApiKey)']) {
    expect(src.includes(raw), raw).toBe(false)
  }
})

test('main hands the app the live settings and the refresh that follows a save', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const app = src.slice(src.indexOf('createApp({'))
  expect(app).toMatch(/\n    live,\n/)
  expect(app).toContain('settingsSaved: live.refresh')
})

test('main builds the live settings after the database opens, loads them before the bot starts and hands the app the cache and the refresh', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  expect(at('await applyMigrations(db)')).toBeLessThan(at('makeLiveSettings({'))
  expect(at('makeLiveSettings({')).toBeLessThan(at('await live.refresh()'))
  expect(at('await live.refresh()')).toBeLessThan(at('createBot('))
  expect(src).toContain('settingsSaved: live.refresh')
  expect(at('settingsSaved: live.refresh')).toBeGreaterThan(at('createApp('))
})

test('shutdown stops the bot and the server, waits for the reads in flight, then closes the database', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const shutdown = src.slice(src.indexOf('const shutdown = async'))
  const at = (needle: string) => { const i = shutdown.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  expect(at('limitWithin(')).toBeLessThan(at('drainReads(captureInflight'))
  expect(at('bot?.stop()')).toBeLessThan(at('drainReads(captureInflight'))
  expect(at('server.stop()')).toBeLessThan(at('drainReads(captureInflight'))
  expect(at('drainReads(captureInflight')).toBeLessThan(at('closeDb()'))
})

test('main hands the morning job the ask-only retry of the unasked strategy questions', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toContain('askUnasked: handlers.askUnasked')
  expect(src).toContain('requeueStranded: handlers.requeueStranded')
  expect(src).toContain('takeInPinned: handlers.takeInPinnedFronts')
})
