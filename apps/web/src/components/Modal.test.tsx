// The shared dialog's focus contract: opener capture, initial focus, a Tab cycle inside the panel (header close
// included), Escape with an opt-out, and restore to the opener when the panel goes away — including nested panels.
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

  it('focuses the first control when opened', async () => {
    await show();
    expect(document.activeElement).toBe(byTestId('first'));
  });

  it('restores focus to the opener when closed', async () => {
    await show();
    await focus(byTestId('last'));
    await click(headerClose(topPanel()));
    expect(dialogCount()).toBe(0);
    expect(document.activeElement).toBe(byId('opener'));
  });

  it('leaves focus alone when the opener is gone', async () => {
    await show({ dropOpenerWhenOpen: true });
    expect(document.getElementById('opener')).toBeNull();
    expect(document.activeElement).toBe(byTestId('first'));
    press(document.body, 'Escape');
    expect(dialogCount()).toBe(0);
    // No throw, and focus is not yanked onto a detached node.
    expect(document.activeElement).toBe(document.body);
  });

  it('sends Tab from the last control to the first', async () => {
    await show();
    const cycle = focusablesOf(topPanel());
    const first = cycle[0]!;
    const last = cycle[cycle.length - 1]!;
    expect(first).toBe(headerClose(topPanel()));
    expect(last).toBe(byTestId('last'));
    await focus(last);
    const ev = press(last, 'Tab');
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it('sends Shift-Tab from the first control to the last', async () => {
    await show();
    const cycle = focusablesOf(topPanel());
    const first = cycle[0]!;
    const last = cycle[cycle.length - 1]!;
    await focus(first);
    const ev = press(first, 'Tab', true);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('keeps focus inside when Tab is pressed outside the dialog', async () => {
    await show();
    // The page behind is inert, so nothing there can take focus; what is left is focus
    // falling to <body> (the focused control went away, or a click on the page chrome).
    await act(async () => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    const ev = press(document.body, 'Tab');
    expect(ev.defaultPrevented).toBe(true);
    // Pulled back to where an open dialog starts: the body's first control.
    expect(document.activeElement).toBe(byTestId('first'));
    expect(topPanel().contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape', async () => {
    await show();
    press(byTestId('first'), 'Escape');
    expect(dialogCount()).toBe(0);
  });

  it('does nothing on Escape when closeOnEscape is false', async () => {
    await show({ closeOnEscape: false });
    const before = document.activeElement;
    const ev = press(document.body, 'Escape');
    expect(ev.defaultPrevented).toBe(false);
    expect(dialogCount()).toBe(1);
    expect(document.activeElement).toBe(before);
  });

  it('returns focus to the outer dialog when the inner panel closes', async () => {
    await show();
    const openInner = Array.from(topPanel().querySelectorAll('button')).find((b) => b.textContent === 'Open inner')!;
    // A keyboard user would have tabbed to the control before opening the
    // inner dialog; focus() is what the trigger looks like at that point.
    await focus(openInner);
    await click(openInner);
    expect(dialogCount()).toBe(2);
    expect(document.activeElement).toBe(byTestId('inner'));

    press(document.body, 'Escape');
    expect(dialogCount()).toBe(1);
    expect(document.activeElement).toBe(openInner);
  });
});
