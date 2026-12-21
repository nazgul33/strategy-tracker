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
  test('a good add is accepted and trimmed', () => {
    const r = parseAccountInput(body({ nickname: '  Main US  ', credentials: { ...GOOD, appKey: ' KEY-1 ' } }), ADD)
    expect(r).toEqual({ nickname: 'Main US', platform: 'meritz', accountNumber: '12345678', credentials: GOOD })
  })

  test('hyphens and spaces are stripped from the account number', () => {
    expect(parseAccountInput(body({ accountNumber: '12-3456 78' }), ADD)).toMatchObject({ accountNumber: '12345678' })
  })

  test('an account number of 5 digits or with letters is invalid', () => {
    expect(parseAccountInput(body({ accountNumber: '12345' }), ADD)).toEqual({ error: 'invalid-account-number' })
    expect(parseAccountInput(body({ accountNumber: '1234567a' }), ADD)).toEqual({ error: 'invalid-account-number' })
    expect(parseAccountInput(body({ accountNumber: undefined }), ADD)).toEqual({ error: 'invalid-account-number' })
  })

  test('mpop and an unknown platform are refused on add', () => {
    expect(parseAccountInput(body({ platform: 'mpop' }), ADD)).toEqual({ error: 'invalid-platform' })
    expect(parseAccountInput(body({ platform: 'nope' }), ADD)).toEqual({ error: 'invalid-platform' })
    expect(parseAccountInput({ platform: 'mpop' }, ADD)).toEqual({ error: 'invalid-platform' })
  })

  test('a platform on edit is immutable', () => {
    expect(parseAccountInput({ platform: 'meritz' }, EDIT)).toEqual({ error: 'immutable-field' })
  })

  test('a credential the platform does not list is refused by name', () => {
    expect(parseAccountInput(body({ credentials: { ...GOOD, other: 'x' } }), ADD)).toEqual({ error: 'invalid-credential', field: 'other' })
  })

  test('a value over maxLength is refused', () => {
    expect(parseAccountInput(body({ credentials: { ...GOOD, appKey: 'k'.repeat(257) } }), ADD)).toEqual({ error: 'invalid-credential', field: 'appKey' })
    expect(parseAccountInput(body({ credentials: { ...GOOD, appKey: 'k'.repeat(256) } }), ADD)).toMatchObject({ platform: 'meritz' })
  })

  test('a blank or missing credential is refused on add', () => {
    expect(parseAccountInput(body({ credentials: { ...GOOD, appSecret: '  ' } }), ADD)).toEqual({ error: 'invalid-credential', field: 'appSecret' })
    expect(parseAccountInput(body({ credentials: { appKey: 'a', appSecret: 'b' } }), ADD)).toEqual({ error: 'invalid-credential', field: 'macAddress' })
    expect(parseAccountInput(body({ credentials: undefined }), ADD)).toMatchObject({ error: 'invalid-credential' })
    expect(parseAccountInput(body({ credentials: { ...GOOD, appKey: 5 } }), ADD)).toEqual({ error: 'invalid-credential', field: 'appKey' })
  })

  test('on edit a blank credential and a blank number are kept, which means absent', () => {
    const r = parseAccountInput({ nickname: 'New', accountNumber: '', credentials: { appKey: '', appSecret: '', macAddress: 'AA' } }, EDIT)
    expect(r).toEqual({ nickname: 'New', credentials: { macAddress: 'AA' } })
    expect(parseAccountInput({}, EDIT)).toEqual({ credentials: {} })
  })

  test('a nickname over 64 characters, an empty one and one with a control character are invalid', () => {
    expect(parseAccountInput(body({ nickname: 'n'.repeat(65) }), ADD)).toEqual({ error: 'invalid-nickname' })
    expect(parseAccountInput(body({ nickname: 'n'.repeat(64) }), ADD)).toMatchObject({ platform: 'meritz' })
    expect(parseAccountInput(body({ nickname: '   ' }), ADD)).toEqual({ error: 'invalid-nickname' })
    expect(parseAccountInput(body({ nickname: 'a\nb' }), ADD)).toEqual({ error: 'invalid-nickname' })
    expect(parseAccountInput({ nickname: '' }, EDIT)).toEqual({ error: 'invalid-nickname' })
  })

  test('a body that is not an object reads as an empty one', () => {
    expect(parseAccountInput(null, ADD)).toEqual({ error: 'invalid-platform' })
    expect(parseAccountInput(['x'], ADD)).toEqual({ error: 'invalid-platform' })
    expect(parseAccountInput('x', EDIT)).toEqual({ credentials: {} })
  })
})
