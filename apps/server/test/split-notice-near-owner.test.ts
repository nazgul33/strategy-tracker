import { describe, test, expect } from 'bun:test'
import { HEAD, HINT, logged, NONE, setup, SPLIT, type Opts } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

// SPLIT is the provider's 2-for-1 of Tuesday 2026-12-08. Trading days around it: 12-01 is the fifth before, 11-30 the sixth;
// 12-15 is the fifth after, 12-16 the sixth.
const near = (date: string) => `A split entered by hand is recorded for ${date}. If it is the same split, take its answers back and remove it, or it counts twice.`
const owner = (effectiveOn: string) => ({ effectiveOn, source: 'owner' as const })

async function textOf(o: Opts, replacedOwner = false): Promise<string> {
  const s = setup(o)
  await s.notice(SPLIT, ctxOf(replacedOwner))
  return s.sent[0]![1]
}

describe('makeSplitNotice: a record that is not announced', () => {
  test('announce false: the notice sends and stores nothing', async () => {
    const s = setup({ ib: [{ id: 200001, name: 'Ib active', ticker: 'TQQQ', status: 'active' }] })
    await s.notice(SPLIT, ctxOf(false, { announce: false }))
    expect(s.sent).toEqual([])
    expect(s.rows).toEqual([])
  })
})

describe('makeSplitNotice: an owner\'s split recorded near the provider\'s', () => {
  test('within five trading days before or after, the notice ends with a line naming its day', async () => {
    for (const day of ['2026-12-01', '2026-12-07', '2026-12-09', '2026-12-15']) {
      expect([day, await textOf({ recorded: [owner(day)] })]).toEqual([day, [HEAD, NONE, near(day)].join('\n')])
    }
  })

  test('six trading days away, no line', async () => {
    for (const day of ['2026-11-30', '2026-12-16']) expect([day, await textOf({ recorded: [owner(day)] })]).toEqual([day, `${HEAD}\n${NONE}`])
  })

  test('an owner\'s split dated a weekend day, recorded before the entry refused one, counts by the trading days between', async () => {
    // Saturday 2026-12-05 to Tuesday 2026-12-08 is two trading days; from Saturday 2026-11-28 it is seven
    expect(await textOf({ recorded: [owner('2026-12-05')] })).toBe([HEAD, NONE, near('2026-12-05')].join('\n'))
    expect(await textOf({ recorded: [owner('2026-11-28')] })).toBe(`${HEAD}\n${NONE}`)
  })

  test('the nearest of several is named, the earlier one on a tie; a provider\'s split nearby is not', async () => {
    expect(await textOf({ recorded: [owner('2026-12-01'), owner('2026-12-10'), owner('2026-12-15')] })).toBe([HEAD, NONE, near('2026-12-10')].join('\n'))
    expect(await textOf({ recorded: [owner('2026-12-07'), owner('2026-12-09')] })).toBe([HEAD, NONE, near('2026-12-07')].join('\n'))
    expect(await textOf({ recorded: [{ effectiveOn: '2026-12-07', source: 'provider' }] })).toBe(`${HEAD}\n${NONE}`)
  })

  test('a record that replaced an owner\'s split has no such line', async () => {
    const text = await textOf({ recorded: [owner('2026-12-07')] }, true)
    expect(text.split('\n')).toEqual([
      'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.',
      NONE,
    ])
  })

  test('the line comes last, after the run lines, and in Korean', async () => {
    const ib = [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }]
    expect(await textOf({ ib, recorded: [owner('2026-12-07')] })).toBe([HEAD, `IB runs assume it until you answer: #200001 Tq.${HINT}`, near('2026-12-07')].join('\n'))
    expect((await textOf({ ib, lang: 'ko', recorded: [owner('2026-12-07')] })).split('\n').at(-1)).toBe(
      '직접 입력한 분할이 2026-12-07에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.',
    )
  })

  test('when the recorded splits cannot be read, the notice goes out without the line and the failure is logged', async () => {
    const s = setup({ recorded: [owner('2026-12-07')], failSplits: true })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['[splits] split notice: the recorded splits could not be read:', 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent).toEqual([['c1', `${HEAD}\n${NONE}`]])
  })
})
