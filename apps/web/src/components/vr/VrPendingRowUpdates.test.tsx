// VrPendingRowTable: a row that updates a booked fill says so, and says what Confirm does.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { VR_PENDING } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingRowTable } = await import('./VrPendingRowTable');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('VrPendingRowTable: a row that updates a booked fill', () => {
  it('the web row says it updates the booked fill', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const rows = [{ ...VR_PENDING[1]!, updatesFill: { id: 77, shares: 4 } }, VR_PENDING[0]!];
    const noop = () => {};
    await act(async () =>
      root.render(React.createElement(VrPendingRowTable, { rows, busy: false, busyRow: null, rowErrors: {}, onEdit: noop, onDecide: noop })),
    );
    const note = container.querySelector('[data-testid="vrPendingUpdates-32"]');
    expect(note!.textContent).toBe('updates the booked fill of 4 shares: Confirm replaces it');
    expect(container.querySelector('[data-testid="vrPendingUpdates-31"]')).toBeNull();
    expect(container.querySelector('[data-testid="vrPendingDup-32"]')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});
