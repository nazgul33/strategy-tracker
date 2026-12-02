// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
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
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };

describe('IbFillDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, {
          runId: 5,
          costPpm: 700,
          fillDate: '2026-12-09',
          takeProfitType: 'loc',
          onClose: () => (closed += 1),
          onSaved: () => (saved += 1),
          ...props,
        }),
      ),
    );
    await h.flush();
  };

  beforeEach(() => {
    closed = 0;
    saved = 0;
    calls = installFetchStub([post, put, del]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('adds a fill on the auto fee with no fee key and no orderKind key', async () => {
    await mount();
    expect(h.value('ibFillDateInput')).toBe('2026-12-09');
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    expect(h.value('ibFillFeeInput')).toBe('0.15');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/fills');
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '71.80', filledOn: '2026-12-09' });
    expect('fee' in (calls[0]!.body as object)).toBe(false);
    expect('orderKind' in (calls[0]!.body as object)).toBe(false);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('shows the hint under the date field', async () => {
    await mount();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('New York trade date. A fill counts from the next trading morning.');
  });

  it('sends a typed fee, the sell side, the typed date and the chosen order', async () => {
    await mount();
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '2');
    await h.type('ibFillPriceInput', '73.04');
    await h.type('ibFillFeeInput', '0.20');
    await h.type('ibFillDateInput', '2026-12-01');
    await h.choose('ibFillKindSelect', 'take-profit');
    await h.submit();
    expect(calls[0]!.body).toEqual({
      side: 'sell',
      shares: 2,
      price: '73.04',
      fee: '0.20',
      filledOn: '2026-12-01',
      orderKind: 'take-profit',
    });
  });

  it('lists the seven order kinds worded, after a "not set" choice', async () => {
    await mount();
    const options = [...(elementByTestId('ibFillKindSelect') as HTMLSelectElement).options].map((o) => [o.value, o.textContent]);
    expect(options).toEqual([
      ['', 'Not set'],
      ['main', 'Main buy'],
      ['average', 'Average-price buy'],
      ['ladder', 'Ladder buy'],
      ['quarter', 'Quarter sell'],
      ['take-profit', 'Take profit'],
      ['reverse-sell', 'Reverse sell'],
      ['reverse-buy', 'Reverse buy'],
    ]);
  });

  it('pre-fills an edit and sends PUT with the shown fee and the order', async () => {
    await mount({ fill: IB_FILLS[0] });
    expect((elementByTestId('ibFillSideSelect') as HTMLSelectElement).value).toBe('buy');
    expect(h.value('ibFillSharesInput')).toBe('3');
    expect(h.value('ibFillPriceInput')).toBe('71.8000');
    expect(h.value('ibFillFeeInput')).toBe('0.15');
    expect(h.value('ibFillDateInput')).toBe('2026-12-08');
    expect((elementByTestId('ibFillKindSelect') as HTMLSelectElement).value).toBe('main');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Edit fill');

    await h.type('ibFillSharesInput', '4');
    expect(h.value('ibFillFeeInput')).toBe('0.20');
    await h.click('Save');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/fills/12');
    expect(calls[0]!.body).toEqual({
      side: 'buy',
      shares: 4,
      price: '71.8000',
      fee: '0.20',
      filledOn: '2026-12-08',
      orderKind: 'main',
    });
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('sends no orderKind for an edit of a fill without one', async () => {
    await mount({ fill: IB_FILLS[1] });
    expect((elementByTestId('ibFillKindSelect') as HTMLSelectElement).value).toBe('');
    await h.click('Save');
    expect('orderKind' in (calls[0]!.body as object)).toBe(false);
  });

  it('keeps a fee typed during an edit when the shares change', async () => {
    await mount({ fill: IB_FILLS[0] });
    await h.type('ibFillFeeInput', '1.00');
    await h.type('ibFillSharesInput', '5');
    expect(h.value('ibFillFeeInput')).toBe('1.00');
    await h.click('Save');
    expect((calls[0]!.body as { fee: string }).fee).toBe('1.00');
  });

  it('confirms before deleting from the edit form', async () => {
    await mount({ fill: IB_FILLS[0] });
    await h.clickId('ibFillDeleteBtn');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Delete this fill (3 shares)?');
    expect(calls).toHaveLength(0);

    await h.click('Cancel');
    expect(h.value('ibFillSharesInput')).toBe('3');
    expect(closed).toBe(0);

    await h.clickId('ibFillDeleteBtn');
    await h.click('Delete for real');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('DELETE');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/fills/12');
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('opens on the confirm step with startOnDelete, and Cancel closes the dialog', async () => {
    await mount({ fill: IB_FILLS[0], startOnDelete: true });
    expect(h.findButton('Delete for real')).toBeDefined();
    await h.click('Cancel');
    expect(closed).toBe(1);
    expect(calls).toHaveLength(0);
  });
});
