// The shared dialog's focus contract for several dialogs at once: Escape and inert across stacked and nested panels,
// autofocus under StrictMode, and non-dismissible dialogs.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { modalKit } from '../testing/modalKit';
import type { HostProps } from '../testing/modalKit';

GlobalRegistrator.register();

const { React, createRoot, act, Modal, d, Host, byTestId, byId, topPanel, focusablesOf, headerClose, press, focus, click, dialogCount } = await modalKit();

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('Modal focus behaviour', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const show = async (props: HostProps = {}) => {
    await act(async () => root.render(d(Host, props)));
    // A real activation — mouse or keyboard — focuses the button, and happy-dom's
    // programmatic click() does not, so move focus first.
    await focus(byId('opener'));
    await click(byId('opener'));
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('closes only the last dialog in document order on Escape when two are mounted', async () => {
    const closed: string[] = [];
    await act(async () =>
      root.render(
        d(
          'div',
          null,
          d(Modal, { title: 'First', onClose: () => closed.push('first'), children: d('button', null, 'a') }),
          d(Modal, { title: 'Second', onClose: () => closed.push('second'), children: d('button', null, 'b') }),
        ),
      ),
    );
    expect(dialogCount()).toBe(2);
    const [firstDialog, secondDialog] = Array.from(document.querySelectorAll('[role=dialog]'));
    expect(firstDialog!.closest('[inert]')).not.toBeNull();
    expect(secondDialog!.closest('[inert]')).toBeNull();

    press(document.body, 'Escape');

    expect(closed).toEqual(['second']);
  });

  // A result popup can arrive (after a request) while another dialog is open, and
  // sit earlier in the document: the one that opened last is the one in use.
  it('a dialog that opens later but earlier in the document owns Escape and stays reachable', async () => {
    const closed: string[] = [];
    const tree = (withFirst: boolean) =>
      d(
        'div',
        null,
        withFirst && d(Modal, { key: 'first', title: 'First', onClose: () => closed.push('first'), children: d('button', null, 'a') }),
        d(Modal, { key: 'second', title: 'Second', onClose: () => closed.push('second'), children: d('button', null, 'b') }),
      );
    await act(async () => root.render(tree(false)));
    await act(async () => root.render(tree(true)));
    const [firstDialog, secondDialog] = Array.from(document.querySelectorAll('[role=dialog]'));
    expect(firstDialog!.getAttribute('aria-label')).toBe('First');
    expect(firstDialog!.closest('[inert]')).toBeNull();
    expect(secondDialog!.closest('[inert]')).not.toBeNull();

    press(document.body, 'Escape');

    expect(closed).toEqual(['first']);
  });

  // StrictMode (main.tsx) simulates an unmount and re-mount on mount; the
  // simulated cleanup must not restore focus to the opener over the autoFocus child.
  it('keeps focus on the autoFocus child under StrictMode, and restores the opener on close', async () => {
    function StrictHost() {
      const [open, setOpen] = React.useState(false);
      return d(
        'div',
        null,
        d('button', { id: 'opener', onClick: () => setOpen(true) }, 'Open'),
        open &&
          d(Modal, {
            title: 'Strict dialog',
            onClose: () => setOpen(false),
            children: d(
              React.Fragment,
              null,
              d('button', { 'data-testid': 'danger' }, 'Danger'),
              d('button', { 'data-testid': 'safe', autoFocus: true, 'data-autofocus': true }, 'Safe'),
            ),
          }),
      );
    }
    await act(async () => root.render(d(React.StrictMode, null, d(StrictHost))));
    await focus(byId('opener'));
    await click(byId('opener'));
    expect(document.activeElement).toBe(byTestId('safe'));
    expect(byId('opener').closest('[inert]')).not.toBeNull();

    await click(headerClose(topPanel()));
    expect(dialogCount()).toBe(0);
    expect(document.activeElement).toBe(byId('opener'));
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('prefers a data-autofocus child over the first control, on open and on a Tab from outside', async () => {
    await act(async () =>
      root.render(
        d(Modal, {
          title: 'Marked',
          onClose: () => {},
          children: d(
            React.Fragment,
            null,
            d('input', { 'data-testid': 'first' }),
            d('button', { 'data-testid': 'marked', 'data-autofocus': true }, 'Marked'),
          ),
        }),
      ),
    );
    expect(document.activeElement).toBe(byTestId('marked'));
    document.body.focus();
    const ev = press(document.body, 'Tab');
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('marked'));
  });

  const inertOutside = (el: Element) => el.closest('[inert]') !== null;

  it('makes the page behind inert while open, and nothing stays inert after it closes', async () => {
    const outside = document.createElement('p');
    document.body.appendChild(outside);
    try {
      await show();
      expect(inertOutside(byId('opener'))).toBe(true);
      expect(inertOutside(outside)).toBe(true);
      expect(inertOutside(topPanel())).toBe(false);
      expect(document.body.hasAttribute('inert')).toBe(false);
      await click(headerClose(topPanel()));
      expect(document.querySelector('[inert]')).toBeNull();
    } finally {
      outside.remove();
    }
  });

  it('an inner dialog makes the rest of the outer one inert, and gives it back on close', async () => {
    await show();
    const openInner = Array.from(topPanel().querySelectorAll('button')).find((b) => b.textContent === 'Open inner')!;
    await focus(openInner);
    await click(openInner);
    expect(inertOutside(byTestId('first'))).toBe(true);
    expect(inertOutside(openInner)).toBe(true);
    expect(inertOutside(byTestId('inner'))).toBe(false);
    expect(inertOutside(byId('opener'))).toBe(true);

    press(document.body, 'Escape');
    expect(dialogCount()).toBe(1);
    expect(inertOutside(byTestId('first'))).toBe(false);
    expect(inertOutside(byId('opener'))).toBe(true);

    press(document.body, 'Escape');
    expect(dialogCount()).toBe(0);
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('a non-dismissible dialog ignores Escape, the backdrop and ✕', async () => {
    let calls = 0;
    const onClose = () => {
      calls += 1;
    };
    const render = (dismissible: boolean) =>
      act(async () =>
        root.render(d(Modal, { title: 'Busy', onClose, dismissible, children: d('button', null, 'a') })),
      );
    await render(false);
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    await click(document.querySelector('[role=dialog]')!);
    const close = headerClose(topPanel());
    await click(close);
    expect(calls).toBe(0);
    expect(close.hasAttribute('disabled')).toBe(true);
    expect(close.classList.contains('disabled:opacity-50')).toBe(true);

    await render(true);
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(calls).toBe(1);
  });

  it('keeps the header close button in the tab order', async () => {
    await show();
    const close = headerClose(topPanel());
    // Shift-Tab backwards from the body's first control lands on the ✕.
    await focus(byTestId('first'));
    press(byTestId('first'), 'Tab', true);
    expect(document.activeElement).toBe(close);
  });
});

