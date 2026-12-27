import { describe, expect, test } from 'bun:test'
import { MERITZ_INFO, MPOP_INFO } from '@st/brokers'
import { parseAccountInput } from '../src/domain/broker/account-input'

const ADD = { mode: 'add', platforms: [MERITZ_INFO, MPOP_INFO] } as const
const EDIT = { mode: 'edit', info: MERITZ_INFO } as const
const GOOD = { appKey: 'KEY-1', appSecret: 'SECRET-1', macAddress: '00-11-22-33-44-55' }
const body = (over: Record<string, unknown> = {}) => ({
  nickname: 'Main US', platform: 'meritz', accountNumber: '12345678', credentials: GOOD, ...over,
})

describe('parseAccountInput', () => {
  test('an accepted input is read trimmed; on edit a blank credential or number is absent', () => {
    const added = { nickname: 'Main US', platform: 'meritz', accountNumber: '12345678', credentials: GOOD }
    const cases: [unknown, typeof ADD | typeof EDIT, object][] = [
      [body({ nickname: '  Main US  ', credentials: { ...GOOD, appKey: ' KEY-1 ' } }), ADD, added],
      [body({ accountNumber: '12-3456 78' }), ADD, added],
      [body({ credentials: { ...GOOD, appKey: 'k'.repeat(256) } }), ADD, { ...added, credentials: { ...GOOD, appKey: 'k'.repeat(256) } }],
      [body({ nickname: 'n'.repeat(64) }), ADD, { ...added, nickname: 'n'.repeat(64) }],
      [{ nickname: 'New', accountNumber: '', credentials: { appKey: '', appSecret: '', macAddress: 'AA' } }, EDIT, { nickname: 'New', credentials: { macAddress: 'AA' } }],
      [{}, EDIT, { credentials: {} }],
      ['x', EDIT, { credentials: {} }],
    ]
    for (const [input, mode, read] of cases) expect([input, parseAccountInput(input, mode)]).toEqual([input, read] as never)
  })

  test('a refused input names its error and, for a credential, the field', () => {
    const number = { error: 'invalid-account-number' }
    const nickname = { error: 'invalid-nickname' }
    const platform = { error: 'invalid-platform' }
    const field = (name: string) => ({ error: 'invalid-credential', field: name })
    const cases: [unknown, typeof ADD | typeof EDIT, object][] = [
      [body({ accountNumber: '12345' }), ADD, number],
      [body({ accountNumber: '1234567a' }), ADD, number],
      [body({ accountNumber: undefined }), ADD, number],
      [body({ platform: 'mpop' }), ADD, platform],
      [body({ platform: 'nope' }), ADD, platform],
      [{ platform: 'mpop' }, ADD, platform],
      [null, ADD, platform],
      [['x'], ADD, platform],
      [{ platform: 'meritz' }, EDIT, { error: 'immutable-field' }],
      [body({ credentials: { ...GOOD, other: 'x' } }), ADD, field('other')],
      [body({ credentials: { ...GOOD, appKey: 'k'.repeat(257) } }), ADD, field('appKey')],
      [body({ credentials: { ...GOOD, appKey: 5 } }), ADD, field('appKey')],
      [body({ credentials: { ...GOOD, appSecret: '  ' } }), ADD, field('appSecret')],
      [body({ credentials: { appKey: 'a', appSecret: 'b' } }), ADD, field('macAddress')],
      [body({ credentials: undefined }), ADD, field('appKey')],
      [body({ nickname: 'n'.repeat(65) }), ADD, nickname],
      [body({ nickname: '   ' }), ADD, nickname],
      [body({ nickname: 'a\nb' }), ADD, nickname],
      [{ nickname: '' }, EDIT, nickname],
    ]
    for (const [input, mode, refused] of cases) expect([input, parseAccountInput(input, mode)]).toEqual([input, refused] as never)
  })
})
