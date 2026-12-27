// ibFillChecks: the client checks of a typed fill, shared by the fill dialogs.
import { describe, expect, it } from 'bun:test';

import { lookup } from '../../i18n/catalog';
import { ibFillChecks, type IbFillText } from './ibFillChecks';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const GOOD: IbFillText = { side: 'buy', shares: '3', price: '71.80', fee: '', filledOn: '2026-12-09' };

describe('ibFillChecks', () => {
  it.each([
    ['an unreadable price', { price: 'abc' }, 'manualInvalidPrice', 'price'],
    ['a zero price', { price: '0' }, 'manualInvalidPrice', 'price'],
    ['zero shares', { shares: '0' }, 'manualInvalidQty', 'shares'],
    ['fractional shares', { shares: '1.5' }, 'manualInvalidQty', 'shares'],
    ['shares beyond the server limit', { shares: '2147483648' }, 'ib.invalidSharesLarge', 'shares'],
    ['a negative fee', { fee: '-1' }, 'manualInvalidFee', 'fee'],
    ['a blank date', { filledOn: '' }, 'manualInvalidDate', 'filledOn'],
    ['a malformed date', { filledOn: '2026-13' }, 'manualInvalidDate', 'filledOn'],
  ] as const)('refuses %s and names its field', (_name, over, key, field) => {
    expect(ibFillChecks(t, { ...GOOD, ...over })).toEqual({ error: lookup('en', key), field });
  });

  it('accepts the largest share count the server takes, and leaves a blank fee out', () => {
    expect(ibFillChecks(t, { ...GOOD, shares: '2147483647' })).toEqual({
      value: { side: 'buy', shares: 2_147_483_647, price: '71.80', fee: undefined, filledOn: '2026-12-09' },
    });
  });
});
