// An open row menu closes when the window is left, without moving focus: a re-read on return can move its row.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RowMenu } = await import('./RowMenu');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('RowMenu when the window is left', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let buttonFocused: number;

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const items = ['edit', 'delete'].map((id) => ({ id, label: id, onSelect: () => {} }));
    await act(async () => root.render(d(RowMenu, { id: 'rowMenu', label: 'Actions', items })));
    buttonFocused = 0;
    const focus = button().focus.bind(button());
    button().focus = (options) => {
      buttonFocused += 1;
      focus(options);
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete (document as { visibilityState?: string }).visibilityState;
  });

  const button = () => document.getElementById('rowMenu') as HTMLButtonElement;
  const menu = () => document.querySelector('[role="menu"]');
  const click = () => act(async () => button().click());
  const blurWindow = () => act(async () => void window.dispatchEvent(new window.Event('blur')));
  const turnPage = (state: 'hidden' | 'visible') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    return act(async () => void document.dispatchEvent(new window.Event('visibilitychange')));
  };

  it('an open menu closes when the window loses focus', async () => {
    await click();
    // Focus moving between elements blurs them, not the window.
    await act(async () => document.getElementById('delete')!.focus());
    expect(menu()).not.toBeNull();

    await blurWindow();
    expect(menu()).toBeNull();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(buttonFocused).toBe(0);
  });

  it('an open menu closes when the page is hidden', async () => {
    await click();
    await turnPage('visible');
    expect(menu()).not.toBeNull();

    await turnPage('hidden');
    expect(menu()).toBeNull();
    expect(buttonFocused).toBe(0);
  });

  it('the blur and visibility listeners are removed when the menu closes', async () => {
    const live = new Map<string, Set<unknown>>([['window blur', new Set()], ['document visibilitychange', new Set()]]);
    const restore: (() => void)[] = [];
    for (const [name, target] of [['window', window], ['document', document]] as const) {
      const { addEventListener: add, removeEventListener: remove } = target;
      target.addEventListener = ((type: string, handler: EventListener, capture?: boolean) => {
        live.get(`${name} ${type}`)?.add(handler);
        add.call(target, type, handler, capture);
      }) as typeof add;
      target.removeEventListener = ((type: string, handler: EventListener, capture?: boolean) => {
        live.get(`${name} ${type}`)?.delete(handler);
        remove.call(target, type, handler, capture);
      }) as typeof remove;
      restore.push(() => Object.assign(target, { addEventListener: add, removeEventListener: remove }));
    }
    const held = () => [...live.values()].map((handlers) => handlers.size);
    try {
      expect(held()).toEqual([0, 0]);
      for (const close of [click, blurWindow, () => turnPage('hidden')]) {
        await click();
        expect(held()).toEqual([1, 1]);
        await close();
        expect(menu()).toBeNull();
        expect(held()).toEqual([0, 0]);
      }
    } finally {
      for (const undo of restore) undo();
    }
  });
});
