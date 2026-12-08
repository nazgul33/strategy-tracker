// Fixtures of the cycle-end refusals (409 `ib-cycle-ends`, 422 `ib-cycle-end-blocked`) and what the web says about them.
import type { IbCycleEndDto } from '../api.ib.types';

export const CYCLE_ENDS_BODY = {
  error: 'ib-cycle-ends',
  endsOn: '2026-12-10',
  seq: 2,
  token: '0123456789ab',
  leaves: [] as string[],
  book: [
    {
      date: '2026-12-08',
      fills: [
        { side: 'sell', kind: 'take-profit', shares: 6, price: '730400' },
        { side: 'buy', kind: 'main', shares: 3, price: '600000' },
      ],
    },
    { date: '2026-12-09', fills: [] },
  ],
};

export const CYCLE_END: IbCycleEndDto = {
  endsOn: CYCLE_ENDS_BODY.endsOn,
  seq: CYCLE_ENDS_BODY.seq,
  book: CYCLE_ENDS_BODY.book as IbCycleEndDto['book'],
  token: CYCLE_ENDS_BODY.token,
  leaves: [],
};

export const CYCLE_END_BLOCKED_BODY = {
  error: 'ib-cycle-end-blocked',
  endsOn: '2026-12-10',
  seq: 2,
  days: [
    { date: '2026-12-08', why: 'flagged', flag: 'no-close' },
    { date: '2026-12-09', why: 'wait-close' },
    { date: '2026-12-10', why: 'sale-before-close' },
  ],
};

export const CYCLE_END_TEXT = {
  title: 'This ends cycle 2',
  body: 'This ends cycle 2 and starts the next one on 2026-12-10. It cannot be undone, and nothing of cycle 2 can be changed afterwards.',
  booksHead: 'These days of cycle 2 still run on assumed fills. Their assumed fills will be booked as filled:',
  days: ['2026-12-08: Sell 6 sh @ $73.04 (Take profit), Buy 3 sh @ $60.00 (Main buy)', '2026-12-09: nothing filled'],
};

export const CYCLE_END_BLOCKED_TEXT = [
  'This would end the cycle, but some of its days cannot be booked as assumed yet. Settle them first:',
  '2026-12-08: could not be assumed; book it with "Edit and book" on the Pending tab',
  '2026-12-09: its close is not counted yet; try again once it is (from 17:00 New York)',
  "2026-12-10: this take-profit sale would sell the last shares and end the cycle. It can be booked once 2026-12-10's close is stored (after about 17:00 New York). Until then the take-profit already counts as assumed filled, when the price candles show its price reached.",
].join('\n');
