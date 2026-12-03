// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbReverseDto } from '../api.ib.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { ibRunDetail } from '../testing/ib';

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

const PENDING: IbReverseDto = {
  aboveTenths: 190,
  isDefault: true,
  onPrice: false,
  pending: { from: '2026-12-09', aboveTenths: 174, isDefault: false, onPrice: false },
};
const TAKEN_BACK: IbReverseDto = { aboveTenths: 190, isDefault: true, onPrice: false, pending: null };

describe('IbRunPage: the reverse threshold line', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let reverse: IbReverseDto | undefined;
  let status: 'active' | 'closed';
  let detailGets: number;
  const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/reverse-changes/2026-12-09', status: 204, json: undefined as unknown };

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };

  beforeEach(() => {
    reverse = PENDING;
    status = 'active';
    detailGets = 0;
    del.status = 204;
    del.json = undefined;
    calls = installFetchStub([
      del,
      { url: '/corrections', json: [] },
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/fills', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
          detailGets += 1;
          return ibRunDetail({ status }, { reverse });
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

  it('shows the value and the pending change under the summary, with Take back', async () => {
    await render();
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 19.0 (default) (from 2026-12-09: 17.4, Take back)');
    expect(byId('ibSummary')!.contains(byId('ibReverseLine'))).toBe(true);
  });

  it('Take back sends the DELETE, reads the run again, and the line reads the default with no button', async () => {
    await render();
    expect(detailGets).toBe(1);
    reverse = TAKEN_BACK;
    await act(async () => (byId('ibReverseTakeBack') as HTMLButtonElement).click());
    await flush();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/ib/runs/5/reverse-changes/2026-12-09']]);
    expect(detailGets).toBe(2);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 19.0 (default)');
    expect(byId('ibReverseTakeBack')).toBeNull();
  });

  it('the "no longer pending" note survives the re-read after a 404', async () => {
    await render();
    del.status = 404;
    del.json = { error: 'not found' };
    reverse = TAKEN_BACK;
    await act(async () => (byId('ibReverseTakeBack') as HTMLButtonElement).click());
    await flush();
    expect(detailGets).toBe(2);
    expect(byId('ibReverseTakeBack')).toBeNull();
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 19.0 (default)');
    expect(byId('ibReverseNote')!.textContent).toBe('This change is no longer pending.');
  });

  it('a closed run shows the pending change without the button', async () => {
    status = 'closed';
    await render();
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 19.0 (default) (from 2026-12-09: 17.4)');
    expect(byId('ibReverseTakeBack')).toBeNull();
  });

  it('an older server with no reverse view shows no line', async () => {
    reverse = undefined;
    await render();
    expect(byId('ibReverseLine')).toBeNull();
  });
});
