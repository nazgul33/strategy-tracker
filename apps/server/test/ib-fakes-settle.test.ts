import { makePriceSplitFake } from './day-fakes'
import { makeIbFakes } from './ib-fakes'
import { settleRepoCases } from './ib-settle-repo-cases'

settleRepoCases('fake settle records', async () => {
  const f = makeIbFakes()
  return { ...f.repos, priceSplitRepo: makePriceSplitFake([], undefined, f.closeIn).priceSplitRepo }
})
