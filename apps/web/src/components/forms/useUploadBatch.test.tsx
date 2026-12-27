import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { imageFile, stubUploads } from '../../testing/upload';
import type { UploadItem } from '../../uploadlines';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useUploadBatch } = await import('./useUploadBatch');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DUPLICATE = { json: { events: [{ type: 'outcome', runId: 1, ticker: 'NVDA', outcome: 'duplicate' }] } };

describe('useUploadBatch', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let batch: ReturnType<typeof useUploadBatch>;

  function Harness() {
    batch = useUploadBatch({ runId: 7 }, () => {});
    return null;
  }

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    installFetchStub([]);
    await act(async () => root.render(d(Harness)));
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

  const file = (key: number, state: UploadItem['state']): UploadItem => ({ key, file: imageFile(`f${key}.png`), state });

  it('retry pressed twice while the file is in flight sends it once', async () => {
    const stub = stubUploads([DUPLICATE, DUPLICATE]);
    await act(async () => batch.setItems([file(1, 'failed')]));
    const held = holdNext('POST', '/api/captures');
    await act(async () => {
      batch.retry(1);
      batch.retry(1);
    });
    await act(async () => batch.retry(1));
    held.release();
    await flush();
    expect(stub.sent.length).toBe(1);
    expect(batch.items[0]!.state).toBe('done');
  });
});
