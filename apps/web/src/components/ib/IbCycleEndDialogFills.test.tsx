// The cycle-end warning offers "Add the day's other fills" when its caller can book them with the sale; without the offer the same-day line is all it says.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbCycleEndDto } from '../../api.ib.types';
import type { IbAlsoOffer } from './ibAlsoFills';
import en from '../../i18n/en.json';
import ko from '../../i18n/ko.json';
import { CYCLE_END } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCycleEndDialog } = await import('./IbCycleEndDialog');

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

describe('IbCycleEndDialog: the day\'s other fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let accepted: unknown[] = [];

  const mount = async (end: IbCycleEndDto, offer: IbAlsoOffer | null = { takeProfitType: 'normal', day: '2026-12-09' }) => {
    await act(async () =>
      root.render(d(IbCycleEndDialog, { end, onAccept: (also?: unknown) => void accepted.push(also), onCancel: () => {}, ...(offer === null ? {} : { fills: offer }) })),
    );
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    accepted = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('offers the button below the same-day line, which stays', async () => {
    await mount(CYCLE_END);
    expect(byId('ibCycleEndAddFills')!.textContent).toBe("Add the day's other fills");
    expect(byId('ibCycleEndSameDay')).not.toBeNull();
    expect(byId('ibCycleEndSameDay')!.compareDocumentPosition(byId('ibCycleEndAddFills')!) & 4).toBe(4);
    expect(byId('ibCycleEndAlsoShares-0')).toBeNull();
  });

  it('offers nothing without the caller\'s offer, and nothing for a write that moves later fills', async () => {
    await mount(CYCLE_END, null);
    expect(byId('ibCycleEndAddFills')).toBeNull();
    expect(byId('ibCycleEndSameDay')).not.toBeNull();
    await act(async () => root.render(null));
    await mount({ ...CYCLE_END, later: [7] });
    expect(byId('ibCycleEndAddFills')).toBeNull();
    expect(byId('ibCycleEndSameDay')).not.toBeNull();
  });

  it('offers nothing when the write is not dated the day before the end (a back-dated sale ends the cycle on a later morning); the same-day line stays', async () => {
    await mount(CYCLE_END, { takeProfitType: 'normal', day: '2026-12-04' });
    expect(byId('ibCycleEndAddFills')).toBeNull();
    expect(byId('ibCycleEndSameDay')).not.toBeNull();
  });

  it('the rows are labelled with the day of the write, which is the day before the end', async () => {
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAddFills');
    expect(byId('ibCycleEndAlsoHint')!.textContent).toContain('2026-12-09');
  });

  it('Remove keeps the other rows\' own inputs (a stable key per row)', async () => {
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAddFills');
    await h.clickId('ibCycleEndAddAnother');
    await h.type('ibCycleEndAlsoShares-1', '7');
    const second = byId('ibCycleEndAlsoShares-1');
    await h.clickId('ibCycleEndAlsoRemove-0');
    expect(byId('ibCycleEndAlsoShares-0')).toBe(second);
    expect(h.value('ibCycleEndAlsoShares-0')).toBe('7');
  });

  it('Accept with no rows sends no fills', async () => {
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAccept');
    expect(accepted).toEqual([undefined]);
  });

  it('a row of side, shares, price and fee is sent with Accept, in the order added', async () => {
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAddFills');
    await h.choose('ibCycleEndAlsoSide-0', 'buy');
    await h.type('ibCycleEndAlsoShares-0', '5');
    await h.type('ibCycleEndAlsoPrice-0', '31.50');
    await h.type('ibCycleEndAlsoFee-0', '0.10');
    await h.clickId('ibCycleEndAddAnother');
    await h.choose('ibCycleEndAlsoSide-1', 'sell');
    await h.type('ibCycleEndAlsoShares-1', '2');
    await h.type('ibCycleEndAlsoPrice-1', '36.2');
    await h.choose('ibCycleEndAlsoKind-1', 'take-profit');
    await h.clickId('ibCycleEndAlsoAfterClose-1');
    expect(byId('ibCycleEndAlsoHint')!.textContent).toContain('2026-12-09');
    await h.clickId('ibCycleEndAccept');
    expect(accepted).toHaveLength(1);
    expect((accepted[0] as { fills: unknown }).fills).toEqual([
      { side: 'buy', shares: 5, price: '31.50', fee: '0.10' },
      { side: 'sell', shares: 2, price: '36.2', fee: undefined, orderKind: 'take-profit', afterClose: true },
    ]);
    expect((accepted[0] as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it('the after-close box is only for a take-profit of a run whose take-profit is normal', async () => {
    await mount(CYCLE_END, { takeProfitType: 'loc', day: '2026-12-09' });
    await h.clickId('ibCycleEndAddFills');
    await h.choose('ibCycleEndAlsoKind-0', 'take-profit');
    expect(byId('ibCycleEndAlsoAfterClose-0')).toBeNull();
    await act(async () => root.render(null));
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAddFills');
    expect(byId('ibCycleEndAlsoAfterClose-0')).toBeNull();
    await h.choose('ibCycleEndAlsoKind-0', 'take-profit');
    expect(byId('ibCycleEndAlsoAfterClose-0')).not.toBeNull();
  });

  it('a row that fails the client checks is worded and nothing is accepted; Remove takes a row away', async () => {
    await mount(CYCLE_END);
    await h.clickId('ibCycleEndAddFills');
    await h.type('ibCycleEndAlsoShares-0', 'x');
    await h.type('ibCycleEndAlsoPrice-0', '31');
    await h.clickId('ibCycleEndAccept');
    expect(accepted).toEqual([]);
    expect(byId('ibCycleEndAlsoError')!.textContent).toBe(en.manualInvalidQty);
    await h.clickId('ibCycleEndAlsoRemove-0');
    expect(byId('ibCycleEndAlsoShares-0')).toBeNull();
    expect(byId('ibCycleEndAlsoError')).toBeNull();
    await h.clickId('ibCycleEndAccept');
    expect(accepted).toEqual([undefined]);
  });

  it('rows of an earlier warning come back (the run changed since)', async () => {
    const rows: IbAlsoOffer['initial'] = [{ key: 1, side: 'buy', shares: '5', price: '31', fee: '', orderKind: '', afterClose: false }];
    await mount(CYCLE_END, { takeProfitType: 'normal', day: '2026-12-09', initial: rows });
    expect(h.value('ibCycleEndAlsoShares-0')).toBe('5');
    expect(h.value('ibCycleEndAlsoPrice-0')).toBe('31');
  });

  it('the catalogs carry the new texts in en and ko', () => {
    for (const key of ['ib.cycleEnd.addFills', 'ib.cycleEnd.alsoAnother', 'ib.cycleEnd.alsoHint', 'ib.cycleEnd.alsoRemove', 'ib.fill.alsoContinues'] as const) {
      expect(en[key].length).toBeGreaterThan(0);
      expect(ko[key].length).toBeGreaterThan(0);
    }
    expect(en['ib.cycleEnd.addFills']).toBe("Add the day's other fills");
  });
});
