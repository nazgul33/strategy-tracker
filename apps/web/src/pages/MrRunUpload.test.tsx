// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { MR_BUYS, mrViewOf, run12 } from '../testing/mrPending';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, buttonByText, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';
import { countGets, imageFile, pickFiles, stubUploads } from '../testing/upload';
import type { UploadAnswer } from '../testing/upload';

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

const PENDING_ROW = {
  id: 2,
  runId: 1,
  captureId: 3,
  side: 'buy',
  ticker: 'QQQ',
  shares: 10,
  price: '470.50',
  fee: null,
  filledOn: '2026-11-23',
  dateRead: true,
  status: 'pending',
  needsBucket: false,
  dateAfterToday: false,
  mergeHint: false,
};
const OUTCOME: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 1, ticker: 'QQQ', outcome: { pending: [PENDING_ROW] } }] } };
const DUPLICATE: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 1, ticker: 'QQQ', outcome: 'duplicate' }] } };

let calls: FetchCalls;
let runBody: Record<string, unknown> = RUN;

const { flush } = runDetailHelpers({ act, calls: () => calls });

const click = async (testId: string) => {
  await act(async () => (elementByTestId(testId) as HTMLButtonElement).click());
};

describe('MrRunPage upload button', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let sent: { name: string; runId: string | null; strategy: string | null }[];

  async function mount(answers: UploadAnswer[], view: unknown = mrViewOf()) {
    runBody = RUN;
    calls = installFetchStub([{ url: '/api/mr/pending/view?runId=1', json: view }, ...runDetailRoutes(() => runBody)]);
    sent = stubUploads(answers).sent;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  }

  async function upload() {
    await click('uploadScreenshot');
    await pickFiles(act, [imageFile('fills-1.png')]);
    await click('uploadSubmit');
    await flush();
  }

  beforeEach(() => {
    sent = [];
  });

  afterEach(() => {
    window.location.hash = '';
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the run page upload still sends its runId and no strategy', async () => {
    await mount([DUPLICATE]);
    await upload();
    expect(sent).toEqual([{ name: expect.any(String), runId: '1', strategy: null }]);
  });

  it('closing after an upload reloads the run', async () => {
    await mount([DUPLICATE]);
    await upload();
    runBody = { ...RUN, name: 'After upload' };
    await click('uploadClose');
    await flush();
    expect(document.querySelector('h1')!.textContent).toContain('After upload');
  });

  it('closing after an upload re-reads the fills while the Fills tab is open', async () => {
    await mount([DUPLICATE]);
    await act(async () => buttonByText('Fills').click());
    await flush();
    const fillGets = countGets('/api/mr/runs/1/fills');
    await upload();
    await click('uploadClose');
    await flush();
    expect(fillGets()).toBe(1);
  });

  it('closing without an upload does not reload', async () => {
    await mount([]);
    const run = countGets('/api/mr/runs/1');
    const shared = countGets('/api/runs/1');
    await click('uploadScreenshot');
    await act(async () => buttonByText('Cancel').click());
    await flush();
    expect([run(), shared()]).toEqual([0, 0]);
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
  });

  it('Go to pending selects the Pending tab', async () => {
    await mount([OUTCOME]);
    await upload();
    const viewGets = countGets('/api/mr/pending/view');
    await click('uploadGoToPending');
    await flush();
    expect(buttonByText('Pending').className).toContain('bg-primary');
    expect(window.location.hash).toBe('#/mr/1?tab=pending');
    expect(viewGets()).toBe(1);
  });

  it('the result link to the address the page already has keeps the Pending tab, reads it again and closes the dialog', async () => {
    await mount([OUTCOME]);
    await openPendingTab();
    const viewGets = countGets('/api/mr/pending/view');
    await upload();
    expect(window.location.hash).toBe('#/mr/1?tab=pending');
    await act(async () => (document.querySelector('[data-upload-result] a') as HTMLAnchorElement).click());
    await flush();
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
    expect(document.querySelector('[data-upload-result]')).toBeNull();
    expect(buttonByText('Pending').className).toContain('bg-primary');
    expect(viewGets()).toBe(1);
  });

  it('a change of the address behind the dialog closes it and shows that tab, read once', async () => {
    await mount([OUTCOME]);
    await upload();
    const viewGets = countGets('/api/mr/pending/view');
    await act(async () => {
      window.location.hash = '#/mr/1?tab=pending';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    expect(document.querySelector('[data-upload-result]')).toBeNull();
    expect(buttonByText('Pending').className).toContain('bg-primary');
    expect(viewGets()).toBe(1);
  });

  async function openPendingTab() {
    await act(async () => buttonByText('Pending').click());
    await flush();
  }

  const picker = () => elementByTestId('mrPendingBucket-L41') as HTMLSelectElement;

  it('Go to pending with the Pending tab already open re-reads in place and keeps a picked bucket', async () => {
    await mount([OUTCOME], mrViewOf({ ...run12, runId: 1, groups: [{ ...MR_BUYS, runId: 1 }] }));
    await openPendingTab();
    await act(async () => {
      picker().value = '4';
      picker().dispatchEvent(new Event('change', { bubbles: true }));
    });
    const viewGets = countGets('/api/mr/pending/view');
    await upload();
    await click('uploadGoToPending');
    await flush();
    expect(picker().value).toBe('4');
    expect(viewGets()).toBe(1);
  });

  it('the upload dialog\'s "Go to pending" scrolls to the tab bar once', async () => {
    const order: string[] = [];
    const spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(() => void order.push('scroll'));
    try {
      await mount([OUTCOME, OUTCOME]);
      const gets: string[] = [];
      const inner = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET').toUpperCase() === 'GET') gets.push(String(input).split('?')[0]!);
        return inner(input, init);
      }) as typeof fetch;
      const barAt = (top: number) => {
        document.querySelector<HTMLElement>('[data-testid="mrTabBar"]')!.getBoundingClientRect = () => ({ top }) as DOMRect;
      };
      /** Uploads, presses the button, and says what was scrolled and read; the dialog's opener is the focused button. */
      const goToPending = async () => {
        const opener = elementByTestId('uploadScreenshot') as HTMLButtonElement;
        delete (opener as { focus?: unknown }).focus;
        opener.focus();
        await upload();
        opener.focus = () => void order.push('focus'); // a real focus() scrolls its button into view
        order.length = 0;
        gets.length = 0;
        await click('uploadGoToPending');
        await flush();
        const reads = ['/api/mr/runs/1', '/api/mr/pending/view', '/api/mr/runs/1/price-history'].map((path) => gets.filter((url) => url === path).length);
        return { order: [...order], reads };
      };
      // From another tab, the bar not stuck: once, after the focus is back; the run and the view read once, the page not remounted.
      barAt(400);
      expect(await goToPending()).toEqual({ order: ['focus', 'scroll'], reads: [1, 1, 0] });
      // Already on Pending, the bar stuck: still once, not once more for being stuck.
      barAt(0);
      expect(await goToPending()).toEqual({ order: ['focus', 'scroll'], reads: [1, 1, 0] });
    } finally {
      spy.mockRestore();
    }
  });

  it('closing after an upload re-reads the view while the Pending tab is open', async () => {
    await mount([DUPLICATE]);
    await openPendingTab();
    const viewGets = countGets('/api/mr/pending/view');
    await upload();
    await click('uploadClose');
    await flush();
    expect(viewGets()).toBe(1);
  });
});
