// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useConfirmAction } = await import('./useConfirmAction');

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

type Hook = ReturnType<typeof useConfirmAction<string>>;

describe('useConfirmAction', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let hook: Hook;
  let reload: () => Promise<void>;
  let reads: number;

  function Probe() {
    hook = useConfirmAction<string>(
      () => {
        reads += 1;
        return reload();
      },
      (err) => `failed: ${(err as Error).message}`,
    );
    return d('div', { 'data-testid': 'state' }, `${hook.open}|${hook.busy}|${hook.error}`);
  }
  const state = () => document.querySelector('[data-testid="state"]')!.textContent;

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    reads = 0;
    reload = () => Promise.resolve();
    await act(async () => root.render(d(Probe)));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('stays busy until onChanged resolves', async () => {
    let release: () => void = () => {};
    reload = () => new Promise<void>((resolve) => (release = resolve));
    await act(async () => hook.ask('q'));
    let finished = false;
    await act(async () => {
      void hook.run(async () => {}).then(() => (finished = true));
    });
    expect(reads).toBe(1);
    expect(state()).toBe('null|true|null');
    expect(finished).toBe(false);
    await act(async () => release());
    await h.flush();
    expect(finished).toBe(true);
    expect(state()).toBe('null|false|null');
  });

  it('a throw shows the error, keeps the question open, reads the run again and clears busy', async () => {
    await act(async () => hook.ask('q'));
    await act(async () => void hook.run(() => Promise.reject(new Error('boom'))));
    await h.flush();
    expect(state()).toBe('q|false|failed: boom');
    // after a refusal or a lost answer the run may not be what is shown
    expect(reads).toBe(1);
  });

  it('a send that answers false writes nothing: no reload, the question stays', async () => {
    await act(async () => hook.ask('q'));
    await act(async () => void hook.run(async () => false));
    await h.flush();
    expect(reads).toBe(0);
    expect(state()).toBe('q|false|null');
  });

  it('a second run while the first is busy sends nothing', async () => {
    let sent = 0;
    let release: () => void = () => {};
    reload = () => new Promise<void>((resolve) => (release = resolve));
    await act(async () => {
      void hook.run(async () => void (sent += 1));
      void hook.run(async () => void (sent += 1));
    });
    await act(async () => release());
    await h.flush();
    expect(sent).toBe(1);
  });
});
