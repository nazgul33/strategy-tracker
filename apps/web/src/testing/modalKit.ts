// The shared dialog's test kit: the host component and the DOM helpers. React, react-dom and Modal load inside the
// function because they have to load after GlobalRegistrator.register().
export interface HostProps {
  closeOnEscape?: boolean;
  /** Drop the opener from the tree once the dialog is open, so closing the
   * dialog has to cope with a detached opener. */
  dropOpenerWhenOpen?: boolean;
}

export async function modalKit() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { Modal, MODAL_FOCUSABLE } = await import('../components/Modal');
  const d = React.createElement;

  function Host({ closeOnEscape, dropOpenerWhenOpen }: HostProps) {
    const [open, setOpen] = React.useState(false);
    const [innerOpen, setInnerOpen] = React.useState(false);
    return d(
      'div',
      null,
      !(dropOpenerWhenOpen && open) &&
        d('button', { key: 'opener', id: 'opener', onClick: () => setOpen(true) }, 'Open'),
      open &&
        d(
          Modal,
          {
            key: 'outer',
            title: 'Test dialog',
            onClose: () => setOpen(false),
            closeOnEscape,
            children: d(
              React.Fragment,
              null,
              d('input', { 'data-testid': 'first' }),
              d('button', { key: 'openInner', onClick: () => setInnerOpen(true) }, 'Open inner'),
              d('button', { key: 'last', 'data-testid': 'last' }, 'Last'),
              innerOpen &&
                d(Modal, {
                  key: 'inner',
                  title: 'Inner dialog',
                  onClose: () => setInnerOpen(false),
                  children: d(
                    React.Fragment,
                    null,
                    d('input', { 'data-testid': 'inner' }),
                    d('button', { key: 'innerDone', 'data-testid': 'innerDone' }, 'Inner done'),
                  ),
                }),
            ),
          },
        ),
    );
  }

  function byTestId(id: string): HTMLElement {
    const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    if (!el) throw new Error(`[data-testid=${id}] not found`);
    return el;
  }

  function byId(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`#${id} not found`);
    return el;
  }

  function topPanel(): Element {
    const panels = Array.from(document.querySelectorAll('[data-modal-panel]'));
    const last = panels[panels.length - 1];
    if (!last) throw new Error('no dialog on screen');
    return last;
  }

  function focusablesOf(root: Element): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE));
  }

  function headerClose(panel: Element): HTMLButtonElement {
    const btn = Array.from(panel.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Cancel');
    if (!btn) throw new Error('header close button not found');
    return btn as HTMLButtonElement;
  }

  // A bubbling keydown, like a real keystroke from the focused control.
  function press(el: Element, key: string, shift = false): KeyboardEvent {
    const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, shiftKey: shift });
    act(() => el.dispatchEvent(ev));
    return ev;
  }

  const focus = async (el: Element) => {
    await act(async () => (el as HTMLElement).focus());
  };

  const click = async (el: Element) => {
    await act(async () => (el as HTMLElement).click());
  };

  const dialogCount = () => document.querySelectorAll('[role=dialog]').length;

  return { React, createRoot, act, Modal, d, Host, byTestId, byId, topPanel, focusablesOf, headerClose, press, focus, click, dialogCount };
}
