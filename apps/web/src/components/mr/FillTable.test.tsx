import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillTable, fillLineKey } = await import('./FillTable');
const { fillDays } = await import('./fillDays');
const { useDayFold } = await import('./DayGroups');
const { fillSourceTone } = await import('../../viewmodels');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type FillDto = import('../../api').FillDto;

function fillDto(over: Partial<FillDto> = {}): FillDto {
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

// Two buys of bucket 5 on one day, at $43.92 and $43.12.
const PIECES = [
  fillDto({ id: 83, bucketIdx: 4, shares: 11, price: '439200', fee: 34, filledOn: '2026-12-21' }),
  fillDto({ id: 85, bucketIdx: 4, shares: 23, price: '431200', fee: 69, filledOn: '2026-12-21' }),
];
const PIECES_KEY = '2026-12-21:4:buy';

type Handlers = Pick<Parameters<typeof MrFillTable>[0], 'onEdit' | 'onMove' | 'onDelete' | 'deletableIds'>;

function Host({ fills, handlers }: { fills: FillDto[]; handlers: Handlers }) {
  const days = fillDays(fills);
  const fold = useDayFold(days.map((day) => day.date));
  const [lines, setLines] = React.useState<ReadonlySet<string>>(new Set());
  return d(MrFillTable, {
    days,
    isOpen: fold.isOpen,
    onToggle: fold.toggle,
    isLineOpen: (key) => lines.has(key),
    onToggleLine: (key) =>
      setLines((before) => {
        const next = new Set(before);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    ...handlers,
  });
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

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
});

function render(fills: FillDto[], handlers: Handlers = {}) {
  return act(async () => root.render(d(LangProvider, null, d(Host, { fills, handlers }))));
}

async function click(el: Element | null) {
  if (!el) throw new Error('nothing to click');
  await act(async () => (el as HTMLElement).click());
}

const texts = (selector: string) => [...container.querySelectorAll(selector)].map((el) => el.textContent ?? '');
const element = (id: string) => document.getElementById(id);
/** The data rows: every body row but the day lines. */
const rows = () => [...container.querySelectorAll('tbody tr')].filter((tr) => tr.querySelector('td'));
const cells = (tr: Element) => [...tr.querySelectorAll('td')].map((td) => td.textContent);
const dayLine = (date: string) => byId(`mrDay-${date}`)!;
const lineButton = (key: string) => byId(`fillLine-${key}`);
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];

describe('MrFillTable', () => {
  it('names a line by date, bucket and side', () => {
    expect(fillLineKey('2026-12-21', { bucketIdx: 4, side: 'buy' })).toBe(PIECES_KEY);
  });

  it('a day line shows its count and totals and leaves out a zero part', async () => {
    await render([
      fillDto({ id: 1, bucketIdx: 6, shares: 132, price: '376100', fee: 347, filledOn: '2026-12-28' }),
      fillDto({ id: 2, side: 'sell', shares: 10, price: '100000', fee: 0, filledOn: '2026-12-24' }),
    ]);
    expect(dayLine('2026-12-28').textContent).toContain('2026-12-28 · 1 fill · bought 132 sh $4,964.52 · fees $3.47');
    expect(dayLine('2026-12-28').textContent).not.toContain('sold');
    expect(dayLine('2026-12-24').textContent).toContain('2026-12-24 · 1 fill · sold 10 sh $100.00');
    expect(dayLine('2026-12-24').textContent).not.toContain('bought');
    expect(dayLine('2026-12-24').textContent).not.toContain('fees');
  });

  it('a day of several fills counts them all, bought and sold apart', async () => {
    await render([...PIECES, fillDto({ id: 90, side: 'sell', shares: 10, price: '100000', fee: 5, filledOn: '2026-12-21' })]);
    expect(dayLine('2026-12-21').textContent).toContain('2026-12-21 · 3 fills · bought 34 sh $1,474.88 · sold 10 sh $100.00 · fees $1.08');
  });

  it('only the open day’s rows are in the DOM', async () => {
    await render([fillDto({ id: 1, filledOn: '2026-12-24' }), fillDto({ id: 2, filledOn: '2026-12-28' })], { onEdit: () => {} });
    expect(element('fillMenu-2')).not.toBeNull();
    expect(element('fillMenu-1')).toBeNull();
    expect(rows()).toHaveLength(1);

    await click(dayLine('2026-12-24'));
    expect(element('fillMenu-1')).not.toBeNull();
    await click(dayLine('2026-12-28'));
    expect(element('fillMenu-2')).toBeNull();
  });

  it('several fills of one bucket and side are one line that opens to its pieces', async () => {
    await render(PIECES, { onEdit: () => {} });
    expect(texts('thead th')).toEqual(['Bucket', 'Side', 'Qty', 'Price', 'Value', 'Fee', 'Source', 'Actions']);
    expect(rows()).toHaveLength(1);
    expect(cells(rows()[0]!).slice(0, 7)).toEqual(['5', 'Buy', '34', 'avg $43.38', '$1,474.88', '$1.03', 'Capture']);
    const toggle = lineButton(PIECES_KEY)!;
    expect(toggle.textContent).toContain('2 fills');
    expect(toggle.closest('td')).toBe(rows()[0]!.querySelectorAll('td')[7]!);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // A taller tap target that takes no more room: the margin gives the padding back.
    expect(toggle.className).toContain('-my-1 ');
    expect(toggle.className).toContain(' py-1 ');
    expect(element('fillMenu-83')).toBeNull();

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rows().slice(1).map((tr) => cells(tr).slice(0, 6))).toEqual([
      ['5', 'Buy', '11', '$43.92', '$483.12', '$0.34'],
      ['5', 'Buy', '23', '$43.12', '$991.76', '$0.69'],
    ]);
    expect([element('fillMenu-83'), element('fillMenu-85')]).not.toContain(null);

    await click(toggle);
    expect(rows()).toHaveLength(1);
  });

  it('sources that differ read "mixed"', async () => {
    await render([PIECES[0]!, { ...PIECES[1]!, source: 'manual' }]);
    expect(cells(rows()[0]!)[6]).toContain('mixed');
  });

  it("every fill's menu lists Delete; it is off with the reason unless the fill is deletable", async () => {
    const chosen: string[] = [];
    await render([fillDto({ id: 1, bucketIdx: 0 }), fillDto({ id: 2, bucketIdx: 1 })], {
      onEdit: (f) => chosen.push(`edit ${f.id}`),
      onMove: (f) => chosen.push(`move ${f.id}`),
      onDelete: (f) => chosen.push(`delete ${f.id}`),
      deletableIds: new Set([2]),
    });
    expect(element('fillMenu-1')!.getAttribute('aria-label')).toBe('Actions for this fill');

    await click(element('fillMenu-1'));
    expect(menuItems().map((el) => el.id)).toEqual(['fillEdit-1', 'fillMove-1', 'fillDelete-1']);
    const off = element('fillDelete-1')!;
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.textContent).toContain('Only the last fill of a bucket can be deleted.');
    await click(off);
    expect(chosen).toEqual([]);
    await click(element('fillEdit-1'));
    await click(element('fillMenu-1'));
    await click(element('fillMove-1'));

    await click(element('fillMenu-2'));
    expect(element('fillDelete-2')!.hasAttribute('aria-disabled')).toBe(false);
    expect(element('fillDelete-2')!.textContent).toBe('Delete');
    await click(element('fillDelete-2'));
    expect(chosen).toEqual(['edit 1', 'move 1', 'delete 2']);
  });

  it('no Move… item without onMove', async () => {
    await render([fillDto({ id: 1 })], { onEdit: () => {}, onDelete: () => {}, deletableIds: new Set([1]) });
    await click(element('fillMenu-1'));
    expect(menuItems().map((el) => el.id)).toEqual(['fillEdit-1', 'fillDelete-1']);
  });

  it('no actions column on a closed run (no handlers)', async () => {
    await render([...PIECES, fillDto({ id: 90, bucketIdx: 0, filledOn: '2026-12-21' })]);
    expect(texts('thead th')).toEqual(['Bucket', 'Side', 'Qty', 'Price', 'Value', 'Fee', 'Source']);
    expect(dayLine('2026-12-21').closest('th')!.getAttribute('colspan')).toBe('7');
    expect(container.querySelector('[id^="fillMenu-"]')).toBeNull();
    // The pieces stay reachable: the line's button moves to the last cell.
    await click(lineButton(PIECES_KEY));
    expect(rows().map((tr) => cells(tr).length)).toEqual([7, 7, 7, 7]);
  });

  it('shows the broker badge on a fill the broker account brought', async () => {
    await render([fillDto({ id: 1, bucketIdx: 0, source: 'broker' }), fillDto({ id: 2, bucketIdx: 1 }), fillDto({ id: 3, bucketIdx: 2, source: 'manual' })]);
    const sourceCells = rows().map((tr) => tr.querySelectorAll('td')[6]!);
    expect(sourceCells.map((td) => td.textContent)).toEqual(['broker', 'Capture', 'manual']);
    // Read by a machine, like a screenshot's: the same tone, and not a typed fill's warning.
    expect(fillSourceTone('broker')).toBe('success');
    const [broker, capture, manual] = sourceCells.map((td) => td.querySelector('span')!.className);
    expect(broker).toBe(capture);
    expect(broker).not.toBe(manual);
  });

  it('shows the empty note when there are no fills', async () => {
    await render([]);
    expect(container.textContent).toContain('No fills.');
  });
});
