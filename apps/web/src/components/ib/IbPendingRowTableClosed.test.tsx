// IbPendingRowTable: a row dated in an ended cycle does not say that its fill would settle a day (it cannot be confirmed, so the line would only mislead).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { IB_PENDING_BY_LABEL, IB_PENDING_CLOSED } from '../../testing/ibPending';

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

const NO_KIND = { hasImage: false, order: null, orderKind: null, bookKind: null } as const;
const CLOSED: IbPendingDto = { ...IB_PENDING_CLOSED, ...NO_KIND, settledByHand: false };
const OPEN: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], ...NO_KIND, id: 52, filledOn: CLOSED.filledOn };
const WARN_DAYS = [{ date: CLOSED.filledOn, assumedFills: 2 }];

describe('IbPendingRowTable: the settle line of a row in an ended cycle', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const text = (id: number) => document.querySelector(`[data-testid="ibPendingBooks-${id}"]`)?.textContent ?? null;
  const tone = (id: number) => document.querySelector(`[data-testid="ibPendingBooks-${id}"]`)?.className ?? '';
  const mount = async (rows: IbPendingDto[]) => {
    await act(async () =>
      root.render(d(IbPendingRowTable, { rows, busy: false, busyRow: null, rowErrors: {}, warnDays: WARN_DAYS, onEdit: () => undefined, onDecide: () => undefined })),
    );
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

  it('says the quiet "books with no order kind" on a closed row, even on a day a typed fill would settle', async () => {
    await mount([CLOSED]);
    expect(text(51)).toBe('books with no order kind');
    expect(tone(51)).toContain('text-muted-foreground');
    expect(tone(51)).not.toContain('text-warning');
  });

  it('still says it settles the day on an open row of the same day', async () => {
    await mount([CLOSED, OPEN]);
    expect(text(52)).toBe(
      'books with no order kind, which settles 2026-12-03: its other assumed fills stop counting. Set the order with Edit to keep them.',
    );
    expect(tone(52)).toContain('text-warning');
    expect(text(51)).toBe('books with no order kind');
  });
});
