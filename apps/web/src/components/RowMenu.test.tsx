import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RowMenu } = await import('./RowMenu');
const { Modal } = await import('./Modal');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('RowMenu', () => {
  let container: HTMLDivElement;
  let outside: HTMLButtonElement;
  let root: ReturnType<typeof createRoot>;
  let selected: string[];
  let openAtSelect: boolean[];
  let focusAtSelect: (Element | null)[];

  const item = (id: string) => ({
    id,
    label: id,
    onSelect: () => {
      selected.push(id);
      openAtSelect.push(menu() !== null);
      focusAtSelect.push(document.activeElement);
    },
  });

  beforeEach(async () => {
    selected = [];
    openAtSelect = [];
    focusAtSelect = [];
    container = document.createElement('div');
    outside = document.createElement('button');
    document.body.append(container, outside);
    root = createRoot(container);
    const items = [item('edit'), { ...item('move'), disabled: true, hint: 'No free bucket' }, item('delete')];
    await act(async () => root.render(d(RowMenu, { id: 'rowMenu', label: 'Actions', items })));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    outside.remove();
  });

  const byElementId = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const button = () => byElementId('rowMenu');
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
  const click = (el: HTMLElement) => act(async () => el.click());
  const press = (key: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });

  it('opens and closes on click', async () => {
    expect(button().getAttribute('aria-label')).toBe('Actions');
    expect(button().getAttribute('aria-haspopup')).toBe('menu');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();

    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect([...menu()!.querySelectorAll('[role="menuitem"]')].map((el) => el.id)).toEqual(['edit', 'move', 'delete']);
    expect(document.activeElement).toBe(byElementId('edit'));

    await click(button());
    expect(menu()).toBeNull();
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('Escape closes and returns focus', async () => {
    await click(button());
    await press('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('arrows skip a disabled item and wrap', async () => {
    await click(button());
    await press('ArrowDown');
    expect(document.activeElement).toBe(byElementId('delete'));
    await press('ArrowDown');
    expect(document.activeElement).toBe(byElementId('edit'));
    await press('ArrowUp');
    expect(document.activeElement).toBe(byElementId('delete'));
    await press('ArrowUp');
    expect(document.activeElement).toBe(byElementId('edit'));
  });

  it('arrows go on from a focused disabled item', async () => {
    await click(button());
    await act(async () => byElementId('move').focus());
    await press('ArrowUp');
    expect(document.activeElement).toBe(byElementId('edit'));
    await act(async () => byElementId('move').focus());
    await press('ArrowDown');
    expect(document.activeElement).toBe(byElementId('delete'));
  });

  it('Tab closes the menu from the button', async () => {
    await click(button());
    await press('Tab');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('choosing an item closes the menu and calls onSelect once', async () => {
    await click(button());
    await click(byElementId('delete'));
    expect(selected).toEqual(['delete']);
    expect(menu()).toBeNull();
    expect(openAtSelect).toEqual([false]);
    // A dialog that onSelect opens records this as its opener.
    expect(focusAtSelect).toEqual([button()]);
  });

  it('a disabled item shows its hint and does not call onSelect', async () => {
    await click(button());
    const move = byElementId('move');
    expect(move.getAttribute('aria-disabled')).toBe('true');
    expect(move.textContent).toContain('No free bucket');
    await click(move);
    expect(selected).toEqual([]);
    expect(menu()).not.toBeNull();
  });

  it('a click outside closes', async () => {
    await click(button());
    await click(menu()!);
    expect(menu()).not.toBeNull();
    await click(outside);
    expect(menu()).toBeNull();
  });

  it('the list is position: fixed, below a button high on the screen', async () => {
    button().getBoundingClientRect = () => ({ top: 10, bottom: 34, left: 0, right: 40 }) as DOMRect;
    await click(button());
    expect(menu()!.style.position).toBe('fixed');
    expect(menu()!.style.top).toBe('38px');
    expect(menu()!.style.transform).toBe('');
  });

  it('the list opens upward from a button low on the screen, ending just above it', async () => {
    const top = window.innerHeight - 40;
    button().getBoundingClientRect = () => ({ top, bottom: top + 24, left: 0, right: 40 }) as DOMRect;
    // A phone with its address bar collapsed: the document's height is not the one fixed elements are placed in.
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: window.innerHeight - 100 });
    try {
      await click(button());
      expect(menu()!.style.bottom).toBe('');
      expect(menu()!.style.top).toBe(`${top - 4}px`);
      expect(menu()!.style.transform).toBe('translateY(-100%)');
    } finally {
      delete (document.documentElement as { clientHeight?: number }).clientHeight;
    }
  });

  it('closes when a scrolling ancestor scrolls or the window is resized', async () => {
    await click(button());
    await act(async () => container.dispatchEvent(new Event('scroll')));
    expect(menu()).toBeNull();
    await click(button());
    await act(async () => window.dispatchEvent(new Event('resize')));
    expect(menu()).toBeNull();
  });

  it('closing on a scroll or a resize puts focus back on the button', async () => {
    await click(button());
    expect(document.activeElement).toBe(byElementId('edit'));
    await act(async () => window.dispatchEvent(new Event('scroll')));
    expect(document.activeElement).toBe(button());
    await click(button());
    await act(async () => window.dispatchEvent(new Event('resize')));
    expect(document.activeElement).toBe(button());
  });

  it('a scroll leaves focus alone when it is not in the list', async () => {
    await click(button());
    await act(async () => outside.focus());
    await act(async () => window.dispatchEvent(new Event('scroll')));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  const renderItems = (ids: string[], disabled = false) =>
    act(async () => root.render(d(RowMenu, { id: 'rowMenu', label: 'Actions', items: ids.map((id) => ({ ...item(id), disabled })) })));

  it('closes when its items change while it is open, and focus returns to the button', async () => {
    await click(button());
    await renderItems(['edit', 'delete']);
    expect(menu()).toBeNull();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button());

    // Also when the focused item is the one that went.
    await click(button());
    await renderItems(['delete']);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('stays open when the same items are read again, and opens with new ones after a change', async () => {
    await click(button());
    await renderItems(['edit', 'move', 'delete'], true);
    expect(menu()).not.toBeNull();
    await click(button());
    await renderItems(['edit']);
    expect(menu()).toBeNull();
    await click(button());
    expect([...menu()!.querySelectorAll('[role="menuitem"]')].map((el) => el.id)).toEqual(['edit']);
  });

  it('with the first item off, focus goes to the first one that is on', async () => {
    await act(async () => root.render(d(RowMenu, { id: 'rowMenu', label: 'Actions', items: [{ ...item('edit'), disabled: true }, item('delete')] })));
    await click(button());
    expect(document.activeElement).toBe(byElementId('delete'));
  });

  it('with every item off, focus goes to the first, the arrows stay and Escape closes', async () => {
    await renderItems(['edit', 'delete'], true);
    await click(button());
    expect(document.activeElement).toBe(byElementId('edit'));
    await press('ArrowDown');
    await press('ArrowUp');
    expect(document.activeElement).toBe(byElementId('edit'));
    await press('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('Escape inside a dialog closes the menu and leaves the dialog open', async () => {
    let closed = 0;
    const onClose = () => (closed += 1);
    await act(async () => root.render(d(Modal, { title: 'Around', onClose, children: d(RowMenu, { id: 'rowMenu', label: 'Actions', items: [item('edit')] }) })));
    await click(button());
    await press('Escape');
    expect(menu()).toBeNull();
    expect(closed).toBe(0);
    await press('Escape');
    expect(closed).toBe(1);
  });

  it('leaves no listener behind when unmounted while open', async () => {
    const live = new Set<string>();
    const restore: (() => void)[] = [];
    for (const [name, target] of [['window', window], ['document', document]] as const) {
      const { addEventListener: add, removeEventListener: remove } = target;
      const key = (type: string) => `${name} ${type}`;
      target.addEventListener = ((type: string, ...rest: [EventListener, boolean?]) => {
        live.add(key(type));
        add.call(target, type, ...rest);
      }) as typeof add;
      target.removeEventListener = ((type: string, ...rest: [EventListener, boolean?]) => {
        live.delete(key(type));
        remove.call(target, type, ...rest);
      }) as typeof remove;
      restore.push(() => Object.assign(target, { addEventListener: add, removeEventListener: remove }));
    }
    try {
      await click(button());
      expect([...live].sort()).toEqual(['document click', 'document visibilitychange', 'window blur', 'window resize', 'window scroll']);
      await act(async () => root.render(null));
      expect([...live]).toEqual([]);
    } finally {
      for (const undo of restore) undo();
    }
  });
});
