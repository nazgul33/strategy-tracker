import { describe, expect, it } from 'bun:test';
import type { IbSettingsDto } from '../../api.ib.types';
import { IB_SETTINGS } from '../../testing/ib';
import { formStateOf, settingsTextOf } from './IbSettingsFields';
import { settingsBody, type IbModalForm } from './ibSettingsBody';
import { reverseInputText } from './reverseText';

const STORED: IbSettingsDto = { ...IB_SETTINGS };
const formOf = (stored = STORED, over: Partial<IbModalForm> = {}): IbModalForm => ({
  ...settingsTextOf(formStateOf(stored), 'SOXL'),
  reverseOnPrice: stored.reverseOnPrice === true,
  ...over,
});
const make = (over: Partial<IbModalForm> = {}, stored: IbSettingsDto = STORED) =>
  settingsBody({ form: formOf(stored, over), stored, currentSplits: stored.splits, cost: '0.07' });

describe('settingsBody', () => {
  it('an unchanged form is the stored settings and the fee rate, with no reverse key', () => {
    expect(make()).toEqual({ body: { ...IB_SETTINGS, costPpm: 700 } });
  });

  it('sends reverseAboveTenths only when changed (null when emptied)', () => {
    expect(make({ reverseAbove: '17.4' })).toEqual({ body: { ...IB_SETTINGS, costPpm: 700, reverseAboveTenths: 174 } });
    const stored = { ...STORED, reverseAboveTenths: 174 };
    const same = make({}, stored);
    expect('body' in same && 'reverseAboveTenths' in same.body).toBe(false);
    expect(make({ reverseAbove: '' }, stored)).toMatchObject({ body: { reverseAboveTenths: null } });
  });

  it('sends reverseOnPrice only when the box differs from stored.reverseOnPrice ?? false', () => {
    expect(make({ reverseOnPrice: true })).toMatchObject({ body: { reverseOnPrice: true } });
    const off = make({ reverseOnPrice: false });
    expect('body' in off && 'reverseOnPrice' in off.body).toBe(false);
    const on = { ...STORED, reverseOnPrice: true };
    const same = make({}, on);
    expect('body' in same && 'reverseOnPrice' in same.body).toBe(false);
    expect(make({ reverseOnPrice: false }, on)).toMatchObject({ body: { reverseOnPrice: false } });
  });

  it('a stored 17.4 typed " 17.4 " with the splits changed to 40 names the splits (the field text is trimmed)', () => {
    const stored = { ...STORED, reverseAboveTenths: 174 };
    expect(reverseInputText(174)).toBe('17.4');
    expect(make({ splits: 40, reverseAbove: ' 17.4 ' }, stored)).toEqual({
      errorKey: 'ib.invalidReverseAboveSplits',
      params: { value: '17.4', splits: 40 },
    });
  });

  it('refuses a changed threshold that does not fit the current cycle, and a bad fee rate', () => {
    expect(settingsBody({ form: formOf(STORED, { splits: 40, reverseAbove: '30' }), stored: STORED, currentSplits: 20, cost: '0.07' })).toEqual({
      errorKey: 'ib.invalidReverseAboveCycle',
      params: { splits: 20 },
    });
    expect(make({ pool: '' })).toEqual({ errorKey: 'ib.invalidPool' });
    expect(settingsBody({ form: formOf(), stored: STORED, currentSplits: 20, cost: 'x' })).toEqual({ errorKey: 'runInvalidCostPpm' });
  });
});
