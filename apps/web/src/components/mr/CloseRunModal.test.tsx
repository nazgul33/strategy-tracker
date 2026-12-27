// The MR close dialog says what the close does to the open orders; VR and IB keep their own words.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrCloseRunModal } = await import('./CloseRunModal');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrCloseRunModal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('says the open orders are cancelled here and to cancel any still live at the broker', async () => {
    await act(async () => root.render(React.createElement(MrCloseRunModal, { busy: false, onCancel: () => undefined, onConfirm: () => undefined })));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Close this run? No further buys. Its open orders are cancelled here; cancel any still live at your broker.',
    );
  });
});
