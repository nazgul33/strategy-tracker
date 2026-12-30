import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { MOVE_BUCKETS, MOVE_FILLS } from '../../testing/mrMoveFills';
import { flush } from '../../testing/flush';
import { byId } from '../../testing/dom';
import { fillsStubKit } from '../../testing/mrFillsStub';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see RunPanels.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillsPanel } = await import('./RunPanels');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { openAllDays, menu } = fillsStubKit(act);
let stub: FetchCalls;
let answer = { ok: true, moved: 1, deltaCents: 0 };

async function click(el: Element | null) {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

async function choose(id: string, value: string) {
  await act(async () => {
    const el = byId(id) as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('MrFillsPanel: move fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let mutated = 0;

  async function render(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(d(LangProvider, null, d(MrFillsPanel, { runId: 7, buckets: MOVE_BUCKETS, onMutated: () => (mutated += 1), ...props })));
    });
    await flush();
    await openAllDays();
  }

  /** The Move… item of the fill's menu. */
  async function move(fillId: number) {
    await menu(fillId);
    await click(document.getElementById(`fillMove-${fillId}`));
  }

  beforeEach(() => {
    mutated = 0;
    answer = { ok: true, moved: 1, deltaCents: 0 };
    stub = installFetchStub([
      { url: '/api/mr/runs/7/fills', json: MOVE_FILLS },
      {
        method: 'POST',
        url: '/api/mr/runs/7/fills/move',
        get json() {
          return answer;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('a row’s menu has a Move… item that opens the dialog on its bucket with that fill ticked', async () => {
    await render();
    await move(3);
    expect((byId('moveFrom') as HTMLSelectElement).value).toBe('0');
    expect((byId('moveTick-3') as HTMLInputElement).checked).toBe(true);
    expect((byId('moveTick-5') as HTMLInputElement).checked).toBe(false);
  });

  it('the Move fills button opens the dialog with no bucket chosen', async () => {
    await render();
    await click(document.getElementById('fillsMove'));
    expect((byId('moveFrom') as HTMLSelectElement).value).toBe('');
  });

  it('a move shows the result line, reads the run again only once it is dismissed', async () => {
    await render();
    await move(3);
    await choose('moveTo', '2');
    await click(byId('moveSubmit'));
    expect(stub.map((c) => [c.method, c.url, c.body])).toEqual([['POST', '/api/mr/runs/7/fills/move', { fillIds: [3], toBucket: 2 }]]);
    expect(byId('moveFrom')).toBeNull();
    const text = byId('moveResult')?.textContent ?? '';
    expect(text).toBe(
      'Moved 1 fill from bucket 1 to bucket 3. Orders were not changed: cancel or add orders by hand if they no longer fit.',
    );
    expect(mutated).toBe(0);
    await click(byId('moveResultOk'));
    expect(mutated).toBe(1);
    expect(byId('moveResult')).toBeNull();
  });

  it('a move of several fills says how many', async () => {
    answer = { ok: true, moved: 2, deltaCents: 0 };
    await render();
    await move(3);
    await choose('moveTo', '2');
    await click(byId('moveSubmit'));
    expect(byId('moveResult')?.textContent).toContain('Moved 2 fills from bucket 1 to bucket 3.');
  });

  it('a move that booked cash adds the cash-off wording of an edit', async () => {
    answer = { ok: true, moved: 1, deltaCents: -250 };
    await render();
    await move(3);
    await choose('moveTo', '2');
    await click(byId('moveSubmit'));
    const text = byId('moveResult')?.textContent ?? '';
    expect(text).toContain('Moved 1 fill from bucket 1 to bucket 3.');
    expect(text).toContain('Cash was off by -$2.50');
  });

  it('offers no move actions without a second bucket to move to', async () => {
    await render({ buckets: [MOVE_BUCKETS[0]] });
    expect(document.getElementById('fillsMove')).toBeNull();
    await menu(3);
    expect(document.getElementById('fillEdit-3')).not.toBeNull();
    expect(document.getElementById('fillMove-3')).toBeNull();
    await render({ buckets: undefined });
    expect(document.getElementById('fillsMove')).toBeNull();
  });

  it('a closed run offers no Edit, Delete or Move: the fills read as a record', async () => {
    await render({ runClosed: true });
    expect(document.querySelectorAll('tbody td').length).toBeGreaterThan(0);
    expect(document.getElementById('fillsMove')).toBeNull();
    expect(document.querySelector('[id^="fillMenu-"]')).toBeNull();
    expect(document.querySelector('[id^="fillMove-"]')).toBeNull();
    expect(document.querySelector('[id^="fillEdit-"]')).toBeNull();
    expect(document.querySelector('[id^="fillDelete-"]')).toBeNull();
  });
});
