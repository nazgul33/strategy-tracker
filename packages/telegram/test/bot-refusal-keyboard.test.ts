import { describe, expect, test } from 'bun:test'
import { buildSplitCalendarRefusalKeyboard } from '../src/bot'

describe('buildSplitCalendarRefusalKeyboard', () => {
  test('the keyboard is one row: accept sc:a:<token>, keep sc:k:<token>', () => {
    expect(buildSplitCalendarRefusalKeyboard('0123456789ab', { accept: 'Accept the new list', keep: 'Keep refusing' })).toEqual({
      inline_keyboard: [[
        { text: 'Accept the new list', callback_data: 'sc:a:0123456789ab' },
        { text: 'Keep refusing', callback_data: 'sc:k:0123456789ab' },
      ]],
    })
  })

  test('both callback data stay within Telegram\'s 64 bytes', () => {
    for (const row of buildSplitCalendarRefusalKeyboard('0123456789ab', { accept: 'a', keep: 'k' }).inline_keyboard) {
      for (const b of row) expect(new TextEncoder().encode(b.callback_data).length).toBeLessThanOrEqual(64)
    }
  })
})
