// The run page's header stamp follows the display zone.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { splitRoute } from '../testing/runSplits';
import { VR_DETAIL } from '../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunPage } = await import('./VrRun');
const { DisplayZoneProvider } = await import('../displayZone');
const { ZONE_KEY } = await import('../zone');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('VrRunPage display zone', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    installFetchStub([
      splitRoute(5),
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/cash', json: [] },
      { url: '/api/vr/runs/5', json: VR_DETAIL },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem(ZONE_KEY);
  });

  it('the header stamp follows the display zone', async () => {
    const headerLine = () => document.querySelector('h1')!.parentElement!.textContent!;
    const renderIn = async (zone: string) => {
      localStorage.setItem(ZONE_KEY, zone);
      await act(async () => root.render(d(DisplayZoneProvider, null, d(VrRunPage, { id: 5 }))));
      await flush();
    };
    await renderIn('ny');
    expect(headerLine()).toContain('2026-11-05 09:00');
    act(() => root.unmount());
    root = createRoot(container);
    await renderIn('utc');
    expect(headerLine()).toContain('2026-11-05 14:00');
  });
});
