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

  it.each([
    ['an older success arriving after a newer one is ignored', 'newer first', 'ok', 'ok'],
    ['a newer success arriving after an older one wins and loading ends only then', 'older first', 'ok', 'ok'],
    ['an older failure arriving after a newer success leaves the data and no error', 'newer first', 'ok', 'fail'],
    ['an older success arriving after a newer failure leaves the failure', 'newer first', 'fail', 'ok'],
    ['an older failure arriving first does not end loading or show an error', 'older first', 'ok', 'fail'],
  ] as const)('%s', async (_name, order, newer, older) => {
    await show(1);
    await show(2);
    const newerAnswers = () => settle(calls[1]!, newer, 'new');
    const olderAnswers = () => settle(calls[0]!, older, 'old');
    if (order === 'newer first') {
      await newerAnswers();
      await olderAnswers();
    } else {
      await olderAnswers();
      expect(seen).toMatchObject({ data: undefined, error: undefined, loading: true });
      await newerAnswers();
    }
    expect(seen.data).toBe(newer === 'ok' ? 'new' : undefined);
    expect(seen.error !== undefined).toBe(newer === 'fail');
    expect(seen.loading).toBe(false);
  });

  it('a reload started after the first call wins over the first call, whichever answers last', async () => {
    await show(1);
    await reload();
    await settle(calls[1]!, 'ok', 'reloaded');
    await settle(calls[0]!, 'ok', 'first');
    expect(seen.data).toBe('reloaded');
  });

  it('a reload overtaken by a newer call resolves only when the newest has ended', async () => {
    await show(1);
    await settle(calls[0]!, 'ok', 'first');
    let done = false;
    await act(async () => void seen.reload().then(() => (done = true)));
    await reload();
    await settle(calls[1]!, 'ok', 'older');
    expect(done).toBe(false);
    await settle(calls[2]!, 'ok', 'newest');
    expect(done).toBe(true);
    expect(seen.data).toBe('newest');
  });

  it('a reload still running at unmount resolves when it ends', async () => {
    await show(1);
    let done = false;
    await act(async () => void seen.reload().then(() => (done = true)));
    await act(async () => root.unmount());
    await settle(calls[1]!, 'ok', 'late');
    expect(done).toBe(true);
    root = createRoot(container);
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
