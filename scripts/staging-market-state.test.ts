import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyState, tickerState, type MarketState } from './staging-market-model'
import { applyCommand, CommandError, DEFAULT_STATE_FILE, fileStore, memoryStore, parseCommand, stateFileLine, statusText, type Command } from './staging-market-state'

const TODAY = '2026-12-22'

const run = (state: MarketState, body: Record<string, unknown>): MarketState => applyCommand(state, parseCommand(body, TODAY))
const stga = (state: MarketState) => tickerState(state, 'STGA')

describe('the staging market steps', () => {
  test('jump then report keeps the ratio and reports it', () => {
    const state = run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'report', ticker: 'STGA' })
    expect(stga(state).splits).toEqual([{ on: TODAY, numerator: 2, denominator: 1, reported: true }])
  })

  test('report with no jump and no ratio is refused', () => {
    expect(() => run(emptyState(), { cmd: 'report', ticker: 'STGA' })).toThrow(/no jump on 2026-12-22/)
  })

  test('report with a ratio and no jump adds a reported split', () => {
    const state = run(emptyState(), { cmd: 'report', ticker: 'stga', ratio: '3:2' })
    expect(stga(state).splits).toEqual([{ on: TODAY, numerator: 3, denominator: 2, reported: true }])
  })

  test('report with a ratio replaces the ratio of a jump', () => {
    const state = run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'report', ticker: 'STGA', ratio: '4:1' })
    expect(stga(state).splits).toEqual([{ on: TODAY, numerator: 4, denominator: 1, reported: true }])
  })

  test('a reported split is never rewritten: jump and a different report ratio are refused', () => {
    const reported = run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'report', ticker: 'STGA' })
    const before = structuredClone(reported)
    expect(() => run(reported, { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })).toThrow('STGA already has a reported 2:1 split on 2026-12-22; a reported split stays')
    expect(() => run(reported, { cmd: 'jump', ticker: 'STGA', ratio: '3:1' })).toThrow(CommandError)
    expect(() => run(reported, { cmd: 'report', ticker: 'STGA', ratio: '3:1' })).toThrow(/already has a reported 2:1 split on 2026-12-22/)
    expect(reported).toEqual(before)
    expect(stga(reported).splits).toEqual([{ on: TODAY, numerator: 2, denominator: 1, reported: true }])
  })

  test('report with no ratio or the same ratio on a reported split changes nothing', () => {
    const reported = run(emptyState(), { cmd: 'report', ticker: 'STGA', ratio: '2:1' })
    expect(run(reported, { cmd: 'report', ticker: 'STGA' })).toEqual(reported)
    expect(run(reported, { cmd: 'report', ticker: 'STGA', ratio: '2:1' })).toEqual(reported)
  })

  test('a reported split on another day does not block a jump', () => {
    const reported = run(emptyState(), { cmd: 'report', ticker: 'STGA', ratio: '2:1' })
    expect(stga(run(reported, { cmd: 'jump', ticker: 'STGA', on: '2026-12-23', ratio: '3:1' })).splits).toHaveLength(2)
  })

  test('normal clears quiet and an unreported jump, never a reported split', () => {
    let state = run(emptyState(), { cmd: 'quiet', ticker: 'STGA' })
    state = run(state, { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })
    state = run(state, { cmd: 'quiet', ticker: 'STGA' })
    expect(stga(state).quiet).toEqual([TODAY])
    expect(stga(run(state, { cmd: 'normal', ticker: 'STGA' }))).toEqual({ quiet: [], splits: [], drift: 1 })
    const reported = run(state, { cmd: 'report', ticker: 'STGA' })
    expect(stga(reported).quiet).toEqual([])
    expect(stga(run(reported, { cmd: 'normal', ticker: 'STGA' })).splits).toHaveLength(1)
  })

  test('a jump removes the day from quiet', () => {
    const state = run(run(emptyState(), { cmd: 'quiet', ticker: 'STGA' }), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })
    expect(stga(state).quiet).toEqual([])
  })

  test('the same step twice gives the same state', () => {
    const once = (body: Record<string, unknown>, start = emptyState()) => run(start, body)
    for (const body of [
      { cmd: 'quiet', ticker: 'STGA' },
      { cmd: 'jump', ticker: 'STGA', ratio: '2:1' },
      { cmd: 'list', ticker: 'STGB', ratio: '2:1' },
      { cmd: 'report', ticker: 'STGA', ratio: '2:1' },
    ]) {
      expect(run(once(body), body)).toEqual(once(body))
    }
  })

  test('drift multiplies, and 1, 0 and -2 are refused', () => {
    const state = run(run(emptyState(), { cmd: 'drift', ticker: 'STGA', factor: 2 }), { cmd: 'drift', ticker: 'STGA', factor: '1.5' })
    expect(stga(state).drift).toBe(3)
    for (const factor of [1, 0, -2]) expect(() => run(emptyState(), { cmd: 'drift', ticker: 'STGA', factor })).toThrow(/above 0 and not 1/)
    expect(() => run(emptyState(), { cmd: 'drift', ticker: 'STGA', factor: 'abc' })).toThrow(CommandError)
  })

  test('list replaces the same ticker and day; unlist of nothing is refused', () => {
    let state = run(emptyState(), { cmd: 'list', ticker: 'STGB', ratio: '2:1' })
    state = run(state, { cmd: 'list', ticker: 'STGB', ratio: '3:1' })
    state = run(state, { cmd: 'list', ticker: 'STGB', on: '2026-12-23', ratio: '3:1' })
    expect(state.listed).toEqual([
      { ticker: 'STGB', on: TODAY, numerator: 3, denominator: 1 },
      { ticker: 'STGB', on: '2026-12-23', numerator: 3, denominator: 1 },
    ])
    state = run(state, { cmd: 'unlist', ticker: 'STGB' })
    expect(state.listed).toHaveLength(1)
    expect(() => run(state, { cmd: 'unlist', ticker: 'STGB' })).toThrow(/no listing/)
  })

  test('reset empties everything', () => {
    expect(run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'reset' })).toEqual(emptyState())
  })

  test('the input state is never changed', () => {
    const state = emptyState()
    run(state, { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })
    expect(state).toEqual(emptyState())
  })

  test('steps on a closed day, an unknown ticker or a bad ratio are refused', () => {
    expect(() => run(emptyState(), { cmd: 'quiet', ticker: 'STGA', on: '2026-12-19' })).toThrow(/not a trading day/)
    expect(() => run(emptyState(), { cmd: 'jump', ticker: 'AAPL', ratio: '2:1' })).toThrow(/not a fake ticker/)
    expect(() => run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:2' })).toThrow(/differ/)
    expect(() => run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '0:1' })).toThrow(/from 1 to 1000/)
    expect(() => run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '1001:1' })).toThrow(/from 1 to 1000/)
    expect(() => run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: 'x' })).toThrow(/two whole numbers/)
    expect(() => applyCommand(emptyState(), { cmd: 'jump', ticker: 'STGA', on: TODAY, numerator: 2, denominator: 2 })).toThrow(CommandError)
  })

  test('list and unlist accept a day the market is closed', () => {
    expect(run(emptyState(), { cmd: 'list', ticker: 'STGB', on: '2026-12-19', ratio: '2:1' }).listed).toHaveLength(1)
  })

  test('parseCommand defaults on to today and refuses a bad date', () => {
    expect(parseCommand({ cmd: 'quiet', ticker: 'stga' }, TODAY)).toEqual({ cmd: 'quiet', ticker: 'STGA', on: TODAY })
    expect(parseCommand({ cmd: 'jump', ticker: 'STGA', ratio: '2:1', on: '2026-12-23' }, TODAY)).toEqual({
      cmd: 'jump', ticker: 'STGA', on: '2026-12-23', numerator: 2, denominator: 1,
    } satisfies Command)
    expect(() => parseCommand({ cmd: 'quiet', ticker: 'STGA', on: '2026-02-30' }, TODAY)).toThrow(/not a date/)
    expect(() => parseCommand({ cmd: 'quiet', ticker: 'STGA', on: 'tomorrow' }, TODAY)).toThrow(CommandError)
    expect(() => parseCommand({ cmd: 'fly', ticker: 'STGA' }, TODAY)).toThrow(/unknown command/)
    expect(() => parseCommand({ cmd: 'jump', ticker: 'STGA' }, TODAY)).toThrow(/needs the ratio/)
    expect(() => parseCommand(null, TODAY)).toThrow(CommandError)
  })

  test('the status names every step and the last time the app asked', () => {
    const state = run(run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'list', ticker: 'STGB', ratio: '3:1' }), { cmd: 'quiet', ticker: 'STGC' })
    const text = statusText(state, new Map([['STGA', Date.parse('2026-12-22T10:10:00Z')]]), TODAY)
    expect(text).toContain('today 2026-12-22')
    expect(text).toContain('STGA  quiet: none; splits: 2026-12-22 2:1 jump only; drift 1; last asked by the app at 2026-12-22T10:10:00.000Z')
    expect(text).toContain('STGC  quiet: 2026-12-22; splits: none; drift 1; never asked by the app')
    expect(text).toContain('split list adds: STGB 2026-12-22 3:1')
  })
})

describe('the state stores', () => {
  test('fileStore saves and loads, starts empty without a file and refuses a damaged one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stgmkt-'))
    const path = join(dir, 'state.json')
    const store = fileStore(path)
    expect(store.load()).toEqual(emptyState())
    const state = run(run(emptyState(), { cmd: 'jump', ticker: 'STGA', ratio: '2:1' }), { cmd: 'list', ticker: 'STGB', ratio: '2:1' })
    store.save(state)
    expect(fileStore(path).load()).toEqual(state)

    writeFileSync(path, '{')
    expect(() => store.load()).toThrow(/damaged/)
    expect(readFileSync(path, 'utf8')).toBe('{')
    writeFileSync(path, '{"tickers":{"STGA":{"quiet":"x"}},"listed":[]}')
    expect(() => store.load()).toThrow(`the state file ${path} is damaged; move it away to start empty`)
  })

  test('the default state file is a file at the repository root, not in the temp folder', () => {
    expect(DEFAULT_STATE_FILE).toBe(join(import.meta.dir, '..', '.staging-market-state.json'))
    expect(DEFAULT_STATE_FILE.startsWith(tmpdir())).toBe(false)
    expect(readFileSync(join(import.meta.dir, '..', '.gitignore'), 'utf8').split('\n')).toContain('.staging-market-state.json')
  })

  test('stateFileLine says whether the file was loaded or none was found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stgmkt-'))
    const path = join(dir, 'state.json')
    expect(stateFileLine(path, false)).toBe(`found no state file at ${path}; starting empty`)
    expect(stateFileLine(path, true)).toBe(`loaded the state file ${path}`)
  })

  test('memoryStore keeps the last saved state', () => {
    const store = memoryStore()
    expect(store.load()).toEqual(emptyState())
    const state = run(emptyState(), { cmd: 'drift', ticker: 'STGA', factor: 2 })
    store.save(state)
    expect(store.load()).toBe(state)
  })
})
