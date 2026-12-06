import type { RecordedContext } from '../src/market/splits'

// The context a recorder hands `onRecorded`, for the tests that call a step by hand.
export const ctxOf = (replacedOwner: boolean, more: Partial<RecordedContext> = {}): RecordedContext =>
  ({ replacedOwner, refreshed: true, announce: true, alone: false, older: [], amendedFrom: null, ...more })
