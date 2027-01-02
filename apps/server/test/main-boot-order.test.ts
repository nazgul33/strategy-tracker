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
  const call = 'void runIbStartupPass('
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('startJobs('))
  expect(src).not.toContain('await runIbStartupPass(')
})

test('main clears a crash\'s untold books-changed marks after the pending-delivery sweep and before anything can tell', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const clear = at('await clearUntoldBooksMarks(repos, new Date())')
  expect(clear).toBeGreaterThan(at('await runBootSweeps(')) // the pending-delivery sweep is one of its steps
  for (const later of ['createBot({', 'startJobs(dayDeps', 'runIbStartupPass(dayDeps', 'Bun.serve({']) expect(clear).toBeLessThan(at(later))
})

test('the backfill has finished before the first job starts', async () => {
  const main = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(main.indexOf('await runBootSweeps(')).toBeGreaterThan(-1)
  expect(main.indexOf('await runBootSweeps(')).toBeLessThan(main.indexOf('startJobs(dayDeps'))
  // the last step of the sweeps, awaited
  const src = await Bun.file(new URL('../src/wire/boot-sweeps.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const backfill = at('await backfillDayPlans(')
  for (const earlier of ['sweepDrafts(new', 'sweepOrphans(todayEt', 'deleteOlderThan(new', 'sweepPendingDelivery()', 'requeueUnfinished()', 'await sweepVrIdempotency(']) expect(at(earlier)).toBeLessThan(backfill)
  expect(backfill).toBeLessThan(at('return { expiredChoices, requeued }'))
})

test('main logs a failure of the IB start-up pass and has no start-up check of changed orders', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toMatch(/runIbStartupPass\(dayDeps, [^\n]*\.catch\(\(e\) => console\.error\('\[main\] IB start-up failed:'/)
  expect(src).not.toContain('StartupResend')
})

test('the HTTP server allows 255 idle seconds, and the capture deps read every vision value through the live settings on each screenshot', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toMatch(/Bun\.serve\(\{\s*port: env\.port,\s*idleTimeout: 255,/)
  expect(src).toContain('getVision: live.vision')
  for (const gone of ['getVisionTimeoutMs', 'getVisionApiKey', 'resolveVisionTimeoutMs', 'startSource(']) expect(src.includes(gone), gone).toBe(false)
  expect(src).toContain('limitWithin(async () => (await live.vision()).timeoutMs)')
})

test('main copies no setting at start: the language and the vision values are read live', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  expect(at('await live.refresh()')).toBeLessThan(at('live.snapshot().inEffect'))
  expect(src).not.toContain('const digestLang')
  expect(src).not.toContain('lang: digestLang')
  expect(src.split('digestLang: live.lang')).toHaveLength(2)
  expect(src).not.toContain('digestLang: inEffect')
  expect(src).toMatch(/startJobs\(dayDeps, \(m\) => console\.log\(`\[jobs\] \$\{m\}`\), live\.refresh\)/)
  expect(src).toContain('getVision: live.vision')
  for (const raw of ['settings.visionBaseUrl', 'settings.visionModel', 'settings.digestLang', 'visionSource(', 'resolveVisionApiKey(', 'env.visionApiKey)', 'const visionBaseUrl', 'const visionModel']) {
    expect(src.includes(raw), raw).toBe(false)
  }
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
  expect(at('await broker.stop()')).toBeLessThan(at('closeDb()'))
})

test('main starts the broker start-up sweep after the IB start-up chain and hands the bot and the jobs the broker hooks', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src.indexOf('broker.start()')).toBeGreaterThan(src.indexOf('IB start-up failed'))
  expect(src).toContain('onBrokerAction: broker.onBrokerAction')
  expect(src).toContain('broker: broker.jobs')
})

test('main hands the morning job the ask-only retry of the unasked strategy questions', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toContain('askUnasked: handlers.askUnasked')
  expect(src).toContain('requeueStranded: handlers.requeueStranded')
  expect(src).toContain('takeInPinned: handlers.takeInPinnedFronts')
})

test('main takes the server lock before it reaches the database pool or migrates', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const take = at('takeServerLock(mysqlConnect(env.databaseUrl)')
  expect(take).toBeLessThan(at('getDb(env'))
  expect(take).toBeLessThan(at('await applyMigrations(db)'))
})

test('a refused server goes idle before anything else starts', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const idle = at('await runIdle(')
  for (const later of ['getDb(env', 'createBot({', 'startJobs(dayDeps', 'Bun.serve({']) expect(idle).toBeLessThan(at(later))
  // nothing below it runs for a refused server
  expect(src.slice(idle, at('getDb(env'))).toMatch(/\n    return\n  \}/)
})

test('one listener per signal is set before the lock step, and a stop waits for the start from the lock on', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const take = at('takeServerLock(')
  expect(at('const stop = stopSwitch({ exit: process.exit })')).toBeLessThan(take)
  for (const signal of ['SIGTERM', 'SIGINT']) {
    // a second listener that exits would cut the drain short
    expect(src.split(`'${signal}'`), signal).toHaveLength(2)
    expect(at(`process.on('${signal}', stop.onSignal)`)).toBeLessThan(take)
  }
  // held only by a server that got the lock, and before its first write
  const hold = at('stop.hold()')
  expect(src.split('stop.hold()')).toHaveLength(2)
  expect(src.slice(at('await runIdle('), hold)).toMatch(/\n    return\n  \}/)
  expect(hold).toBeLessThan(at('getDb(env'))
  const ready = at('stop.ready(shutdown)')
  expect(ready).toBeGreaterThan(at('const shutdown = async'))
  for (const before of ['await applyMigrations(db)', 'await runBootSweeps(', 'Bun.serve({', 'broker.start()']) expect(at(before)).toBeLessThan(ready)
})

test('a running server that loses the lock is stopped with the real exit, and both server lines name the host', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const take = src.slice(at('takeServerLock('), at('if (!claim.held)'))
  expect(take).toMatch(/onLost: \(database\) => void stopForLostLock\(\{[^\n]*\bexit: process\.exit\b/)
  expect(take).toContain('host: hostname()')
  expect(src.slice(at('await runIdle('), at('getDb(env'))).toContain('host: hostname()')
  expect(src).toContain("import { hostname } from 'node:os'")
})

test('shutdown lets the lock go after the database closes', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const shutdown = src.slice(src.indexOf('const shutdown = async'))
  const at = (needle: string) => { const i = shutdown.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  expect(at('await closeDb()')).toBeLessThan(at('await claim.lock.release()'))
  expect(at('await claim.lock.release()')).toBeLessThan(at('process.exit(0)'))
})

const mainSource = () => Bun.file(new URL('../src/main.ts', import.meta.url)).text()

test('main runs the first start of the split pause before the bot and the jobs, and a failure of it stops the start', async () => {
  const src = await mainSource()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  const first = at('await ensureSplitPause(repos, todayEt(), new Date())')
  expect(at('await ensureSplitHoldFrom(')).toBeLessThan(first)
  for (const later of ['createBot({', 'startJobs(dayDeps', 'runIbStartupPass(dayDeps', 'Bun.serve({']) expect(first).toBeLessThan(at(later))
  // not in a `try`: nothing before it opens one
  expect(src.slice(at('async function main('), first)).not.toMatch(/\btry\b/)
})

test('main hands the Telegram buttons and the web routes one set of hooks and makes it ready once the day deps exist', async () => {
  const src = await mainSource()
  const at = (needle: string) => { const i = src.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i }
  at('const splitHooks = lateSplitHooks()')
  // a call made before `ready` waits for good, so it must be there
  const ready = at('splitHooks.ready(splitHooksOf(dayDeps))')
  expect(ready).toBeGreaterThan(at('const dayDeps: DayDeps = {'))
  expect(ready).toBeLessThan(at('startJobs(dayDeps'))
  for (const [maker, end] of [['makeSplitHoldActions({', '})\n'], ['makeIbActions({', '})\n'], ['createApp({', '\n  })\n']] as const) {
    expect(src.slice(at(maker), src.indexOf(end, at(maker))), maker).toContain('splitHooks: splitHooks.hooks')
  }
})

test('main gives the day deps no clock of its own, so that every send reads the time anew', async () => {
  const src = await mainSource()
  expect(src.slice(src.indexOf('const dayDeps: DayDeps = {'), src.indexOf('dailyChanged = makeDailyChangedHook'))).not.toMatch(/\bnow:/)
})

test('main hands the recorder the steps after a record, and they run in order', async () => {
  expect(await mainSource()).toContain('onRecorded: afterRecord(() => dayDeps),')
  const src = await Bun.file(new URL('../src/wire/split-hooks.ts', import.meta.url)).text()
  const steps = ['makeIbSplitMerge(pauseDepsOf(d))', 'makeIbPriceDrop(pauseDepsOf(d))', 'late(makeSplitPauseStart)', 'makeSplitNotice(pauseDepsOf(d))', 'makeIbAfterSplit(pauseDepsOf(d))', 'late(makeWaitingAfterSplit)']
  const found = steps.map((s) => src.indexOf(s))
  for (const [i, s] of steps.entries()) expect(found[i], s).toBeGreaterThan(-1)
  expect([...found].sort((a, b) => a - b)).toEqual(found)
})

// `boot` (server-boot.ts) repeats this part of the start for the split pause's tests, so both are pinned to one order.
test('main and the test start copied from it make the five start-up calls in one order', async () => {
  const calls = ['await applyMigrations(db)', 'await ensureSplitHoldFrom(', 'await ensureSplitPause(', 'await runBootSweeps(', 'await clearUntoldBooksMarks(']
  for (const path of ['../src/main.ts', './server-boot.ts']) {
    const src = await Bun.file(new URL(path, import.meta.url)).text()
    const found = calls.map((c) => src.indexOf(c))
    for (const [i, c] of calls.entries()) expect(found[i], `${path}: ${c}`).toBeGreaterThan(-1)
    expect([...found].sort((a, b) => a - b), path).toEqual(found)
  }
})
