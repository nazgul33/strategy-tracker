// IbAssumedDialog: the "Filled after the close" box of a take-profit line. A settle books new fills, so the body of such a line always carries it.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbAssumedRowDto } from '../../api.ib.types';
import { inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { SEEN_1730, SEEN_1000 } from '../../testing/ibEarly';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbAssumedDialog } = await import('./IbAssumedDialog');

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

const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], resent: false } as unknown };
const UNCERTAIN = IB_DAY_FILLED.rows[7]!;
const filledTp = (over: Partial<IbAssumedRowDto>): IbAssumedRowDto => ({
  ...UNCERTAIN, outcome: 'filled', fillPrice: '730400', feeCents: 31, place: 'before-close', seen: SEEN_1000, ...over,
});
const TP = { side: 'sell', shares: 6, price: '73.0400', fee: '0.31', orderKind: 'take-profit' };

describe('IbAssumedDialog after-close box', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (day: IbAssumedDayDto, takeProfitType?: 'normal' | 'loc') => {
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbAssumedDialog, { runId: 5, day, costPpm: 700, takeProfitType, onClose: () => {}, onSaved: () => {} })));
    await h.flush();
  };
  const dayOf = (...rows: IbAssumedRowDto[]): IbAssumedDayDto => ({ ...IB_DAY_FILLED, rows });
  const box = (i: number) => document.querySelector(`[data-testid="ibAssumedAfterClose-${i}"]`) as HTMLInputElement | null;
  const toggle = (i: number) => act(async () => inputByTestId(`ibAssumedAfterClose-${i}`).click());
  const fills = () => (calls[0]!.body as { fills: Record<string, unknown>[] }).fills;

  beforeEach(() => {
    calls = installFetchStub([put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('has the box on the line of a filled take-profit, ticked when its place is after the close, and nowhere else', async () => {
    const main = IB_DAY_FILLED.rows[0]!;
    await mount(dayOf(main, filledTp({ place: 'after-close', seen: SEEN_1730 })), 'normal');
    // The lines come in the order the server counts them: the filled limit order first.
    expect(box(0)!.checked).toBe(true);
    expect(box(1)).toBeNull();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Filled after the close');
    await mount(dayOf(filledTp({})), 'normal');
    expect(box(0)!.checked).toBe(false);
  });

  it('has no box on a run whose take-profit is loc, nor where the run is not told', async () => {
    await mount(dayOf(filledTp({})), 'loc');
    expect(box(0)).toBeNull();
    await mount(dayOf(filledTp({})));
    expect(box(0)).toBeNull();
  });

  it('sends afterClose as the box stands for a filled take-profit line, also when it was not touched', async () => {
    await mount(dayOf(filledTp({})), 'normal');
    await h.submit();
    expect(fills()).toEqual([{ ...TP, afterClose: false }]);

    calls = installFetchStub([put]);
    await mount(dayOf(filledTp({ place: 'after-close', seen: SEEN_1730 })), 'normal');
    await h.submit();
    expect(fills()).toEqual([{ ...TP, afterClose: true }]);
  });

  it('sends the box as the owner changed it', async () => {
    await mount(dayOf(filledTp({})), 'normal');
    await toggle(0);
    await h.submit();
    expect(fills()[0]!.afterClose).toBe(true);
  });

  it('gives the line of a ticked uncertain take-profit the box, unticked', async () => {
    await mount(dayOf(UNCERTAIN), 'normal');
    await act(async () => inputByTestId('ibAssumedTick-0').click());
    expect(box(0)!.checked).toBe(false);
    await toggle(0);
    await h.submit();
    expect(fills()).toEqual([{ ...TP, fee: fills()[0]!.fee, afterClose: true }]);
  });

  it('sends no afterClose for a line of another kind, one whose kind was changed away from take-profit, and any line on a loc run', async () => {
    await mount(dayOf(filledTp({})), 'normal');
    await toggle(0);
    await h.choose('ibAssumedKind-0', 'quarter');
    expect(box(0)).toBeNull();
    await h.submit();
    expect('afterClose' in fills()[0]!).toBe(false);

    calls = installFetchStub([put]);
    await mount(dayOf(filledTp({})), 'loc');
    await h.submit();
    expect('afterClose' in fills()[0]!).toBe(false);
  });

  it('gives a line whose kind is changed to take-profit the box, unticked, and a new line too', async () => {
    await mount(dayOf(IB_DAY_FILLED.rows[0]!), 'normal');
    expect(box(0)).toBeNull();
    await h.choose('ibAssumedKind-0', 'take-profit');
    expect(box(0)!.checked).toBe(false);
    await h.submit();
    expect(fills()[0]!.afterClose).toBe(false);
  });
});
