// usePendingActions: one action at a time, the notes an action clears and the re-read that follows an edit.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { usePendingActions } = await import('./usePendingActions');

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

type Hook = ReturnType<typeof usePendingActions<string>>;

describe('usePendingActions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let hook: Hook;
  let reads: number;
  let changed: number;
  let actions: number;
  let dropped: number;

  function Probe() {
    hook = usePendingActions<string>(
      async () => {
        reads += 1;
      },
      () => (changed += 1),
      () => (actions += 1),
      () => (dropped += 1),
    );
    return d('div', { 'data-testid': 'state' }, `${hook.busy}|${hook.panelError}|${hook.summary}`);
  }
  const state = () => document.querySelector('[data-testid="state"]')!.textContent;

  beforeEach(async () => {
    reads = 0;
    changed = 0;
    actions = 0;
    dropped = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe)));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('drops a second action started before the first has ended', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let runs = 0;
    await act(async () => {
      void hook.exclusive(5, async () => {
        runs += 1;
        await gate;
      });
      void hook.exclusive(6, async () => {
        runs += 1;
      });
    });
    expect(runs).toBe(1);
    expect(state()).toBe('5|null|null');
    await act(async () => release());
    await h.flush();
    expect(state()).toBe('null|null|null');
    await act(async () => void hook.exclusive(6, async () => void (runs += 1)));
    expect(runs).toBe(2);
  });

  it('is free again after an action that threw', async () => {
    await act(async () => void hook.exclusive('all', async () => Promise.reject(new Error('x'))).catch(() => {}));
    await h.flush();
    expect(state()).toBe('null|null|null');
    expect(hook.acting.current).toBe(false);
  });

  it('settle drops the notes, shows the message, re-reads the list and reports the change', async () => {
    await act(async () => {
      hook.setSummary('old summary');
      hook.setPanelError('old error');
    });
    expect(state()).toBe('null|old error|old summary');
    await act(async () => void hook.settle('No longer waiting.'));
    await h.flush();
    expect(state()).toBe('null|No longer waiting.|null');
    expect([reads, changed, actions, dropped]).toEqual([1, 1, 1, 1]);
  });

  it('settle with no message leaves no panel error', async () => {
    await act(async () => hook.setPanelError('old error'));
    await act(async () => void hook.settle());
    await h.flush();
    expect(state()).toBe('null|null|null');
  });
});
