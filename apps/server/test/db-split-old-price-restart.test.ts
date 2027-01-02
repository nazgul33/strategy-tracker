// A run told that the price of today does not fit its split, then a restart: the list that comes says why it is late, from the stored rows
// alone. Two processes over one database (`boot`), so the second keeps nothing the first held in memory.
import { test, expect, beforeAll } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { describeIf } from './db-gate'
import { rows, withScratch } from './scratch-db-fixture'
import { boot, type BootReport } from './server-boot'

const TIMEOUT = 120_000
const DAY = '2027-02-10'
const ny = (hm: string) => new Date(`${DAY}T${hm}:00-05:00`).toISOString()
const named = { name: 'soxl', ticker: 'SOXL' }

const NOTICE = `SELECT kind, price FROM ib_day_notices WHERE run_id = 1 AND trade_date = '${DAY}'`
const LIST_ROWS = `SELECT part, voided FROM ib_day_plans WHERE run_id = 1 AND trade_date = '${DAY}' ORDER BY part`

describeIf('a restart between a blocking price and its late list (db)', () => {
  let before: BootReport, after: BootReport
  let told: { notices: unknown[]; parts: unknown[] }, sent: { parts: unknown[] }

  beforeAll(async () => {
    await withScratch(async (db, url) => {
      await applyMigrations(db)
      const repos = getRepos(db)
      await repos.settingsRepo.set('splitHoldFrom', '2027-01-01')
      await repos.settingsRepo.set('splitPauseFrom', '2027-01-01')
      const id = await repos.ibRunRepo.create({ ...defaultIbSettings('SOXL', 1_000_000), ...named, costPpm: 0, startDate: '2027-02-09' })
      await repos.ibFillRepo.insert({
        runId: id, side: 'buy', shares: 30, price: 1_201_000n, fee: 0, filledOn: '2027-02-09', source: 'manual', orderKind: null, orderPrice: null,
      })
      // The close is in the terms from after the 2-for-1 from the record on; the price of today still the one from before.
      const closes = { SOXL: '60.05' }
      before = await boot({
        url, closes, prices: { SOXL: '120.10' }, at: ny('10:00'), steps: [
          { run: 'record', at: ny('10:00'), ticker: 'SOXL', split: { date: DAY, numerator: 2, denominator: 1 } },
          { run: 'press', at: ny('11:00'), button: `sp:r:${id}:${DAY}` },
          { run: 'retry', at: ny('11:30') },
        ],
      })
      told = { notices: await rows(db, NOTICE), parts: await rows(db, LIST_ROWS) }
      after = await boot({ url, closes, prices: { SOXL: '60.40' }, at: ny('11:45'), steps: [{ run: 'start-up', at: ny('11:45') }, { run: 'retry', at: ny('12:00') }] })
      sent = { parts: await rows(db, LIST_ROWS) }
    })
  }, TIMEOUT)

  test('the first server tells him of the price and stores it, with no list', () => {
    const [pause] = before.sends
    expect(pause!.buttons).toEqual([`sp:r:1:${DAY}`])
    const message = t('ib-no-orders-old-price', 'en', {
      ...named, date: DAY, before: '60.05', after: '120.10', next: t('ib-old-price-again', 'en', { until: '15:00' }),
    })
    expect(before.sends.filter((s) => s.text === message)).toHaveLength(1)
    expect(told).toEqual({ notices: [{ kind: 'old-price', price: 1_201_000 }], parts: [] })
  })

  test('the second server\'s first pass sends the list, headed by why it is late and the stored price, once', () => {
    const late = t('ib-late-old-price', 'en', { before: '$120.10', after: '$60.40' })
    expect(after.sends).toHaveLength(1)
    const lines = after.sends[0]!.text.split('\n')
    expect(lines[0]).toBe(late)
    expect(lines).toContain(t('ib-orders-head', 'en', { ...named, date: DAY, cycle: 1 }))
    expect(after.logs).toContain('ib morning (start-up): 1 sent, 0 paused, 0 skipped, 0 waiting, 0 failed')
    expect(sent.parts).toEqual([{ part: 'limit', voided: 0 }, { part: 'close', voided: 0 }])
  })
})
