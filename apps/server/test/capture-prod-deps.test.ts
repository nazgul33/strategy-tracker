import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { makeCaptureHandlers } from '../src/wire/capture'
import { captureRouteDepsOf } from '../src/wire/capture-deps'
import { makeInlineLane } from '../src/wire/capture-lane'
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route'
import { grey, visionWith } from './mask-fixtures'
import { activeRun, makeCaptureFakes, staticVision } from './wire-capture-fakes'

// The deps main builds for the bot and the web route: masking is on for both, so a screenshot whose read gave no privacy answer is refused.
const FILL = { side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10' }

function prod() {
  const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
  const vision = visionWith([FILL], undefined)
  const deps = { ...captureRouteDepsOf({ repos: fakes.repos, getVision: staticVision(), today: () => '2026-11-10' }), fetchImpl: vision.fetchImpl }
  return { fakes, deps }
}

describe('the production deps of the bot and the web route', () => {
  test('masking is on in the deps main builds', () => {
    expect(prod().deps.maskScreenshots).toBe(true)
  })

  test('main builds both from that one object and says nothing else about masking', async () => {
    const main = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
    expect(main).toMatch(/const captureRouteDeps = captureRouteDepsOf\(/)
    expect(main).toMatch(/makeCaptureHandlers\(\{\s*\.\.\.captureRouteDeps,/)
    expect(main).toMatch(/makeCaptureRouting\(captureRouteDeps\)/)
    expect(main).not.toMatch(/maskScreenshots/)
  })

  test('the web route built from them refuses a read with no privacy answer', async () => {
    const { fakes, deps } = prod()
    const events: CaptureEvent[] = []
    await makeCaptureRouting(deps)({ image: await grey('png'), pinnedRunId: null, strategy: 'mr', source: 'web' }, async (e) => { events.push(e) })
    expect(events).toEqual([{ type: 'not-checked' }])
    expect(fakes.captures).toEqual([])
  })

  test('the bot built from them parks nothing for a read with no privacy answer', async () => {
    const { fakes, deps } = prod()
    const sent: string[] = []
    const bot = makeCaptureHandlers({ ...deps, lane: makeInlineLane(), allowedChatIds: [], send: async (_c, text) => { sent.push(text) } })
    await bot.onPhoto('777', await grey('png'), undefined, 5)
    expect(fakes.choices).toEqual([])
    expect(sent).toEqual([t('capture-not-checked', 'en')])
  })
})
