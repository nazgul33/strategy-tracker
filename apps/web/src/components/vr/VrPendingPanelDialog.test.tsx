// VrPendingPanel dialogs: a fine price and a fee of zero, an edit that is saved, and a row that was decided elsewhere.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING, VR_PENDING_FINE } from '../../testing/vr';
import { NOT_PENDING, SERVER_ERROR, OFFLINE, previewAll, confirmAll, confirm, reject, put, list } from '../../testing/vrPendingStale';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});


describe('VrPendingPanel dialogs after a request that was not simply refused', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const rows = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const panelError = () => byId('vrPendingPanelError')?.textContent ?? null;

  const mount = async () => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(async () => {
    for (const r of [confirmAll, confirm, reject, put]) r.status = r === confirmAll ? 200 : r === confirm ? 201 : 204;
    confirmAll.json = {};
    confirm.json = { fillId: 50 };
    reject.json = undefined;
    put.json = undefined;
    list.json = VR_PENDING;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      previewAll,
      confirmAll,
      confirm,
      reject,
      put,
      {
        url: '/pending',
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('a fine price and a fee of zero', () => {
    const mountFine = async (row = VR_PENDING_FINE) => {
      list.json = [row];
      await act(async () => root.render(null));
      await mount();
    };

    it('shows the price and the order price in full and a fee of $0.00 instead of auto', async () => {
      await mountFine();
      const cells = rows()[0]!;
      expect(cells[3]).toBe('$44.3912');
      expect(cells[4]).toBe('$44.3912');
      expect(cells[5]).toBe('$0.00');
    });

    it('shows a possible duplicate\'s price in full', async () => {
      await mountFine({ ...VR_PENDING_FINE, dupPrice: '443912' });
      expect(byId('vrPendingDup-35')!.textContent).toBe('possible duplicate of a fill at $44.3912 (booked, waiting or rejected)');
    });

    it('says what the mark cites, one text per kind', async () => {
      const of = (kind: 'booked' | 'near-day' | 'impossible') => ({ ...VR_PENDING_FINE, dupPrice: '443900', dupOf: { price: '443900', kind, on: '2026-12-07', shares: 3, orderPrice: '443900' } });
      await mountFine(of('booked'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('possible duplicate of a booked fill: 3 @ $44.39 on 2026-12-07 (order price $44.39)');
      await mountFine(of('near-day'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('the same fill is booked, waiting or rejected on another day (2026-12-07): 3 @ $44.39 (order price $44.39). Check the date');
      await mountFine(of('impossible'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('the price $44.39 is beyond its own order price $44.39. Check the price');
    });

    it('pre-fills the dialog in full, and saving it unchanged sends the same price and fee', async () => {
      await mountFine();
      await h.clickId('vrPendingEdit-35');
      expect(h.value('vrPendingPriceInput')).toBe('44.3912');
      expect(h.value('vrPendingFeeInput')).toBe('0.00');
      await h.submit();
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('/api/vr/runs/5/pending/35');
      expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '44.3912', fee: '0.00', filledOn: '2026-12-08' });
    });

    it('a row with no fee saved unchanged sends no fee key', async () => {
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '44.3900', filledOn: '2026-12-08' });
      expect('fee' in (calls[0]!.body as object)).toBe(false);
    });
  });

  describe('after an edit is saved', () => {
    it('keeps every button disabled until the list has been re-read', async () => {
      await h.clickId('vrPendingEdit-31');
      const held = holdNext('GET', '/pending');
      await h.submit();
      expect(h.dialogOpen()).toBe(false);
      for (const id of [31, 32, 33, 34]) {
        for (const kind of ['Confirm', 'Reject', 'Edit']) expect(btn(`vrPending${kind}-${id}`).disabled).toBe(true);
      }
      expect(btn('vrPendingConfirmAll').disabled).toBe(true);
      expect(changed).toBe(0);
      await act(async () => held.release());
      await h.flush();
      expect(btn('vrPendingConfirm-31').disabled).toBe(false);
      expect(btn('vrPendingConfirmAll').disabled).toBe(false);
      expect(changed).toBe(1);
    });

    it('clears an earlier Confirm all summary', async () => {
      confirmAll.json = { confirmed: 1, replaced: 0, skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 };
      await h.confirmAll();
      expect(byId('vrConfirmAllSummary')).not.toBeNull();
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      expect(byId('vrConfirmAllSummary')).toBeNull();
    });
  });

  describe('a dialog whose row was decided elsewhere', () => {
    it('closes at once on vr-not-pending, words it in the panel, re-reads the list and reports the change', async () => {
      put.status = 409;
      put.json = { error: 'vr-not-pending' };
      list.json = VR_PENDING.filter((r) => r.id !== 31);
      await h.clickId('vrPendingEdit-31');
      const before = gets;
      await h.submit();
      expect(h.dialogOpen()).toBe(false);
      expect(panelError()).toBe(NOT_PENDING);
      expect(gets).toBe(before + 1);
      expect(changed).toBe(1);
      expect(byId('vrPendingConfirm-31')).toBeNull();
      expect(rows()).toHaveLength(3);
    });

    it('closes at once on 409 and the panel words why', async () => {
      put.status = 409;
      put.json = { error: 'vr-not-pending' };
      await h.clickId('vrPendingEdit-32');
      expect(h.dialogOpen()).toBe(true);
      await h.submit();
      expect(h.dialogOpen()).toBe(false);
      expect(panelError()).toBe(NOT_PENDING);
    });

    it('a save answered 500 keeps the dialog open, and closing it re-reads the list and reports the change', async () => {
      put.status = 500;
      put.json = { error: 'boom' };
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      expect(h.errorText()).toBe(SERVER_ERROR);
      expect(h.dialogOpen()).toBe(true);
      expect(changed).toBe(0);
      const before = gets;
      await h.click('Cancel');
      expect(h.dialogOpen()).toBe(false);
      expect(gets).toBe(before + 1);
      expect(changed).toBe(1);
    });

    it('a save that never got an answer does the same', async () => {
      await h.clickId('vrPendingEdit-31');
      goOffline('PUT', '/pending/');
      await h.submit();
      expect(h.errorText()).toBe(OFFLINE);
      expect(h.dialogOpen()).toBe(true);
      const before = gets;
      await h.click('Cancel');
      expect(gets).toBe(before + 1);
      expect(changed).toBe(1);
    });

    it('does not re-read when the dialog is closed after another kind of error', async () => {
      put.status = 422;
      put.json = { error: 'invalid-price' };
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      const before = gets;
      await h.click('Cancel');
      expect(gets).toBe(before);
      expect(changed).toBe(0);
    });
  });
});

