// Fixtures of the split pause (wire-shaped, "The wire" of the split pause plan). Pure data, no runtime imports.
import type { CancelListDto, JumpSeenDto, OpenSplitDto, OutOrderDto, TodayAnswerDto } from '../api.splitpause.types';

export const openSplit = (over: Partial<OpenSplitDto> = {}): OpenSplitDto => ({
  effectiveOn: '2026-12-08', found: 'due', numerator: 2, denominator: 1, seen: null, question: true, ...over,
});

/** 120.10 on the 7th against 60.40 on the 8th: a move that fits a 2-for-1. */
export const JUMP_SEEN: JumpSeenDto = {
  before: '1201000', beforeOn: '2026-12-07', after: '604000', afterOn: '2026-12-08', afterAt: null, ratioNum: 2, ratioDen: 1,
};

export const JUMP_SPLIT: OpenSplitDto = openSplit({ found: 'jump', numerator: null, denominator: null, seen: JUMP_SEEN });

export const PAUSE_LINE = 'Paused: split 2 for 1, not answered';
export const STAYS_TEXT = 'You had paused this run yourself. It stays paused until you resume it.';

export const BUY_LOC: OutOrderDto = { side: 'buy', type: 'loc', shares: 14, price: '612000', then: { shares: 28, price: '306000' } };
export const SELL_LIMIT: OutOrderDto = { side: 'sell', type: 'limit', shares: 30, price: '660000', then: null };

/** The orders of an MR day as the pause message names them: "BUY LOC 25 @ 39.99, SELL LOC 25 @ 40.09". */
export const CANCEL_LIST: CancelListDto = {
  orders: [
    { side: 'buy', type: 'loc', shares: 25, price: '399900', then: null },
    { side: 'sell', type: 'loc', shares: 25, price: '400900', then: null },
  ],
  unreadable: false,
};
export const CANCEL_LINES = ['BUY LOC 25 @ 39.99', 'SELL LOC 25 @ 40.09'];
export const CANCEL_UNREADABLE: CancelListDto = { orders: [], unreadable: true };

export const TODAY_SENT: TodayAnswerDto = { kind: 'sent', same: false };
export const TODAY_FILL: TodayAnswerDto = {
  kind: 'fill', fills: [{ side: 'sell', shares: 30, price: '660000', waiting: false }], voided: [BUY_LOC], numerator: 2, denominator: 1,
};
