// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { inputByTestId } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ReverseOnPriceField } = await import('./ReverseOnPriceField');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('ReverseOnPriceField', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changes: boolean[];

  const mount = (checked: boolean) =>
    act(async () => root.render(d(ReverseOnPriceField, { checked, onChange: (v: boolean) => changes.push(v) })));

  beforeEach(() => {
    changes = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows the label and calls onChange with the new state', async () => {
    await mount(false);
    expect(container.textContent).toBe(
      'Also enter reverse mode when the last close falls below average × (1 − accepted volatility range)',
    );
    expect(container.textContent).toBe(lookup('en', 'ib.reverseOnPriceLabel'));
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(false);
    await act(async () => inputByTestId('ibReverseOnPrice').click());
    expect(changes).toEqual([true]);
    await mount(true);
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(true);
    await act(async () => inputByTestId('ibReverseOnPrice').click());
    expect(changes).toEqual([true, false]);
  });
});
