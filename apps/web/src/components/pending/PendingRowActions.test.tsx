// PendingRowActions: the Edit and Reject links of a waiting row in a line of the pending review, named by their row.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingRowActions } = await import('./PendingRowActions');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('PendingRowActions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let pressed: string[];

  const mount = (props: Record<string, unknown> = {}) =>
    act(async () =>
      root.render(
        d(PendingRowActions, {
          testIdPrefix: 'xPending',
          row: { id: 7 },
          fill: 'Buy 3 @ $44.39 on 2026-12-08',
          onEdit: () => pressed.push('edit'),
          onReject: () => pressed.push('reject'),
          ...props,
        }),
      ),
    );
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    pressed = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('draws Edit and Reject as small links, names each by its row and runs the matching callback', async () => {
    await mount();
    expect(btn('xPendingEdit-7').textContent).toBe('Edit');
    expect(btn('xPendingReject-7').textContent).toBe('Reject');
    for (const kind of ['Edit', 'Reject']) {
      expect(btn(`xPending${kind}-7`).getAttribute('type')).toBe('button');
      expect(btn(`xPending${kind}-7`).className).toContain('text-[11px]');
    }
    expect(btn('xPendingEdit-7').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $44.39 on 2026-12-08');
    expect(btn('xPendingReject-7').getAttribute('aria-label')).toBe('Reject: Buy 3 @ $44.39 on 2026-12-08');
    await act(async () => {
      btn('xPendingEdit-7').click();
      btn('xPendingReject-7').click();
    });
    expect(pressed).toEqual(['edit', 'reject']);
  });

  it('has no Confirm: a row is booked by its tick and "Confirm checked"', async () => {
    await mount();
    expect(byId('xPendingConfirm-7')).toBeNull();
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Edit', 'Reject']);
  });

  it('leaves Edit out when the row cannot be edited', async () => {
    await mount({ canEdit: false });
    expect(byId('xPendingEdit-7')).toBeNull();
    expect(btn('xPendingReject-7').textContent).toBe('Reject');
  });

  it('draws an Edit that cannot open now disabled and described by the reason, and Reject stays live', async () => {
    await mount({ editOff: 'whyNot' });
    expect(btn('xPendingEdit-7').disabled).toBe(true);
    expect(btn('xPendingEdit-7').getAttribute('aria-describedby')).toBe('whyNot');
    expect(btn('xPendingEdit-7').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $44.39 on 2026-12-08');
    await act(async () => {
      btn('xPendingEdit-7').click();
      btn('xPendingReject-7').click();
    });
    expect(pressed).toEqual(['reject']);
    // Larger where a finger has to hit them: under the width the view turns narrow at.
    expect(btn('xPendingReject-7').className).toContain('max-[959px]:py-1.5');
  });
});
