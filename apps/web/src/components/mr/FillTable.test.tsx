import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillTable } = await import('./FillTable');
const { fillSourceTone } = await import('../../viewmodels');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function fillDto(over: Partial<import('../../api').FillDto> = {}): import('../../api').FillDto {
  return {
    id: 1,
    runId: 7,
    ticker: 'QQQ',
    side: 'buy',
    bucketIdx: 2,
    shares: 10,
    price: '3402300',
    fee: 102,
    source: 'capture',
    filledOn: '2026-11-12',
    createdAt: '2026-11-12T15:30:00Z',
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

function texts(selector: string): string[] {
  return [...container.querySelectorAll(selector)].map((el) => el.textContent ?? '');
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
}

describe('MrFillTable', () => {
  it('renders the data columns without an actions column when onEdit is omitted', async () => {
    await render(d(MrFillTable, { fills: [fillDto()] }));
    const headers = texts('thead th');
    expect(headers).toEqual([
      'Side',
      'Qty',
      'Price',
      'Value',
      'Fee',
      'Filled',
      'Source',
      'Bucket',
    ]);
    expect(container.querySelector('[id^="fillEdit-"]')).toBeNull();
  });

  it('renders no row delete buttons without deletableIds; Edit buttons unchanged', async () => {
    const edited: number[] = [];
    await render(
      d(MrFillTable, {
        fills: [fillDto({ id: 5 }), fillDto({ id: 6 })],
        onEdit: (f) => edited.push(f.id),
        onDelete: () => {},
      }),
    );
    expect(container.querySelectorAll('[id^="fillDelete-"]').length).toBe(0);
    expect([...container.querySelectorAll('button[id^="fillEdit-"]')].map((b) => b.id)).toEqual([
      'fillEdit-5',
      'fillEdit-6',
    ]);

    await click(container.querySelector('#fillEdit-5')!);
    expect(edited).toEqual([5]);
  });

  it('shows the broker badge on a fill the broker account brought', async () => {
    await render(d(MrFillTable, { fills: [fillDto({ id: 1, source: 'broker' }), fillDto({ id: 2 }), fillDto({ id: 3, source: 'manual' })] }));
    const sourceCells = [...container.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[6]!);
    expect(sourceCells.map((td) => td.textContent)).toEqual(['broker', 'Capture', 'manual']);
    // Read by a machine, like a screenshot's: the same tone, and not a typed fill's warning.
    expect(fillSourceTone('broker')).toBe('success');
    const [broker, capture, manual] = sourceCells.map((td) => td.querySelector('span')!.className);
    expect(broker).toBe(capture);
    expect(broker).not.toBe(manual);
  });

  it('shows the empty note when there are no fills', async () => {
    await render(d(MrFillTable, { fills: [] }));
    expect(container.textContent).toContain('No fills.');
  });
});
