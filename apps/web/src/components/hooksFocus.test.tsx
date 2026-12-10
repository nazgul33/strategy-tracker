// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useRefreshOnFocus } = await import('./hooks');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('useRefreshOnFocus', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let bumps = 0;
  let now = 1_000_000;
  let clock: ReturnType<typeof spyOn>;
  let visibility: 'visible' | 'hidden' = 'visible';

  function Probe() {
    useRefreshOnFocus(() => {
      bumps += 1;
    });
    return null;
  }

  beforeEach(async () => {
    bumps = 0;
    now = 1_000_000;
    visibility = 'visible';
    clock = spyOn(Date, 'now').mockImplementation(() => now);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clock.mockRestore();
  });

  const focus = () => act(async () => void window.dispatchEvent(new Event('focus')));
  const visibilityChange = (to: 'visible' | 'hidden') =>
    act(async () => {
      visibility = to;
      document.dispatchEvent(new Event('visibilitychange'));
    });

  it('a focus event bumps once', async () => {
    await focus();
    expect(bumps).toBe(1);
  });

  it('two focus events within 30 s bump once; a third after 30 s bumps again', async () => {
    await focus();
    now += 29_999;
    await focus();
    expect(bumps).toBe(1);
    now += 1;
    await focus();
    expect(bumps).toBe(2);
  });

  it('visibilitychange to visible bumps; to hidden does not', async () => {
    await visibilityChange('hidden');
    expect(bumps).toBe(0);
    await visibilityChange('visible');
    expect(bumps).toBe(1);
  });

  it('a focus and a visibilitychange together (switching back to the tab) bump once', async () => {
    await focus();
    await visibilityChange('visible');
    expect(bumps).toBe(1);
  });

  it('stops listening after unmount', async () => {
    await act(async () => root.unmount());
    root = createRoot(container);
    await focus();
    expect(bumps).toBe(0);
  });
});
