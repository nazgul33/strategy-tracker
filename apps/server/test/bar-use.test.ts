import { describe, expect, test } from 'bun:test'
import { barUseStep, removeOn, type BarUse, type BarUseStep } from '../src/domain/bar-use'

const TODAY = '2027-03-01'
const cases: [string, BarUse, boolean, BarUseStep][] = [
  ['in use', { simUsedOn: null, usedOn: '2026-01-01', removalToldOn: '2027-02-01' }, true, { do: 'in-use' }],
  ['never stamped', { simUsedOn: null, usedOn: null, removalToldOn: null }, false, { do: 'start' }],
  ['52 days', { simUsedOn: null, usedOn: '2027-01-08', removalToldOn: null }, false, { do: 'wait' }],
  ['53 days', { simUsedOn: null, usedOn: '2027-01-07', removalToldOn: null }, false, { do: 'tell', lastUse: '2027-01-07', removeOn: '2027-03-08' }],
  ['90 days, not told', { simUsedOn: null, usedOn: '2026-12-01', removalToldOn: null }, false, { do: 'tell', lastUse: '2026-12-01', removeOn: '2027-03-08' }],
  ['the later of the two days', { simUsedOn: '2027-02-20', usedOn: '2026-12-01', removalToldOn: null }, false, { do: 'wait' }],
  ['a sim day alone', { simUsedOn: '2027-01-07', usedOn: null, removalToldOn: null }, false, { do: 'tell', lastUse: '2027-01-07', removeOn: '2027-03-08' }],
  ['told 7 days ago, 60 days', { simUsedOn: null, usedOn: '2026-12-31', removalToldOn: '2027-02-22' }, false, { do: 'remove', lastUse: '2026-12-31' }],
  ['told 6 days ago', { simUsedOn: null, usedOn: '2026-12-31', removalToldOn: '2027-02-23' }, false, { do: 'wait' }],
  ['told, 59 days', { simUsedOn: null, usedOn: '2027-01-01', removalToldOn: '2027-02-20' }, false, { do: 'wait' }],
  ['told today', { simUsedOn: null, usedOn: '2027-01-07', removalToldOn: '2027-03-01' }, false, { do: 'wait' }],
]

describe('barUseStep', () => {
  test.each(cases)('%s', (_name, row, inUse, step) => {
    expect(barUseStep(row, inUse, TODAY)).toEqual(step)
  })
})

describe('removeOn', () => {
  test('is the later of last use + 60 and the telling + 7', () => {
    expect(removeOn({ simUsedOn: null, usedOn: '2027-01-07', removalToldOn: '2027-03-01' })).toBe('2027-03-08')
    expect(removeOn({ simUsedOn: null, usedOn: '2026-12-01', removalToldOn: '2027-03-01' })).toBe('2027-03-08')
    expect(removeOn({ simUsedOn: null, usedOn: '2027-01-20', removalToldOn: '2027-03-16' })).toBe('2027-03-23')
    expect(removeOn({ simUsedOn: '2027-01-20', usedOn: '2026-12-01', removalToldOn: '2027-03-01' })).toBe('2027-03-21')
    expect(removeOn({ simUsedOn: null, usedOn: '2027-01-07', removalToldOn: null })).toBeNull()
  })
})
