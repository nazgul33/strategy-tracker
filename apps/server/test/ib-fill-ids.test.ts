import { test, expect } from 'bun:test'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { WOULD_BE_FILL_ID } from '../src/domain/ib/entry'

test('the id of a would-be fill is below the assumed ids, so it sorts before every assumed fill of its day', () => {
  expect(WOULD_BE_FILL_ID).toBeLessThan(ASSUMED_FILL_ID_BASE)
  expect(WOULD_BE_FILL_ID).toBeGreaterThan(0)
})
