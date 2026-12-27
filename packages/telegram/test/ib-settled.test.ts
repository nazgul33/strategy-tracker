import { describe, test, expect } from 'bun:test'
import { t } from '../src/i18n'

describe('the answers to the "Filled as assumed" button', () => {
  const run = { name: 'Tq', ticker: 'TQQQ' }
  test('the button named in the refusal is the button under the orders message', () => {
    for (const lang of ['en', 'ko'] as const) expect(t('ib-settled-with-later', lang, run)).toContain(`"${t('ib-btn-filled-assumed', lang)}"`)
  })
})
