import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { button } from '../../testing/fillDialog';
import { dropFiles, imageFile, pasteFiles, pickFiles } from '../../testing/upload';
import { MAX_IMAGE_BYTES } from '@st/core';
import type { UploadCloseOutcome as Outcome } from './UploadDialog';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see
// components/mr/PendingReview.test.tsx.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { UploadDialog } = await import('./UploadDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('UploadDialog picking', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let closes: Outcome[];

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    closes = [];
    installFetchStub([]);
    await act(async () => {
      root.render(d(UploadDialog, { target: { strategy: 'mr' }, onClose: (o: Outcome) => closes.push(o) }));
    });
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

  const submit = () => elementByTestId('uploadSubmit') as HTMLButtonElement;
  const dismiss = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="Dismiss ${name}"]`)!;

  it('picked files show name and size and can be removed', async () => {
    await pickFiles(act, [imageFile('fills-1.png', { size: 412 * 1024 }), imageFile('fills-2.png')]);
    expect(container.textContent).toContain('fills-1.png');
    expect(container.textContent).toContain('412 KB');
    expect(container.textContent).toContain('fills-2.png');
    expect(submit().textContent).toBe('Upload (2)');
    expect(container.querySelectorAll('img').length).toBe(2);
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remove fills-1.png"]')!;
    await act(async () => remove.click());
    expect(submit().textContent).toBe('Upload (1)');
    expect(container.textContent).not.toContain('fills-1.png');
  });

  it('wrong type and oversized files are refused with the server wording', async () => {
    await pickFiles(act, [
      imageFile('notes.pdf', { type: 'application/pdf' }),
      imageFile('heic.heic', { type: 'image/heic' }),
      imageFile('blank', { type: '' }),
      imageFile('big.png', { size: MAX_IMAGE_BYTES + 1 }),
    ]);
    const text = container.textContent ?? '';
    for (const name of ['notes.pdf', 'heic.heic', 'blank']) {
      expect(text).toContain(`${name}: Only JPEG, PNG, WebP and GIF images can be read.`);
    }
    expect(text).toContain('big.png: This image is larger than 8 MB.');
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toBe('Upload (0)');
  });

  it('picking the same refused file again lists it once; a different file with the same name is listed too', async () => {
    const pdf = () => imageFile('notes.pdf', { type: 'application/pdf', size: 10, lastModified: 1000 });
    await pickFiles(act, [pdf(), pdf()]);
    await pickFiles(act, [pdf()]);
    const lines = () => Array.from(container.querySelectorAll('[role=alert] li')).map((li) => li.textContent ?? '');
    expect(lines().length).toBe(1);
    await pickFiles(act, [imageFile('notes.pdf', { type: 'application/pdf', size: 10, lastModified: 2000 })]);
    expect(lines().length).toBe(2);
  });

  it('a refused line can be dismissed, and the same file can then be refused again', async () => {
    const pdf = () => imageFile('notes.pdf', { type: 'application/pdf', lastModified: 1000 });
    await pickFiles(act, [pdf(), imageFile('heic.heic', { type: 'image/heic', lastModified: 1000 })]);
    await act(async () => dismiss('notes.pdf').click());
    expect(container.textContent).not.toContain('notes.pdf');
    expect(container.textContent).toContain('heic.heic');
    await pickFiles(act, [pdf()]);
    expect(container.textContent).toContain('notes.pdf');
    await act(async () => dismiss('notes.pdf').click());
    await act(async () => dismiss('heic.heic').click());
    expect(container.querySelector('[role=alert]')).toBeNull();
  });

  it('drop and paste add files', async () => {
    await dropFiles(act, [imageFile('dropped.png')]);
    await pasteFiles(act, [imageFile('pasted.png')]);
    expect(submit().textContent).toBe('Upload (2)');
  });

  it('Cancel before uploading reports nothing uploaded', async () => {
    await act(async () => button('Cancel').click());
    expect(closes).toEqual([{ uploaded: false, goToPending: false }]);
  });

  it('the input accepts the four image types, several at once', () => {
    const input = inputByTestId('uploadInput');
    expect(input.accept).toBe('image/jpeg,image/png,image/webp,image/gif');
    expect(input.multiple).toBe(true);
  });
});
