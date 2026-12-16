// The shared dialog as an alert (`alert`): its role, name and description, the ways out it leaves, its place in a stack of dialogs, and
// `returnFocus`, the control focus goes to when it closes.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { modalKit } from '../testing/modalKit';

GlobalRegistrator.register();

const { React, createRoot, act, Modal, d, byTestId, byId, topPanel, press, focus, click } = await modalKit();

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface HostProps {
  /** The alert opens inside a plain dialog. */
  nested?: boolean;
  /** The control `returnFocus` names is disabled when the alert closes. */
  targetDisabled?: boolean;
  /** The alert names no control to return to. */
  noTarget?: boolean;
}

function Host({ nested = false, targetDisabled = false, noTarget = false }: HostProps) {
  const [open, setOpen] = React.useState(false);
  const alert =
    open &&
    d(Modal, {
      key: 'alert',
      title: 'Not everything was written',
      alert: true,
      describedBy: 'what',
      onClose: () => setOpen(false),
      returnFocus: noTarget ? undefined : () => document.getElementById('target'),
      children: d(
        React.Fragment,
        null,
        d('p', { id: 'what' }, 'One day was refused.'),
        d('button', { 'data-testid': 'ok', 'data-autofocus': true, onClick: () => setOpen(false) }, 'OK'),
      ),
    });
  const opener = d('button', { key: 'opener', id: 'opener', onClick: () => setOpen(true) }, 'Open');
  return d(
    'div',
    null,
    d('button', { key: 'target', id: 'target', disabled: targetDisabled }, 'Target'),
    nested ? d(Modal, { key: 'outer', title: 'Outer', onClose: () => {}, children: d(React.Fragment, null, opener, alert) }) : [opener, alert],
  );
}

describe('Modal as an alert', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const show = async (props: HostProps = {}) => {
    await act(async () => root.render(d(Host, props)));
    await focus(byId('opener'));
    await click(byId('opener'));
  };
  const alertDialog = () => document.querySelector('[role=alertdialog]');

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

  it('is an alertdialog named by its title and described by the element the caller names', async () => {
    await show();
    const dialog = alertDialog()!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.hasAttribute('aria-label')).toBe(false);
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent).toBe('Not everything was written');
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toBe('One day was refused.');
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(document.activeElement).toBe(byTestId('ok'));
  });

  it('has no close mark and the backdrop does not close it; its own button and Escape do', async () => {
    await show();
    expect([...topPanel().querySelectorAll('button')].map((b) => b.textContent)).toEqual(['OK']);
    await click(alertDialog()!);
    expect(alertDialog()).not.toBeNull();
    const ev = press(document.body, 'Escape');
    expect(ev.defaultPrevented).toBe(true);
    expect(alertDialog()).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('opened inside a dialog, it owns Escape and the Tab key', async () => {
    await show({ nested: true });
    expect(byId('opener').closest('[inert]')).not.toBeNull();
    // Focus behind the alert is pulled back to its button.
    document.body.focus();
    expect(press(document.body, 'Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('ok'));
    press(document.body, 'Escape');
    expect(alertDialog()).toBeNull();
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
  });

  it('returns focus to the control returnFocus names, not to its opener', async () => {
    await show();
    await click(byTestId('ok'));
    expect(document.activeElement).toBe(byId('target'));
  });

  it('returns focus to its opener when that control is disabled, or when none is named', async () => {
    await show({ targetDisabled: true });
    await click(byTestId('ok'));
    expect(document.activeElement).toBe(byId('opener'));
    await act(async () => root.render(d(Host, { noTarget: true })));
    await focus(byId('opener'));
    await click(byId('opener'));
    press(document.body, 'Escape');
    expect(document.activeElement).toBe(byId('opener'));
  });
});
