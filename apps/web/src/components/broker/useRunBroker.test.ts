// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { RunBrokerDto } from '../../api.runBroker.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { brokerOrder, runBroker, runBrokerRoute } from '../../testing/runBroker';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useRunBroker } = await import('./useRunBroker');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('useRunBroker', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let seen: ReturnType<typeof useRunBroker>;
  let gets: string[];
  let route7: Route;
  let now = 1_000_000;
  let clock: ReturnType<typeof spyOn>;

  function Probe({ runId }: { runId: number }) {
    seen = useRunBroker(runId);
    return null;
  }

  beforeEach(() => {
    now = 1_000_000;
    clock = spyOn(Date, 'now').mockImplementation(() => now);
    route7 = runBrokerRoute(7, runBroker());
    installFetchStub([route7, runBrokerRoute(8, runBroker({ level: 'semi' }))]);
    gets = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') gets.push(String(input));
      return inner(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    clock.mockRestore();
  });

  const mount = async (runId = 7) => {
    await act(async () => root.render(d(Probe, { runId })));
    await flush();
  };
  const focus = async () => {
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
  };
  const setBroker = (broker: RunBrokerDto | null) => {
    route7.json = { broker };
  };

  it('is null until the read answers, then the broker', async () => {
    const held = holdNext('GET', '/api/runs/7/broker');
    await mount();
    expect(seen.broker).toBeNull();
    await act(async () => held.release());
    await flush();
    expect(seen.broker).toEqual(runBroker());
    expect(gets).toEqual(['/api/runs/7/broker']);
  });

  it('is null for an mPOP run and for an answer that is no broker', async () => {
    setBroker(null);
    await mount();
    expect(seen.broker).toBeNull();
    route7.json = [];
    await act(async () => seen.reload());
    expect(seen.broker).toBeNull();
  });

  it('reloads on focus', async () => {
    await mount();
    setBroker(runBroker({ orders: [brokerOrder()] }));
    await focus();
    expect(gets).toEqual(['/api/runs/7/broker', '/api/runs/7/broker']);
    expect(seen.broker!.orders).toHaveLength(1);

    // A second focus within 30 s reads nothing; one after it reads again.
    now += 29_999;
    await focus();
    expect(gets).toHaveLength(2);
    now += 1;
    await focus();
    expect(gets).toHaveLength(3);
  });

  it('reload reads again and resolves when the answer is in', async () => {
    await mount();
    setBroker(runBroker({ live: 'up' }));
    await act(async () => seen.reload());
    expect(seen.broker!.live).toBe('up');
  });

  it('a failed read leaves an mPOP look at first, and what is shown afterwards', async () => {
    route7.status = 404;
    route7.json = { error: 'not found' };
    await mount();
    expect(seen.broker).toBeNull();

    route7.status = 200;
    setBroker(runBroker());
    await act(async () => seen.reload());
    expect(seen.broker).toEqual(runBroker());

    goOffline('GET', '/broker');
    await act(async () => seen.reload());
    expect(seen.broker).toEqual(runBroker());
  });

  it('another run starts from null and never shows the run before', async () => {
    await mount(7);
    expect(seen.broker!.level).toBe('manual');
    const held = holdNext('GET', '/api/runs/8/broker');
    await mount(8);
    expect(seen.broker).toBeNull();
    await act(async () => held.release());
    await flush();
    expect(seen.broker!.level).toBe('semi');
  });

  it('an answer that comes after the unmount is dropped', async () => {
    const held = holdNext('GET', '/api/runs/7/broker');
    await mount();
    act(() => root.render(null));
    await act(async () => held.release());
    await flush();
    expect(seen.broker).toBeNull();
  });
});
