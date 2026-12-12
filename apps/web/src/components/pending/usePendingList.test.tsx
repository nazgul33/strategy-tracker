// usePendingList: the first read, a read asked for by a changed `refreshKey`, and `reading` while it runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { usePendingList } = await import('./usePendingList');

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

describe('usePendingList', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let loads: number;
  let gate: Promise<void> | null;
  let hook: ReturnType<typeof usePendingList<number>>;

  function Probe({ refreshKey }: { refreshKey?: number }) {
    hook = usePendingList(
      async () => {
        loads += 1;
        if (gate !== null && loads > 1) await gate;
        return [loads];
      },
      [1],
      refreshKey,
    );
    return d('div', { 'data-testid': 'state' }, `${hook.data?.join(',')}|${hook.reading}`);
  }
  const state = () => document.querySelector('[data-testid="state"]')!.textContent;

  beforeEach(async () => {
    loads = 0;
    gate = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe, { refreshKey: 0 })));
    await h.flush();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('reads once at first and is not reading after it', () => {
    expect(loads).toBe(1);
    expect(state()).toBe('1|false');
  });

  it('a changed refreshKey reads again in place, with reading true until the list is back', async () => {
    let release: () => void = () => {};
    gate = new Promise<void>((resolve) => (release = resolve));
    await act(async () => root.render(d(Probe, { refreshKey: 1 })));
    expect(state()).toBe('1|true');
    await act(async () => release());
    await h.flush();
    expect(state()).toBe('2|false');
  });

  it('an unchanged refreshKey reads nothing', async () => {
    await act(async () => root.render(d(Probe, { refreshKey: 0 })));
    await h.flush();
    expect(loads).toBe(1);
  });

  it('read() is reading too', async () => {
    let release: () => void = () => {};
    gate = new Promise<void>((resolve) => (release = resolve));
    await act(async () => void hook.read());
    expect(state()).toBe('1|true');
    await act(async () => release());
    await h.flush();
    expect(state()).toBe('2|false');
  });
});
