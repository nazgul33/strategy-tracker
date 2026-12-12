// IbPendingRowTable: a marked row that re-reads a partly booked order says how many shares are booked already.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { IB_PENDING_MARKED } from '../../testing/ibPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRowTable } = await import('./IbPendingRowTable');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const GROWN: IbPendingDto = { ...IB_PENDING_MARKED, shares: 10, grownFrom: 4 };

describe('IbPendingRowTable: the grown hint', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (rows: IbPendingDto[]) => {
    await act(async () =>
      root.render(d(IbPendingRowTable, { rows, busy: false, busyRow: null, rowErrors: {}, warnDays: [], onEdit: () => undefined, onDecide: () => undefined })),
    );
  };
  const hint = (id: number) => document.querySelector(`[data-testid="ibPendingGrown-${id}"]`)?.textContent ?? null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('words the booked and the re-read shares', async () => {
    await mount([GROWN]);
    expect(hint(GROWN.id)).toBe(
      '4 shares of this order are already booked; Confirm books 10 more. Edit the booked fill to 10 and reject this row instead.',
    );
  });

  it('shows nothing for a row that has not grown', async () => {
    await mount([{ ...GROWN, grownFrom: null }]);
    expect(hint(GROWN.id)).toBeNull();
  });
});
