// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSplits } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { inputByTestId, setInputValue } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ReverseAboveField } = await import('./ReverseAboveField');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('ReverseAboveField', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let typed: string[];

  const mount = (value: string, splits: IbSplits) =>
    act(async () => root.render(d(ReverseAboveField, { value, splits, onChange: (v: string) => typed.push(v) })));

  beforeEach(() => {
    typed = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('label, hint, placeholder "19.0" for 20 splits and "39.0" for 40; typing calls onChange', async () => {
    await mount('17.4', 20);
    expect(container.textContent).toContain(lookup('en', 'ib.reverseAboveLabel'));
    expect(container.textContent).toContain(lookup('en', 'ib.reverseAboveHint'));
    const input = inputByTestId('ibReverseAboveInput');
    expect(input.value).toBe('17.4');
    expect(input.placeholder).toBe('19.0');
    expect(input.inputMode).toBe('decimal');
    await mount('', 40);
    expect(inputByTestId('ibReverseAboveInput').placeholder).toBe('39.0');
    await act(async () => setInputValue(inputByTestId('ibReverseAboveInput'), '30'));
    expect(typed).toEqual(['30']);
  });
});
