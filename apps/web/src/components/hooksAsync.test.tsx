// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useAsync } = await import('./hooks');
const { ApiError, getToken, setToken } = await import('../api');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

interface Call {
  arg: number;
  resolve: (v: string) => void;
  reject: (e: unknown) => void;
}

describe('useAsync keeps only the latest call', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: Call[];
  let seen: { data: string | undefined; error: string | undefined; loading: boolean; reload: () => Promise<void> };

  function Probe({ arg }: { arg: number }) {
    seen = useAsync(
      () =>
        new Promise<string>((resolve, reject) => {
          calls.push({ arg, resolve, reject });
        }),
      [arg],
    );
    return null;
  }

  const show = (arg: number) => act(async () => root.render(d(Probe, { arg })));
  const settle = (call: Call, how: 'ok' | 'fail', text = call.arg.toString()) =>
    act(async () => (how === 'ok' ? call.resolve(text) : call.reject(new Error(`boom ${text}`))));
  const reload = () => act(async () => void seen.reload());

  beforeEach(() => {
    calls = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('an older success arriving after a newer one is ignored', async () => {
    await show(1);
    await show(2);
    await settle(calls[1]!, 'ok', 'new');
    await settle(calls[0]!, 'ok', 'old');
    expect(seen.data).toBe('new');
    expect(seen.loading).toBe(false);
  });

  it('a newer success arriving after an older one wins and loading ends only then', async () => {
    await show(1);
    await show(2);
    await settle(calls[0]!, 'ok', 'old');
    expect(seen.data).toBeUndefined();
    expect(seen.loading).toBe(true);
    await settle(calls[1]!, 'ok', 'new');
    expect(seen.data).toBe('new');
    expect(seen.loading).toBe(false);
  });

  it('an older failure arriving after a newer success leaves the data and no error', async () => {
    await show(1);
    await show(2);
    await settle(calls[1]!, 'ok', 'new');
    await settle(calls[0]!, 'fail');
    expect(seen.data).toBe('new');
    expect(seen.error).toBeUndefined();
  });

  it('an older success arriving after a newer failure leaves the failure', async () => {
    await show(1);
    await show(2);
    await settle(calls[1]!, 'fail');
    await settle(calls[0]!, 'ok', 'old');
    expect(seen.data).toBeUndefined();
    expect(seen.error).toBeDefined();
    expect(seen.loading).toBe(false);
  });

  it('an older failure arriving first does not end loading or show an error', async () => {
    await show(1);
    await show(2);
    await settle(calls[0]!, 'fail');
    expect(seen.error).toBeUndefined();
    expect(seen.loading).toBe(true);
    await settle(calls[1]!, 'ok', 'new');
    expect(seen.data).toBe('new');
    expect(seen.error).toBeUndefined();
  });

  it('a reload started after the first call wins over the first call, whichever answers last', async () => {
    await show(1);
    await reload();
    await settle(calls[1]!, 'ok', 'reloaded');
    await settle(calls[0]!, 'ok', 'first');
    expect(seen.data).toBe('reloaded');
  });

  it('a deps change after a reload wins over the reload', async () => {
    await show(1);
    await settle(calls[0]!, 'ok', 'first');
    await reload();
    await show(2);
    await settle(calls[2]!, 'ok', 'for 2');
    await settle(calls[1]!, 'ok', 'stale reload');
    expect(seen.data).toBe('for 2');
    expect(seen.loading).toBe(false);
  });

  it('a reload after a deps change wins over the deps change', async () => {
    await show(1);
    await show(2);
    await reload();
    await settle(calls[2]!, 'ok', 'reload');
    await settle(calls[1]!, 'ok', 'for 2');
    await settle(calls[0]!, 'ok', 'for 1');
    expect(seen.data).toBe('reload');
    expect(seen.loading).toBe(false);
  });

  it('an outcome arriving after unmount touches nothing: its 401 does not even sign the operator out', async () => {
    setToken('live-token');
    try {
      await show(1);
      await act(async () => root.unmount());
      await act(async () => calls[0]!.reject(new ApiError(401, 'unauthorized')));
      expect(getToken()).toBe('live-token');
    } finally {
      setToken(null);
      root = createRoot(container);
    }
  });

  it('under StrictMode the first load ends loading and shows its data', async () => {
    await act(async () => root.render(d(React.StrictMode, null, d(Probe, { arg: 1 }))));
    expect(seen.loading).toBe(true);
    // StrictMode runs the effect twice: the first call is the superseded one, the last call is the one that counts.
    const last = calls[calls.length - 1]!;
    for (const c of calls.slice(0, -1)) await settle(c, 'ok', 'superseded');
    expect(seen.loading).toBe(true);
    await settle(last, 'ok', 'real');
    expect(seen.data).toBe('real');
    expect(seen.loading).toBe(false);
  });
});
