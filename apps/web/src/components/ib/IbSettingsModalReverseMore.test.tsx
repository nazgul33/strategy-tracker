// More cases of the settings dialog's reverse threshold: the wording by `deferrable`, the splits message, the question's buttons while a save runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { elementByTestId } from '../../testing/dom';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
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
});
