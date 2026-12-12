// VrFillsPanel: a dialog that failed in a way that leaves the server's data in doubt re-reads the list and the books when it closes.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_FILLS } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrFillsPanel } = await import('./VrFillsPanel');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };

describe('VrFillsPanel stale dialogs', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;
  let gets = 0;

  const addFill = async () => {
    await h.clickId('vrAddFill');
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.submit();
  };

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 13 };
    del.status = 204;
    put.status = 204;
    changed = 0;
    gets = 0;
    installFetchStub([
      post,
      put,
      del,
      {
        url: '/fills',
        get json() {
          gets += 1;
          return VR_FILLS;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(VrFillsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => (changed += 1) })),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a 404 on save then close triggers a second listFills; a 422 does not', async () => {
    expect(gets).toBe(1);
    post.status = 404;
    post.json = { error: 'not found' };
    await addFill();
    expect(h.dialogOpen()).toBe(true);
    expect(gets).toBe(1);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(2);
    expect(changed).toBe(1);

    post.status = 422;
    post.json = { error: 'fill-date-in-future' };
    await addFill();
    expect(h.dialogOpen()).toBe(true);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(2);
    expect(changed).toBe(1);
  });

  it('a 404 on an edit then close triggers a second listFills', async () => {
    put.status = 404;
    put.json = { error: 'not found' };
    await h.clickId('vrFillEdit-12');
    await h.submit();
    expect(h.dialogOpen()).toBe(true);
    expect(gets).toBe(1);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(2);
    expect(changed).toBe(1);
  });

  it('a lost answer on delete marks the dialog stale too', async () => {
    del.status = 500;
    del.json = { error: 'boom' };
    await h.clickId('vrFillDelete-12');
    await h.click('Delete for real');
    expect(h.dialogOpen()).toBe(true);
    expect(gets).toBe(1);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(2);
    expect(changed).toBe(1);
  });

  it('a save that succeeded needs no extra read on close', async () => {
    await addFill();
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(3);
    expect(changed).toBe(1);
  });
});
