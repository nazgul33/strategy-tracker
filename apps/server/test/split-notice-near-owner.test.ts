import { describe, test, expect } from 'bun:test'
import { HEAD, logged, NONE, setup, SPLIT, type Opts } from './split-notice-fixture'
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

describe('makeSplitNotice: an owner\'s split recorded near the provider\'s', () => {
  // `named`: the day the line names, or null for no line
  test.each<{ why: string; recorded: NonNullable<Opts['recorded']>; named: string | null }>([
    { why: 'five trading days before', recorded: [owner('2026-12-01')], named: '2026-12-01' },
    { why: 'one before', recorded: [owner('2026-12-07')], named: '2026-12-07' },
    { why: 'one after', recorded: [owner('2026-12-09')], named: '2026-12-09' },
    { why: 'five after', recorded: [owner('2026-12-15')], named: '2026-12-15' },
    { why: 'six before', recorded: [owner('2026-11-30')], named: null },
    { why: 'six after', recorded: [owner('2026-12-16')], named: null },
    // an owner's split dated a weekend day (recorded before the entry refused one): Saturday 12-05 is two trading days off, Saturday 11-28 seven
    { why: 'a Saturday counted by the trading days between, near', recorded: [owner('2026-12-05')], named: '2026-12-05' },
    { why: 'a Saturday counted by the trading days between, far', recorded: [owner('2026-11-28')], named: null },
    { why: 'the nearest of several', recorded: [owner('2026-12-01'), owner('2026-12-10'), owner('2026-12-15')], named: '2026-12-10' },
    { why: 'the earlier one on a tie', recorded: [owner('2026-12-07'), owner('2026-12-09')], named: '2026-12-07' },
    { why: 'a provider\'s split nearby', recorded: [{ effectiveOn: '2026-12-07', source: 'provider' }], named: null },
  ])('$why', async ({ recorded, named }) => {
    expect(await textOf({ recorded })).toBe([HEAD, NONE, ...(named === null ? [] : [near(named)])].join('\n'))
  })

  test('a record that replaced an owner\'s split has no such line', async () => {
    const text = await textOf({ recorded: [owner('2026-12-07')] }, true)
    expect(text.split('\n')).toEqual([
      'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.',
      NONE,
    ])
  })

  test('when the recorded splits cannot be read, the notice goes out without the line and the failure is logged', async () => {
    const s = setup({ recorded: [owner('2026-12-07')], failSplits: true })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['[splits] split notice: the recorded splits could not be read:', 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent).toEqual([['c1', `${HEAD}\n${NONE}`]])
  })
})
