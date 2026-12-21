// VrFillsPanel: the source badge of a fill the broker account brought.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VrFillDto } from '../../api.vr.types';
import { byId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { VR_FILLS } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrFillsPanel } = await import('./VrFillsPanel');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const fill = (id: number, source: VrFillDto['source']): VrFillDto => ({ ...VR_FILLS[0]!, id, source });

describe('VrFillsPanel broker source', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    installFetchStub([{ url: '/fills', json: [fill(21, 'broker'), fill(22, 'capture'), fill(23, 'manual')] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  const render = async () => {
    await act(async () => root.render(d(LangProvider, null, d(VrFillsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} }))));
    await flush();
  };

  it('a VR broker fill shows the broker badge', async () => {
    await render();
    expect(byId('vrFillSource-21')!.textContent).toBe('broker');
    expect(byId('vrFillSource-22')!.textContent).toBe('Capture');
    expect(byId('vrFillSource-23')).toBeNull();
    expect(byId('vrFillSource-21')!.querySelector('span')!.className).toBe(byId('vrFillSource-22')!.querySelector('span')!.className);
    expect(byId('vrFillSource-21')!.closest('td')!.textContent).toBe('Buy broker');
  });

  it('words the badge in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    expect(byId('vrFillSource-21')!.textContent).toBe('증권사');
  });
});
