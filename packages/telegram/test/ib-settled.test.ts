import { describe, test, expect } from 'bun:test'
import { t, type MsgKey } from '../src/i18n'

describe('the answers to the "Filled as assumed" button', () => {
  const run = { name: 'Tq', ticker: 'TQQQ' }
  test.each<[MsgKey, Record<string, string | number>, string, string]>([
    [
      'ib-settled', { ...run, list: '2026-12-07 (2 fills)' },
      'Tq  TQQQ — Booked as assumed: 2026-12-07 (2 fills).',
      'Tq  TQQQ — 가정대로 기록했습니다: 2026-12-07 (2 fills).',
    ],
    ['ib-settled-item', { date: '2026-12-07', n: 2 }, '2026-12-07 (2 fills)', '2026-12-07 (체결 2건)'],
    ['ib-settled-item-one', { date: '2026-12-07' }, '2026-12-07 (1 fill)', '2026-12-07 (체결 1건)'],
    ['ib-settled-item-none', { date: '2026-12-07' }, '2026-12-07 (nothing filled)', '2026-12-07 (체결 없음)'],
    [
      'ib-settled-left', { list: '2026-12-03, 2026-12-04' },
      'Left for you to book on the run page: 2026-12-03, 2026-12-04.',
      '런 페이지에서 직접 기록하도록 남겨 둔 날: 2026-12-03, 2026-12-04.',
    ],
    [
      'ib-settled-nothing', { ...run, date: '2026-12-07' },
      'Tq  TQQQ — Nothing is left to book as assumed up to 2026-12-07.',
      'Tq  TQQQ — 2026-12-07까지 가정대로 기록할 것이 남아 있지 않습니다.',
    ],
    ['ib-settled-gone', {}, 'There is nothing to book as assumed any more.', '가정대로 기록할 것이 더 이상 없습니다.'],
    [
      'ib-settled-with-later', run,
      'Tq  TQQQ — These days can only be booked together with the later assumed days. Use "Filled as assumed" under the newest orders message, or settle on the run page.',
      'Tq  TQQQ — 이 날들은 그 뒤의 체결 여부를 가정하고 있는 날들과 함께여야만 기록할 수 있습니다. 가장 최근 주문 메시지 아래의 "가정대로 체결"을 누르거나 런 페이지에서 확정하세요.',
    ],
    [
      'ib-settled-flagged-first', run,
      'Tq  TQQQ — Not booked. Some days could not be assumed, and booking the others first would change the figures. Book those days on the run page first.',
      'Tq  TQQQ — 기록하지 않았습니다. 가정하지 못한 날이 있어, 다른 날을 먼저 기록하면 수치가 달라집니다. 런 페이지에서 그 날들을 먼저 기록하세요.',
    ],
    ['ib-settle-failed', {}, 'That did not work. Settle on the run page.', '처리하지 못했습니다. 런 페이지에서 확정하세요.'],
    [
      'ib-orders-replace', {},
      'These replace the orders sent earlier today.',
      '이 주문은 오늘 앞서 보낸 주문을 대체합니다.',
    ],
  ])('%s', (key, params, en, ko) => {
    expect(t(key, 'en', params)).toBe(en)
    expect(t(key, 'ko', params)).toBe(ko)
  })

  test('the button named in the refusal is the button under the orders message', () => {
    for (const lang of ['en', 'ko'] as const) expect(t('ib-settled-with-later', lang, run)).toContain(`"${t('ib-btn-filled-assumed', lang)}"`)
  })
})
