import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunHistory } = await import('./RunHistory');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function closedDto(over: Partial<import('../../api').ClosedBucketDto> = {}): import('../../api').ClosedBucketDto {
  return {
    index: 0,
    shares: 60,
    buyPrice: '3402300',
    soldPrice: '3501000',
    buyFeeCents: 102,
    sellFeeCents: 105,
    openedOn: '2026-01-05',
    closedOn: '2026-01-09',
    ...over,
  };
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container.remove();
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

function render(node: React.ReactElement) {
  root = createRoot(container);
  return act(() => root.render(d(LangProvider, null, node)));
}

function rerender(node: React.ReactElement) {
  return act(() => root.render(d(LangProvider, null, node)));
}

function texts(selector: string): string[] {
  return [...container.querySelectorAll(selector)].map((el) => el.textContent ?? '');
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
}

describe('MrRunHistory', () => {
  it('renders repeated same-date rows', async () => {
    // Partial sells close the same bucket index twice on one date, even with the
    // same figures: the row key must stay unique.
    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      await render(d(MrRunHistory, { closed: [closedDto({ shares: 60 }), closedDto({ shares: 40 }), closedDto({ shares: 40 })] }));
    } finally {
      console.error = originalError;
    }
    expect(texts('tbody tr td:nth-child(4)')).toEqual(['40', '40', '60']);
    const keyWarnings = logged.filter((args) => args.some((a) => String(a).includes('same key')));
    expect(keyWarnings).toEqual([]);
  });

  it('Update calls onRecalc and disables while pending', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    let calls = 0;
    const onRecalc = () => {
      calls += 1;
      return pending;
    };
    await render(d(MrRunHistory, { closed: [closedDto(), closedDto({ shares: 40 })], onRecalc }));
    expect(texts('thead th').at(-1)).toBe('Actions');
    const buttons = [...container.querySelectorAll('tbody button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Update', 'Update']);

    await click(buttons[0]!);
    expect(calls).toBe(1);
    // every line is disabled while one recalc is in flight
    expect(buttons.map((b) => b.hasAttribute('disabled'))).toEqual([true, true]);

    await act(async () => {
      resolve();
      await pending;
    });
    expect(buttons.map((b) => b.hasAttribute('disabled'))).toEqual([false, false]);
    expect(calls).toBe(1);
  });

  it('newest close first', async () => {
    const closed = [
      closedDto({ shares: 1, closedOn: '2026-01-09' }),
      closedDto({ shares: 2, closedOn: '2026-02-03' }),
      closedDto({ shares: 3, closedOn: '2026-01-15' }),
    ];
    await render(d(MrRunHistory, { closed }));
    expect(texts('tbody tr td:nth-child(3)')).toEqual(['2026-02-03', '2026-01-15', '2026-01-09']);
    expect(closed.map((c) => c.shares)).toEqual([1, 2, 3]);
  });

  it('equal close dates keep the later stored row first', async () => {
    const closed = [closedDto({ shares: 1 }), closedDto({ shares: 2, closedOn: '2026-01-12' }), closedDto({ shares: 3 })];
    await render(d(MrRunHistory, { closed }));
    expect(texts('tbody tr td:nth-child(4)')).toEqual(['2', '3', '1']);
  });

  it('25 rows show 20, then 25 after "Show 20 more", with "20 of 25" before', async () => {
    const closed = Array.from({ length: 25 }, (_, i) => closedDto({ shares: i + 1 }));
    await render(d(MrRunHistory, { closed }));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
    const more = container.querySelector('[data-testid="historyMore"]')!;
    expect(more.textContent).toBe('Show 20 more');
    expect(more.parentElement!.textContent).toContain('20 of 25');

    await click(more);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(25);
    expect(container.querySelector('[data-testid="historyMore"]')).toBeNull();
    expect(container.textContent).not.toContain('of 25');

    // a re-read in place keeps the number shown
    await rerender(d(MrRunHistory, { closed: [...closed, closedDto({ shares: 26 })] }));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(26);
  });

  it('a new mount shows 20 again', async () => {
    const closed = Array.from({ length: 25 }, (_, i) => closedDto({ shares: i + 1 }));
    await render(d(MrRunHistory, { closed }));
    await click(container.querySelector('[data-testid="historyMore"]')!);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(25);

    await act(() => root.unmount());
    await render(d(MrRunHistory, { closed }));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
  });

  it('20 rows show no pager', async () => {
    await render(d(MrRunHistory, { closed: Array.from({ length: 20 }, (_, i) => closedDto({ shares: i + 1 })) }));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
    expect(container.querySelector('[data-testid="historyMore"]')).toBeNull();
    expect(container.textContent).not.toContain('of 20');
  });

  it('Update marks the pressed row busy after the order changed', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const onRecalc = () => pending;
    const older = () => closedDto({ shares: 1, closedOn: '2026-01-09' });
    const newer = () => closedDto({ shares: 2, closedOn: '2026-01-12' });
    await render(d(MrRunHistory, { closed: [older(), newer()], onRecalc }));
    await click(container.querySelectorAll('tbody button')[1]!);
    expect(texts('tbody button')).toEqual(['Update', '…']);

    // the run is read again while the button is busy: new objects, another order
    await rerender(d(MrRunHistory, { closed: [closedDto({ shares: 3, closedOn: '2026-02-01' }), newer(), older()], onRecalc }));
    expect(texts('tbody tr td:nth-child(4)')).toEqual(['3', '2', '1']);
    expect(texts('tbody button')).toEqual(['Update', 'Update', '…']);

    await act(async () => {
      resolve();
      await pending;
    });
    expect(texts('tbody button')).toEqual(['Update', 'Update', 'Update']);
  });

  it('no actions column without onRecalc', async () => {
    await render(d(MrRunHistory, { closed: [closedDto()] }));
    expect(texts('thead th')).not.toContain('Actions');
    expect(texts('thead th')).not.toContain('관리');
    expect(container.querySelectorAll('tbody button')).toHaveLength(0);
  });
});
