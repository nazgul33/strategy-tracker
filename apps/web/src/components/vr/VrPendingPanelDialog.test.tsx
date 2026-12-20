// VrPendingPanel dialogs: a fine price and a fee of zero, what a mark cites, an edit that is saved, and a row that was decided elsewhere.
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
import { vrViewOf } from '../../testing/vrPending';
import { NOT_PENDING, SERVER_ERROR, OFFLINE, put, resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';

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

const BUY = '2026-12-08:buy';

describe('VrPendingPanel dialogs after a request that was not simply refused', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const box = (group: string, key: string) => elementByTestId(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
  const lines = () => [...container.querySelectorAll('[data-testid^="vrReviewLine-"]')].map((el) => el.getAttribute('data-testid')!.split('#')[1]);
  const rests = (id: string) => btn(id).closest('fieldset')!.disabled;
  const panelError = () => byId('vrPendingPanelError')?.textContent ?? null;

  const mount = async () => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(async () => {
    resetVrTabRoutes();
    changed = 0;
    calls = installFetchStub(vrTabRoutes);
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
      view.body = vrViewOf([row]);
      await act(async () => root.render(null));
      await mount();
    };

    it('shows the price and the order price in full and a fee of $0.00 instead of auto', async () => {
      await mountFine();
      const figures = [...elementByTestId(`vrReviewSide-${BUY}#L35`).querySelectorAll('[data-fig]')].map((el) => el.textContent);
      expect(figures).toEqual(['$44.3912', '3', '$44.3912', '$0.00']);
    });

    it("shows a possible duplicate's price in full", async () => {
      await mountFine({ ...VR_PENDING_FINE, dupPrice: '443912' });
      expect(byId('vrPendingDup-35')!.textContent).toBe('possible duplicate of a fill at $44.3912 (booked, waiting or rejected)');
    });

    it('says what the mark cites, one text per kind', async () => {
      const of = (kind: 'booked' | 'near-day' | 'impossible') => ({ ...VR_PENDING_FINE, dupPrice: '443900', dupOf: { price: '443900', kind, on: '2026-12-07', shares: 3, orderPrice: '443900' } });
      await mountFine(of('booked'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('possible duplicate of a booked fill: 3 @ $44.39 on 2026-12-07 (order price $44.39)');
      await mountFine(of('near-day'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('the same fill is booked, waiting or rejected on another day (2026-12-07): 3 @ $44.39 (order price $44.39). Check the date');
      // An impossible price cites the row itself: the order price is the row's own.
      await mountFine(of('impossible'));
      expect(byId('vrPendingDup-35')!.textContent).toBe('the price $44.39 is beyond its own order price $44.3912. Check the price');
    });

    it('pre-fills the dialog in full, and saving it unchanged sends the same price and fee', async () => {
      await mountFine();
      await h.clickId('vrPendingEdit-35');
      expect(h.value('vrPendingPriceInput')).toBe('44.3912');
      expect(h.value('vrPendingFeeInput')).toBe('0.00');
      expect(h.value('vrPendingOrderPriceInput')).toBe('44.3912');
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

    it('a row whose screenshot showed no date opens with the day of its group and says that saving confirms it', async () => {
      await h.clickId('vrPendingEdit-33');
      expect(h.value('vrPendingDateInput')).toBe('2026-12-09');
      expect(byId('vrPendingDateConfirmHint')!.textContent).toBe('Saving confirms this date.');
      await h.click('Cancel');
      await h.clickId('vrPendingEdit-31');
      expect(byId('vrPendingDateConfirmHint')).toBeNull();
      await h.click('Cancel');

      // The view put the undated row on the one day its screenshot's dated rows carry: the dialog opens with that day, not the stored one.
      const groups = vrViewOf(VR_PENDING).groups.map((g) =>
        g.key !== '2026-12-09:sell' ? g : { ...g, key: '2026-12-08:sell', day: '2026-12-08', lines: g.lines.map((l) => ({ ...l, left: { ...l.left!, tags: [{ t: 'undated' as const, day: '2026-12-08', shot: 1, placed: true }] } })) },
      );
      view.body = { today: '2026-12-09', groups };
      await act(async () => root.render(null));
      await mount();
      expect(elementByTestId('vrReviewWhy-2026-12-08:sell#L33').textContent).toBe('no date read: put on 2026-12-08 with the other rows of shot 1');
      expect(btn('vrPendingEdit-33').getAttribute('aria-label')).toBe('Edit: Sell 2 @ $61.10 on 2026-12-08');
      await h.clickId('vrPendingEdit-33');
      expect(h.value('vrPendingDateInput')).toBe('2026-12-08');
      await h.submit();
      expect(calls[0]!.body).toEqual({ side: 'sell', shares: 2, price: '61.1000', filledOn: '2026-12-08' });
    });
  });

  describe('after an edit is saved', () => {
    it('keeps every box, row link and the press at rest until the view has been read again', async () => {
      await h.clickId('vrPendingEdit-31');
      const held = holdNext('GET', '/pending/view');
      await h.submit();
      expect(h.dialogOpen()).toBe(false);
      for (const id of [31, 32, 33, 34]) for (const kind of ['Reject', 'Edit']) expect(rests(`vrPending${kind}-${id}`)).toBe(true);
      expect(box(BUY, 'L31').disabled).toBe(true);
      expect(btn('vrReviewConfirm').disabled).toBe(true);
      expect(changed).toBe(0);
      await act(async () => held.release());
      await h.flush();
      expect(rests('vrPendingEdit-31')).toBe(false);
      expect(box(BUY, 'L31').disabled).toBe(false);
      expect(btn('vrReviewConfirm').disabled).toBe(false);
      expect(changed).toBe(1);
    });

    it('an edited group reads differently, so it opens again with New on', async () => {
      await act(async () => box(BUY, 'L32').click());
      expect(box(BUY, 'L32').checked).toBe(true);
      view.body = vrViewOf(VR_PENDING.map((r) => (r.id === 31 ? { ...r, shares: 4, edited: true } : r)));
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      expect(box(BUY, 'L31').checked).toBe(true);
      expect(box(BUY, 'L32').checked).toBe(false);
    });
  });

  describe('a dialog whose row was decided elsewhere', () => {
    it('closes at once on vr-not-pending, words it in the panel, reads the view again and reports the change', async () => {
      put.status = 409;
      put.json = { error: 'vr-not-pending' };
      view.body = vrViewOf(VR_PENDING.filter((r) => r.id !== 31));
      await h.clickId('vrPendingEdit-31');
      const before = view.gets;
      await h.submit();
      expect(h.dialogOpen()).toBe(false);
      expect(panelError()).toBe(NOT_PENDING);
      expect(view.gets).toBe(before + 1);
      expect(changed).toBe(1);
      expect(lines()).toEqual(['L32', 'L33', 'L34']);
    });

    it('a save answered 500 keeps the dialog open, and closing it reads the view again and reports the change', async () => {
      put.status = 500;
      put.json = { error: 'boom' };
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      expect(h.errorText()).toBe(SERVER_ERROR);
      expect(h.dialogOpen()).toBe(true);
      expect(changed).toBe(0);
      const before = view.gets;
      await h.click('Cancel');
      expect(h.dialogOpen()).toBe(false);
      expect(view.gets).toBe(before + 1);
      expect(changed).toBe(1);
    });

    it('a save that never got an answer does the same', async () => {
      await h.clickId('vrPendingEdit-31');
      goOffline('PUT', '/pending/');
      await h.submit();
      expect(h.errorText()).toBe(OFFLINE);
      expect(h.dialogOpen()).toBe(true);
      const before = view.gets;
      await h.click('Cancel');
      expect(view.gets).toBe(before + 1);
      expect(changed).toBe(1);
    });

    it('does not read again when the dialog is closed after another kind of error', async () => {
      put.status = 422;
      put.json = { error: 'invalid-price' };
      await h.clickId('vrPendingEdit-31');
      await h.submit();
      const before = view.gets;
      await h.click('Cancel');
      expect(view.gets).toBe(before);
      expect(changed).toBe(0);
    });
  });
});
