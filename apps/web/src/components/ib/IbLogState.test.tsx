// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLogStateDto } from '../../api.ib.types';
import { elementByTestId } from '../../testing/dom';
import { IB_LOG } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbLogState } = await import('./IbLogState');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbLogState', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (state: IbLogStateDto) => {
    await act(async () => root.render(d(IbLogState, { state })));
    return (elementByTestId('ibLogState').textContent ?? '').replace(/\s+/g, '');
  };
  const renderWhole = async (state: IbLogStateDto) => {
    await act(async () => root.render(d(IbLogState, { state })));
    return container.textContent ?? '';
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('a plan with budgetCents shows "Daily budget"; one with unitCents shows "Unit"', async () => {
    const { unitCents: _unit, ...engine5 } = IB_LOG.state;
    const budget = await render({ ...engine5, budgetCents: 31_250 });
    expect(budget).toContain('Dailybudget$312.50');
    expect(budget).not.toContain('Unit');
    const unit = await render(IB_LOG.state);
    expect(unit).toContain('Unit$500.00');
    expect(unit).not.toContain('Dailybudget');
  });

  it('a provisional state has no note of its own: the reference price says which close it is', async () => {
    const state = { ...IB_LOG.state, provisional: true, ref: { price: '600000', source: 'provisional-close' as const } };
    const text = await renderWhole(state);
    expect(text).not.toContain('Provisional:');
    expect(text).not.toContain('Resend to Telegram');
    expect(text).toContain('last close (provisional)');
  });
});
