import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { IB_PREV, IB_TODAY, addIbRun, ibFill } from './ib-day-fixture'
import { lastState, premarketSetup } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the IB passes replace provisional orders once the day\'s price is stored', () => {
  test('no price at 04:30: nothing stored, a morning row with provisional: true, the message with ib-provisional', async () => {
    const s = await premarketSetup()
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1 })
    expect(s.f.ib.refs).toEqual([])
    expect(s.kinds()).toEqual(['morning'])
    expect(lastState(s.f, s.runId).provisional).toBe(true)
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(t('ib-provisional', 'en'))
    expect(s.sent[0]).toContain('Reference price: $10.00 (the last close, provisional)')
  })

  test('a price at 05:00: the step stores it and sends one resend row; the 06:00 and 07:00 passes send nothing', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(lastState(s.f, s.runId).provisional).toBe(false)
    expect(s.sent).toHaveLength(2)
    const lines = s.sent[1]!.split('\n')
    expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
    expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[1]).toContain(t('ib-ref-premarket', 'en', { price: '$10.10' }))
    expect(s.sent[1]).toContain('$11.11')
    expect(await s.pass('06:00')).toEqual(NONE)
    expect(await s.pass('07:00', true)).toBe('idle')
    expect(s.sent).toHaveLength(2)
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(await s.sentNow()).toBe('same')
  })

  test('call B, the order: run A sent provisional at 04:30 and run B created at 04:45 on the same ticker; at 05:00 the step stores before the loop, replaces A once, the loop plans B final', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.at('04:45')
    const b = await addIbRun(s.f, 'TQQQ', 'T2')
    const before = s.preCalls.length
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual({ ...NONE, sent: 1 })
    expect(s.preCalls.length - before).toBe(1)
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(lastState(s.f, b).provisional).toBe(false)
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]!.split('\n')[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[2]).not.toContain(t('ib-orders-replace', 'en'))
  })

  test('a paused run on the ticker gets nothing but its paused row; the active one is replaced', async () => {
    const s = await premarketSetup()
    const paused = await addIbRun(s.f, 'TQQQ', 'T2')
    await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    await s.pass('04:30')
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual({ ...NONE, paused: 1 })
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(paused)).toEqual(['paused'])
    expect(s.sent).toHaveLength(2)
  })

  test('call B: a reference stored at 04:45 (as the button stores it) makes the 05:00 pass send nothing, whatever the plan', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.at('04:45')
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })

  test('the same lines: a price equal to the last close is stored at 05:00 and nothing is sent; a late fill typed at 06:30 changes the plan; the 07:00 pass sends nothing', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.price.value = 100_000n
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toHaveLength(1)
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('same')
    s.at('06:30')
    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    expect(await s.pass('07:00', true)).toBe('idle')
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })

  test('no price all morning: one morning message, nothing stored; the provider is asked once in every early pass (the step\'s request only) and not at 07:00', async () => {
    const s = await premarketSetup()
    const asked: number[] = []
    for (const hhmm of ['04:30', '05:00', '06:00']) {
      await s.pass(hhmm)
      asked.push(s.preCalls.length)
    }
    expect(asked).toEqual([1, 2, 3])
    expect(await s.pass('07:00', true)).toBe('idle') // every run is served: no request
    expect(s.preCalls).toHaveLength(3)
    expect(s.sent).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([])
  })
})
