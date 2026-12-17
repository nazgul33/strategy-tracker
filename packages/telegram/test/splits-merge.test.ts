import { expect, test } from 'bun:test'
import { renderIbSplitMerged, renderIbSplitMergeAsk } from '../src/splits'

const v = { ticker: 'TQQQ', num: 2, den: 1, ownerOn: '2026-12-03', providerOn: '2026-12-04' }

test('the merged notice, in English and Korean', () => {
  expect(renderIbSplitMerged(v, 'en')).toBe('TQQQ: the 2-for-1 split you entered for 2026-12-03 is the provider\'s split of 2026-12-04. The answers moved to 2026-12-04 and your entry was removed.')
  expect(renderIbSplitMerged(v, 'ko')).toBe('TQQQ: 2026-12-03자로 직접 입력한 2대 1 분할은 가격 제공처가 보고한 2026-12-04의 분할과 같습니다. 답을 2026-12-04자로 옮기고 직접 입력한 분할은 삭제했습니다.')
})

test('the merge question, in English and Korean', () => {
  expect(renderIbSplitMergeAsk(v, 'en')).toBe('TQQQ: the provider reports a 2-for-1 split on 2026-12-04, and you entered one for 2026-12-03. Both count, and no orders go out for the runs on this ticker, until you decide on a run\'s page whether they are the same split.')
  expect(renderIbSplitMergeAsk(v, 'ko')).toBe('TQQQ: 가격 제공처가 2026-12-04에 2대 1 분할을 보고했고, 2026-12-03자로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다.')
})
