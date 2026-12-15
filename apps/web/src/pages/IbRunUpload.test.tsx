// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunStatus } from '../api';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, IB_RUN, ibDetail } from '../testing/ib';
import { IB_LABEL_COUNTS, NO_LABELS, ibViewOf } from '../testing/ibPending';
import { countGets, imageFile, pickFiles, stubUploads } from '../testing/upload';
import type { UploadAnswer } from '../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const waiting = (runId: number, labels = NO_LABELS): UploadAnswer => ({
  json: { events: [{ type: 'ib-outcome', runId, ticker: 'SOXL', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0, labels } }] },
});
const IB_WAITING = waiting(5, { ...NO_LABELS, 'as-expected': 2 });
const IB_DUP: UploadAnswer = { json: { events: [{ type: 'ib-outcome', runId: 5, ticker: 'SOXL', outcome: 'duplicate' }] } };

let detailBody: unknown = IB_DETAIL;

const click = async (testId: string) => {
  await act(async () => (elementByTestId(testId) as HTMLButtonElement).click());
  await flush();
};
const tabButton = (id: string) => elementByTestId(`ibTab-${id}`);

describe('IbRunPage upload button', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let sent: { name: string; runId: string | null; strategy: string | null }[];

  async function mount(answers: UploadAnswer[], detail: unknown = IB_DETAIL) {
    detailBody = detail;
    installFetchStub([
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/pending/view', json: ibViewOf([]) },
      { url: '/pending', json: [] },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
          return detailBody;
        },
      },
    ]);
    sent = stubUploads(answers).sent;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  }

  async function upload() {
    await click('uploadScreenshot');
    await pickFiles(act, [imageFile('ib-1.png')]);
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

  for (const status of ['active', 'paused', 'closed'] as RunStatus[]) {
    it(`shows Upload screenshot for a ${status} run`, async () => {
      await mount([], { ...IB_DETAIL, run: { ...IB_RUN, status } });
      expect(elementByTestId('uploadScreenshot').textContent).toBe('Upload screenshot');
    });
  }

  it('the run page upload sends its runId and no strategy', async () => {
    await mount([IB_DUP]);
    await upload();
    expect(sent).toEqual([{ name: 'ib-1.png', runId: '5', strategy: null }]);
  });

  it('closing after an upload reloads the run', async () => {
    await mount([IB_DUP]);
    await upload();
    detailBody = ibDetail({ name: 'After upload' });
    await click('uploadClose');
    expect(document.querySelector('h1')!.textContent).toContain('After upload');
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
  });

  it('closing without an upload does not reload', async () => {
    await mount([]);
    const gets = countGets('/api/ib/runs/5');
    await click('uploadScreenshot');
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await act(async () => cancel.click());
    await flush();
    expect(gets()).toBe(0);
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
  });

  it('Go to pending selects the Pending tab and reloads the run, whose tab then counts the waiting rows', async () => {
    await mount([IB_WAITING]);
    await upload();
    const gets = countGets('/api/ib/runs/5');
    const tabGets = countGets('/api/ib/runs/5/pending');
    const viewGets = countGets('/api/ib/runs/5/pending/view');
    detailBody = ibDetail({ waitingCount: 2 });
    await click('uploadGoToPending');
    // The run is read once, and the tab it opens reads its view once, with the list of the waiting rows beside it.
    expect(gets() - tabGets()).toBe(1);
    expect(viewGets()).toBe(1);
    expect(tabGets()).toBe(2);
    expect(tabButton('pending').className).toContain('bg-primary');
    expect(tabButton('pending').textContent).toBe('Pending 2');
    expect(elementByTestId('ibPendingPanel')).not.toBeNull();
  });

  it('the result line links to the Pending tab and lists the labels', async () => {
    await mount([waiting(5, IB_LABEL_COUNTS)]);
    await upload();
    const lines = [...document.querySelectorAll('[data-upload-result] a')] as HTMLAnchorElement[];
    expect(lines[0]!.getAttribute('href')).toBe('#/ib/5?tab=pending');
    expect(lines[0]!.textContent).toBe('SOXL → IB run #5: 2 waiting on its Pending tab');
    expect(document.querySelector('[data-upload-result]')!.textContent).toContain('Of those: 1 as expected, 1 differing from the order');
  });

  it('the result link to the address the page already has selects the Pending tab and closes the dialog', async () => {
    await mount([IB_WAITING]);
    await upload();
    window.location.hash = '#/ib/5?tab=pending';
    await act(async () => (document.querySelector('[data-upload-result] a') as HTMLAnchorElement).click());
    await flush();
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
    expect(document.querySelector('[data-upload-result]')).toBeNull();
    expect(tabButton('pending').className).toContain('bg-primary');
  });

  it('a waiting outcome for this run makes Go to pending the main button', async () => {
    await mount([IB_WAITING]);
    await upload();
    expect(document.querySelector('[data-testid="uploadClose"]')).toBeNull();
    expect(elementByTestId('uploadGoToPending')).not.toBeNull();
  });

  it('an outcome for another run leaves Close the button: nothing waits for this run', async () => {
    await mount([waiting(6)]);
    await upload();
    expect(document.querySelector('[data-testid="uploadGoToPending"]')).toBeNull();
    await click('uploadClose');
    expect(tabButton('fills').className).toContain('bg-primary');
    expect(elementByTestId('ibFillsPanel')).not.toBeNull();
  });

  it("a 'duplicate' answer shows Close, and closing keeps the Fills tab", async () => {
    await mount([IB_DUP]);
    await upload();
    expect(document.querySelector('[data-testid="uploadGoToPending"]')).toBeNull();
    await click('uploadClose');
    expect(tabButton('fills').className).toContain('bg-primary');
    expect(elementByTestId('ibFillsPanel')).not.toBeNull();
  });
});
