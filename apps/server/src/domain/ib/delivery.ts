import type { NoticeResult } from '../../wire/broadcast'
import type { IbDelivery } from './repo-types'

/** 'web' with no allowed chat; else 'telegram' when at least one chat got every part, 'none' otherwise. */
export function deliveryOf(allowedChats: number, res: Pick<NoticeResult, 'delivered'>): IbDelivery {
  if (allowedChats === 0) return 'web'
  return res.delivered > 0 ? 'telegram' : 'none'
}
