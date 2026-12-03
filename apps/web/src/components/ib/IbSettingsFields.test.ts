import { describe, expect, it } from 'bun:test';
import { IB_SETTINGS } from '../../testing/ib';
import { IB_SETTINGS_FORM_START, formStateOf, settingsTextOf } from './IbSettingsFields';

describe('IbSettingsFields form state', () => {
  it('starts with the price trigger off', () => {
    expect(IB_SETTINGS_FORM_START.reverseOnPrice).toBe(false);
  });

  it('formStateOf reads the stored box: true only when stored true', () => {
    expect(formStateOf(IB_SETTINGS).reverseOnPrice).toBe(false);
    expect(formStateOf({ ...IB_SETTINGS, reverseOnPrice: false }).reverseOnPrice).toBe(false);
    expect(formStateOf({ ...IB_SETTINGS, reverseOnPrice: true }).reverseOnPrice).toBe(true);
  });

  it('settingsTextOf carries the box to the text the parser reads', () => {
    expect(settingsTextOf({ ...IB_SETTINGS_FORM_START, reverseOnPrice: true }, 'TQQQ').reverseOnPrice).toBe(true);
  });
});
