// IbFillDialog: the "Filled after the close" box of a take-profit fill. The server places a fill from `afterClose` whenever the body has it
// (true or false) and keeps a stored fill's place when it has not, so the dialog sends it for a new fill and, for an edit, only when the box's
// final state differs from the fill's stored place.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbFillDto } from '../../api.ib.types';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_FILLS } from '../../testing/ibEntries';
import { ibEarly } from '../../testing/ibEarly';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };

const TP: IbFillDto = { ...IB_FILLS[0]!, id: 14, side: 'sell', shares: 6, price: '730400', fee: 31, orderKind: 'take-profit', dayPart: 'before-close' };
const BOX = 'ibFillAfterClose';

describe('IbFillDialog after-close box', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  // Every mount is a new dialog: the one before is taken out first, so that no state of it carries over.
  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'normal', onClose: () => {}, onSaved: () => {}, ...props })),
    );
    await h.flush();
  };
  const box = () => document.querySelector(`[data-testid="${BOX}"]`) as HTMLInputElement | null;
  const toggle = () => act(async () => inputByTestId(BOX).click());
  const body = () => calls[0]!.body as Record<string, unknown>;
  const fillNew = async (kind: string) => {
    await h.type('ibFillSharesInput', '6');
    await h.type('ibFillPriceInput', '73.04');
    await h.choose('ibFillKindSelect', kind);
  };

  beforeEach(() => {
    calls = installFetchStub([post, put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('has the box only for the kind take-profit on a run whose take-profit is normal', async () => {
    await mount();
    expect(box()).toBeNull();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(box()).not.toBeNull();
    expect(box()!.checked).toBe(false);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Filled after the close');
    await h.choose('ibFillKindSelect', 'quarter');
    expect(box()).toBeNull();
    await h.choose('ibFillKindSelect', '');
    expect(box()).toBeNull();
  });

  it('has no box on a run whose take-profit is loc', async () => {
    await mount({ takeProfitType: 'loc' });
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(box()).toBeNull();
  });

  it('sends afterClose false for a new take-profit fill with the box as it stands', async () => {
    await mount();
    await fillNew('take-profit');
    await h.submit();
    expect(body()).toEqual({ side: 'buy', shares: 6, price: '73.04', filledOn: '2026-12-09', orderKind: 'take-profit', afterClose: false });
  });

  it('sends afterClose true for a new take-profit fill with the box ticked', async () => {
    await mount();
    await fillNew('take-profit');
    await toggle();
    expect(box()!.checked).toBe(true);
    await h.submit();
    expect(body().afterClose).toBe(true);
  });

  it('sends afterClose false when a ticked box was unticked again', async () => {
    await mount();
    await fillNew('take-profit');
    await toggle();
    await toggle();
    await h.submit();
    expect(body().afterClose).toBe(false);
  });

  it('sends no afterClose for a new fill of another kind, and none after the kind was changed away from take-profit', async () => {
    await mount();
    await fillNew('take-profit');
    await toggle();
    await h.choose('ibFillKindSelect', 'quarter');
    await h.submit();
    expect('afterClose' in body()).toBe(false);
  });

  it('sends no afterClose on a loc run', async () => {
    await mount({ takeProfitType: 'loc' });
    await fillNew('take-profit');
    await h.submit();
    expect('afterClose' in body()).toBe(false);
  });

  it('shows the box of an edit ticked for a fill after the close and unticked for any other place', async () => {
    await mount({ fill: { ...TP, dayPart: 'after-close' } });
    expect(box()!.checked).toBe(true);
    await mount({ fill: { ...TP, dayPart: 'before-close' } });
    expect(box()!.checked).toBe(false);
    await mount({ fill: { ...TP, dayPart: 'close' } });
    expect(box()!.checked).toBe(false);
    await mount({ fill: IB_FILLS[0] });
    expect(box()).toBeNull();
  });

  it('sends no afterClose for an edit that leaves the box alone, whatever the fill has, so that its place is kept', async () => {
    for (const dayPart of ['after-close', 'before-close', 'close'] as const) {
      calls = installFetchStub([post, put]);
      await mount({ fill: { ...TP, dayPart } });
      await h.type('ibFillFeeInput', '0.50');
      await h.type('ibFillPriceInput', '73.10');
      await h.type('ibFillDateInput', '2026-12-07');
      await h.submit();
      expect(calls[0]!.method).toBe('PUT');
      expect('afterClose' in body()).toBe(false);
      expect(body()).toEqual({ side: 'sell', shares: 6, price: '73.10', fee: '0.50', filledOn: '2026-12-07', orderKind: 'take-profit' });
    }
  });

  it('sends afterClose for an edit whose box ends up different from the fill\'s place, as the box stands', async () => {
    await mount({ fill: { ...TP, dayPart: 'before-close' } });
    await toggle();
    await h.submit();
    expect(body().afterClose).toBe(true);

    calls = installFetchStub([post, put]);
    await mount({ fill: { ...TP, dayPart: 'close' } });
    await toggle();
    await h.submit();
    expect(body().afterClose).toBe(true);

    calls = installFetchStub([post, put]);
    await mount({ fill: { ...TP, dayPart: 'after-close' } });
    await toggle();
    await h.submit();
    expect(body().afterClose).toBe(false);
  });

  it('sends no afterClose for an edit whose box was ticked and unticked again, or unticked and ticked again', async () => {
    await mount({ fill: { ...TP, dayPart: 'close' } });
    await toggle();
    await toggle();
    expect(box()!.checked).toBe(false);
    await h.submit();
    expect(calls[0]!.method).toBe('PUT');
    expect('afterClose' in body()).toBe(false);

    calls = installFetchStub([post, put]);
    await mount({ fill: { ...TP, dayPart: 'after-close' } });
    await toggle();
    await toggle();
    expect(box()!.checked).toBe(true);
    await h.submit();
    expect('afterClose' in body()).toBe(false);
  });

  it('sends nothing for the box of an edit whose kind was changed away from take-profit', async () => {
    await mount({ fill: { ...TP, dayPart: 'after-close' } });
    await toggle();
    await h.choose('ibFillKindSelect', 'quarter');
    await h.submit();
    expect('afterClose' in body()).toBe(false);
    expect(body().orderKind).toBe('quarter');
  });

  it('shows the box when the kind of an edit is changed to take-profit, unticked, and sends nothing for it until touched', async () => {
    await mount({ fill: IB_FILLS[0] });
    expect(box()).toBeNull();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(box()!.checked).toBe(false);
    await h.submit();
    expect(body().orderKind).toBe('take-profit');
    expect('afterClose' in body()).toBe(false);
  });

  it('adds the early take-profit sentence to the warning of a fill of another kind typed for an early day', async () => {
    const warnDays = [{ date: '2026-12-08', assumedFills: null }];
    const early = [ibEarly({ date: '2026-12-08' })];
    await mount({ fillDate: '2026-12-08', warnDays, early });
    await h.choose('ibFillKindSelect', 'quarter');
    expect(elementByTestId('ibFillSettleWarning').textContent).toBe(
      "Booking this settles 2026-12-08: nothing will be assumed for that day's other orders once its close is in. To book them together, use Edit and book on the Pending tab once the day has ended. The take-profit assumed for that day will no longer count.",
    );
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')).toBeNull();
  });
});
