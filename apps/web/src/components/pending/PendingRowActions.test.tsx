// PendingRowActions: the buttons of a waiting row, named by their row, and the notes that belong to them.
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

  const mount = (props: Record<string, unknown> = {}, children?: unknown) =>
    act(async () =>
      root.render(
        d(
          PendingRowActions,
          {
            testIdPrefix: 'xPending',
            row: { id: 7, dateAfterToday: false },
            fill: 'Buy 3 @ $44.39 on 2026-12-08',
            futureHint: 'Edit the date.',
            busy: false,
            busyRow: null,
            onEdit: () => pressed.push('edit'),
            onConfirm: () => pressed.push('confirm'),
            onReject: () => pressed.push('reject'),
            ...props,
          },
          children as never,
        ),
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

  it('names every button by its row and runs the matching callback', async () => {
    await mount();
    expect(btn('xPendingEdit-7').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $44.39 on 2026-12-08');
    expect(btn('xPendingConfirm-7').getAttribute('aria-label')).toBe('Confirm: Buy 3 @ $44.39 on 2026-12-08');
    expect(btn('xPendingReject-7').getAttribute('aria-label')).toBe('Reject: Buy 3 @ $44.39 on 2026-12-08');
    await act(async () => {
      btn('xPendingEdit-7').click();
      btn('xPendingConfirm-7').click();
      btn('xPendingReject-7').click();
    });
    expect(pressed).toEqual(['edit', 'confirm', 'reject']);
    expect(btn('xPendingConfirm-7').getAttribute('aria-describedby')).toBeNull();
    expect(byId('xPendingFutureHint-7')).toBeNull();
  });

  it('disables Confirm of a row dated after today and describes it by the hint', async () => {
    await mount({ row: { id: 7, dateAfterToday: true } });
    expect(btn('xPendingConfirm-7').disabled).toBe(true);
    expect(btn('xPendingConfirm-7').getAttribute('aria-describedby')).toBe('xPendingFutureHint-7');
    expect(byId('xPendingFutureHint-7')!.id).toBe('xPendingFutureHint-7');
    expect(byId('xPendingFutureHint-7')!.textContent).toBe('Edit the date.');
    expect(btn('xPendingEdit-7').disabled).toBe(false);
  });

  it('disables every button while busy, and shows the busy mark on the row of the action', async () => {
    await mount({ busy: true, busyRow: 7 });
    for (const kind of ['Edit', 'Confirm', 'Reject']) expect(btn(`xPending${kind}-7`).disabled).toBe(true);
    expect(btn('xPendingConfirm-7').textContent).toBe('…');
  });

  it('leaves Confirm out when the row cannot be confirmed, and shows its notes and error', async () => {
    await mount({ canConfirm: false, error: 'Refused.' }, d('p', { 'data-testid': 'note' }, 'a note'));
    expect(byId('xPendingConfirm-7')).toBeNull();
    expect(byId('note')!.textContent).toBe('a note');
    expect(byId('xPendingError-7')!.getAttribute('role')).toBe('alert');
    expect(byId('xPendingError-7')!.textContent).toBe('Refused.');
  });

  it('as the links of a pending review line: Edit and Reject, small, named by their row, each running its callback', async () => {
    await mount({ links: true, canConfirm: false });
    expect(byId('xPendingConfirm-7')).toBeNull();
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
    await mount({ links: true, canConfirm: false, busy: true });
    for (const kind of ['Edit', 'Reject']) expect(btn(`xPending${kind}-7`).disabled).toBe(true);
  });
});
