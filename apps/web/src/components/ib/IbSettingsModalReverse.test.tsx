// The reverse-mode threshold in the settings dialog: the field, the check before every save of an active run and the question.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_RUN } from '../../testing/ib';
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

describe('IbSettingsModal reverse threshold', () => {
  let calls: FetchCalls;
  let saved = 0;
  const h = settingsModalHarness({ act, createRoot, createElement: React.createElement, IbSettingsModal, onSaved: () => (saved += 1) });
  const { check, save, buttonByText, type, choose, press, alertText, statusText, mount } = h;

  beforeEach(async () => {
    saved = 0;
    calls = h.start();
    await mount();
  });

  afterEach(() => h.stop());

  it('shows the stored value ("17.4") and an empty field for a run without one', async () => {
    expect(inputByTestId('ibReverseAboveInput').value).toBe('');
    expect(inputByTestId('ibReverseAboveInput').placeholder).toBe('19.0');
    await mount(withThreshold(174));
    expect(inputByTestId('ibReverseAboveInput').value).toBe('17.4');
    await mount(withThreshold(null));
    expect(inputByTestId('ibReverseAboveInput').value).toBe('');
  });

  it('the placeholder follows the splits chosen', async () => {
    await choose('ibSplitsSelect', '40');
    expect(inputByTestId('ibReverseAboveInput').placeholder).toBe('39.0');
  });

  it('an unchanged threshold field on an active run: check then save, neither body with the key', async () => {
    await mount(withThreshold(174));
    await type('ibVolatilityInput', '25');
    await press('Save');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings/check', '/api/ib/runs/5/settings']);
    for (const c of calls) {
      expect(c.body).toEqual({ volatilityPpm: 250_000 });
      expect('reverseAboveTenths' in (c.body as object)).toBe(false);
    }
  });

  it('an untouched form posts nothing, neither a check nor a save', async () => {
    await mount(withThreshold(174));
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'settingsUnchanged'));
  });

  it('a fee-rate change alone on an active run whose check answers flip "enters": the question is shown', async () => {
    check.json = { ...ENTERS, deferrable: false };
    await type('ibCostInput', '0.1');
    await press('Save');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ ...BASE_BODY, costPpm: 1000 });
    expect(document.querySelector('[data-testid="ibReverseChoice"]')).not.toBeNull();
    expect([...elementByTestId('ibReverseChoice').querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Cancel',
      'Enter reverse mode now and resend orders',
    ]);
    expect(document.querySelector('[data-testid="ibPoolInput"]')).toBeNull();
    expect(saved).toBe(0);
  });

  it('a paused run: one save request, no check', async () => {
    await mount({ ...IB_RUN, status: 'paused' });
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings']);
    expect(calls[0]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174 });
    expect(saved).toBe(1);
  });

  it('a changed field with flip null: check, then save without reverseFrom; the saved note', async () => {
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settings/check', '/api/ib/runs/5/settings']);
    expect(calls[0]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174 });
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174 });
    expect('reverseFrom' in (calls[1]!.body as object)).toBe(false);
    expect(statusText()).toBe(lookup('en', 'ib.settingsSaved'));
    expect(saved).toBe(1);
  });

  it('an emptied field sends null; an answer with no flip counts as none', async () => {
    check.json = { ok: true };
    await mount(withThreshold(174));
    await type('ibReverseAboveInput', '');
    await press('Save');
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: null });
    expect(saved).toBe(1);
  });

  it('flip "enters": the question with the three buttons; "Enter reverse mode now and resend orders" saves with reverseFrom "now" and shows settingsSavedResent when resent', async () => {
    check.json = ENTERS;
    save.json = { resent: true, delivered: true };
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('With 17.4, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
    expect([...elementByTestId('ibReverseChoice').querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Cancel',
      'Start from the next trading day',
      'Enter reverse mode now and resend orders',
    ]);
    expect(calls).toHaveLength(1);
    await press('Enter reverse mode now and resend orders');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe('/api/ib/runs/5/settings');
    expect(calls[1]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174, reverseFrom: 'now' });
    expect(statusText()).toBe('Settings saved. The changed orders were sent to Telegram, replacing the earlier ones.');
    expect(saved).toBe(1);
  });

  it('flip "leaves" words its own button', async () => {
    check.json = { ...ENTERS, flip: 'leaves', aboveTenths: 190 };
    await type('ibReverseAboveInput', '19');
    await press('Save');
    expect(buttonByText('Leave reverse mode now and resend orders')).toBeDefined();
  });

  it('"Now" without a resend (a 204) shows the plain saved note', async () => {
    check.json = ENTERS;
    save.status = 204;
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    await press('Enter reverse mode now and resend orders');
    expect(statusText()).toBe(lookup('en', 'ib.settingsSaved'));
  });

  it('"Start from the next trading day" saves with reverseFrom "next"; Cancel returns to the form and sends nothing more', async () => {
    check.json = ENTERS;
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    await press('Cancel');
    expect(calls).toHaveLength(1);
    expect(inputByTestId('ibReverseAboveInput').value).toBe('17.4');
    await press('Save');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe('/api/ib/runs/5/settings/check');
    await press('Start from the next trading day');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.url).toBe('/api/ib/runs/5/settings');
    expect(calls[2]!.body).toEqual({ ...BASE_BODY, reverseAboveTenths: 174, reverseFrom: 'next' });
    expect(statusText()).toBe(lookup('en', 'ib.settingsSaved'));
  });

  it('a failure of the save from the question is worded on the question and its buttons come back', async () => {
    check.json = ENTERS;
    save.status = 422;
    save.json = { error: 'ib-too-large' };
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    await press('Enter reverse mode now and resend orders');
    expect(alertText()).toBe(lookup('en', 'ibErr.ib-too-large'));
    expect(document.querySelector('[data-testid="ibReverseChoice"]')).not.toBeNull();
    expect([...document.querySelectorAll('button')].filter((b) => b.disabled)).toHaveLength(0);
    expect(saved).toBe(0);
  });

  it('a failed check is worded on the form and nothing is saved', async () => {
    check.status = 422;
    check.json = { error: 'ib-too-large' };
    await type('ibReverseAboveInput', '17.4');
    await press('Save');
    expect(alertText()).toBe(lookup('en', 'ibErr.ib-too-large'));
    expect(calls).toHaveLength(1);
  });

  it('splits 20 -> 40 with 30.0 while the cycle has 20 splits: the cycle error, no request', async () => {
    await mount(IB_RUN, 20);
    await choose('ibSplitsSelect', '40');
    await type('ibReverseAboveInput', '30');
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'ib.invalidReverseAboveCycle', { splits: 20 }));
  });

  it('a value outside the form\'s own splits gives the field error', async () => {
    await type('ibReverseAboveInput', '20');
    await press('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'ib.invalidReverseAbove'));
  });
});
