// A write made outside an open Fills tab: the list is read again in place, so what is open stays.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, setInputValue } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { FILLS } from '../testing/mrFillsStub';
import { MR_OTHER, mrViewOf, run14 } from '../testing/mrPending';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, buttonByText, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunPage } = await import('./MrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let calls: FetchCalls;
const { flush } = runDetailHelpers({ act, calls: () => calls });

describe('MrRunPage with the Fills tab open', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let fills: unknown[];
  let reads: number;

  beforeEach(async () => {
    fills = [...FILLS];
    reads = 0;
    calls = installFetchStub([
      { url: '/api/mr/pending/view?runId=1', json: mrViewOf({ ...run14, runId: 1, groups: [{ ...MR_OTHER, runId: 1 }] }) },
      {
        url: '/api/mr/runs/1/fills',
        get json() {
          reads += 1;
          return fills;
        },
      },
      ...runDetailRoutes(() => RUN),
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    window.location.hash = '';
  });

  const press = async (el: HTMLElement | null) => {
    await act(async () => el!.click());
    await flush();
  };
  const openDates = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid^="mrDay-"][aria-expanded="true"]')].map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const added = { ...FILLS[1]!, id: 4, filledOn: '2026-11-13' };

  it('a fill added from the header is read into the list without folding it', async () => {
    await press(buttonByText('Fills'));
    await press(byId('mrDay-2026-11-10'));
    const before = reads;

    await press(byId('tabManual'));
    await act(async () => {
      setInputValue(byId('manualSharesInput') as HTMLInputElement, '5');
      setInputValue(byId('manualPriceInput') as HTMLInputElement, '12.5');
    });
    fills = [...FILLS, added];
    await press([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === 'Add fill')!);

    expect(reads).toBe(before + 1);
    expect(openDates()).toEqual(['2026-11-13', '2026-11-12', '2026-11-10']);
  });

  it('pressing the Fills tab while it is shown reads the fills again and starts the tab over', async () => {
    await press(buttonByText('Fills'));
    await press(byId('mrDay-2026-11-10'));
    const before = reads;

    await press(buttonByText('Fills'));

    expect(reads).toBe(before + 1);
    expect(openDates()).toEqual(['2026-11-12']);
  });

  it('a re-read that adds a piece to a plain line keeps the fill\'s row, its focus and its open menu', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/reject')) await gate;
      return stubbed(input, init);
    }) as typeof fetch;

    await press(buttonByText('Pending'));
    await press(buttonByText('Reject'));
    await press(buttonByText('Fills'));
    await press(byId('mrDay-2026-11-11'));
    await press(document.getElementById('fillMenu-2'));
    const row = document.getElementById('fillMenu-2')!.closest('tr');
    const focused = document.activeElement;
    expect(focused).toBe(document.getElementById('fillEdit-2'));

    // A second buy of bucket 1 on the day of fill 2: its plain row is now one of two pieces.
    fills = [...FILLS, { ...FILLS[1]!, id: 4 }];
    await act(async () => release());
    await flush();

    expect(byId('fillLine-2026-11-11:0:buy')!.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('fillMenu-4')).not.toBeNull();
    expect(document.getElementById('fillMenu-2')!.closest('tr')).toBe(row);
    expect(document.activeElement).toBe(focused);
    // The line can still be folded.
    await press(byId('fillLine-2026-11-11:0:buy'));
    expect(document.getElementById('fillMenu-2')).toBeNull();
  });

  it('a Pending action that ends after the switch to Fills is read into the list', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/reject')) await gate;
      return stubbed(input, init);
    }) as typeof fetch;

    await press(buttonByText('Pending'));
    await press(buttonByText('Reject'));
    await press(buttonByText('Fills'));
    await press(byId('mrDay-2026-11-10'));
    const before = reads;

    fills = [...FILLS, added];
    await act(async () => release());
    await flush();

    expect(reads).toBe(before + 1);
    expect(openDates()).toEqual(['2026-11-13', '2026-11-12', '2026-11-10']);
  });
});
