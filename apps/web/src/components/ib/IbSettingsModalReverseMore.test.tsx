// More cases of the settings dialog's reverse settings: the wording by `deferrable` and the box, the splits message, the price-trigger box,
// the question's buttons while a save runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_RUN, IB_SETTINGS } from '../../testing/ib';
import { BASE_BODY, ENTERS, settingsModalHarness, withThreshold } from '../../testing/ibSettingsModal';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSettingsModal } = await import('./IbSettingsModal');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbSettingsModal reverse threshold, more', () => {
  let calls: FetchCalls;
  let saved = 0;
  const h = settingsModalHarness({ act, createRoot, createElement: React.createElement, IbSettingsModal, onSaved: () => (saved += 1) });
  const { check, flush, type, choose, press, alertText, statusText, mount } = h;

  beforeEach(async () => {
    saved = 0;
    calls = h.start();
    await mount();
  });

  afterEach(() => h.stop());

  it('a fee-rate change alone whose check answers deferrable false: the question names the new settings, not a threshold', async () => {
    check.json = { ...ENTERS, deferrable: false };
    await type('ibCostInput', '0.1');
    await press('Save');
    expect(elementByTestId('ibReverseChoice').querySelector('p')!.textContent).toBe(
      'With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500).',
    );
    expect(calls).toHaveLength(1);
  });

  it('a 174 run, splits 20 -> 40, the field left as stored: "The reverse threshold 17.4 does not fit 40 splits: change it or leave it empty.", no request', async () => {
    await mount(withThreshold(174));
    await choose('ibSplitsSelect', '40');
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe('The reverse threshold 17.4 does not fit 40 splits: change it or leave it empty.');
    expect(alertText()).toBe(lookup('en', 'ib.invalidReverseAboveSplits', { value: '17.4', splits: 40 }));
  });

  it('a stored 174 with the splits unchanged and the field edited to an invalid value keeps the field error', async () => {
    await mount(withThreshold(174));
    await type('ibReverseAboveInput', '20');
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'ib.invalidReverseAbove'));
  });

  it('while the save of "now" runs, Cancel, "Start from the next trading day" and "now" are all disabled until it answers', async () => {
    check.json = ENTERS;
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    const hold = holdNext('POST', '/api/ib/runs/5/settings');
    await press('Enter reverse mode now and resend orders');
    const buttons = [...elementByTestId('ibReverseChoice').querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Start from the next trading day', 'Enter reverse mode now and resend orders']);
    expect(buttons.map((b) => b.disabled)).toEqual([true, true, true]);
    expect(calls).toHaveLength(1);
    hold.release();
    await flush();
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings/check', '/api/ib/runs/5/settings']);
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174, reverseFrom: 'now' });
    expect(statusText()).toBe(lookup('en', 'ib.settingsSaved'));
    expect(saved).toBe(1);
  });

  const withBox = (onPrice: boolean) => ({ ...IB_RUN, settings: { ...IB_SETTINGS, reverseOnPrice: onPrice } });
  const tick = () => act(async () => inputByTestId('ibReverseOnPrice').click());

  it('sends reverseOnPrice only when the box differs from the stored value', async () => {
    await tick();
    await press('Save');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings/check', '/api/ib/runs/5/settings']);
    expect(calls[0]!.body).toEqual({ ...BASE_BODY, reverseOnPrice: true });
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseOnPrice: true });

    await mount(withBox(true));
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(true);
    await type('ibVolatilityInput', '25');
    await press('Save');
    expect('reverseOnPrice' in (calls[2]!.body as object)).toBe(false);
    expect(calls[2]!.body).toEqual({ volatilityPpm: 250_000 });

    await mount(withBox(true));
    await tick();
    await press('Save');
    expect(calls[4]!.body).toEqual({ ...BASE_BODY, reverseOnPrice: false });
  });

  it('a box flip asks with the settings wording even when deferrable is true; "Start from the next trading day" shows', async () => {
    check.json = { ...ENTERS, t: '10.000' };
    await tick();
    await press('Save');
    expect(elementByTestId('ibReverseChoice').querySelector('p')!.textContent).toBe(
      'With the new settings, the plan for 2026-12-09 enters reverse mode (T is 10.000).',
    );
    const buttons = [...elementByTestId('ibReverseChoice').querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Start from the next trading day', 'Enter reverse mode now and resend orders']);
    await press('Start from the next trading day');
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseOnPrice: true, reverseFrom: 'next' });
  });

  it('a stored 17.4 typed " 17.4 " with the splits changed to 40 gives the splits message (the field text is trimmed)', async () => {
    await mount(withThreshold(174));
    await choose('ibSplitsSelect', '40');
    await type('ibReverseAboveInput', ' 17.4 ');
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'ib.invalidReverseAboveSplits', { value: '17.4', splits: 40 }));
  });

  it('a paused run saves the box in one request', async () => {
    await mount({ ...IB_RUN, status: 'paused' });
    await tick();
    await press('Save');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings']);
    expect(calls[0]!.body).toEqual({ ...BASE_BODY, reverseOnPrice: true });
  });
});
