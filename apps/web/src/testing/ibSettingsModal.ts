// The harness of the IB settings dialog's reverse-threshold tests: mount, type, choose, press and the stubs of the check and the save.
// A test file registers happy-dom, imports react and the dialog dynamically (after that), and hands them in.
import type { act as ReactAct, createElement as ReactCreateElement } from 'react';
import type { createRoot as ReactCreateRoot } from 'react-dom/client';
import type { IbRunDto, IbSettingsCheckDto, IbSplits } from '../api.ib.types';
import type { IbSettingsModal } from '../components/ib/IbSettingsModal';
import { alertText, buttonByText, elementByTestId, inputByTestId, setInputValue } from './dom';
import { installFetchStub, restoreFetch } from './fetchStub';
import { flush } from './flush';
import type { FetchCalls } from './fetchStub';
import { IB_RUN, IB_SETTINGS } from './ib';

export const ENTERS: IbSettingsCheckDto = { flip: 'enters', deferrable: true, date: '2026-12-09', closeFixed: false, t: '17.500', reverseDay: 0, aboveTenths: 174 };
/** What a save of an untouched form carries: nothing, since only the fields the owner changed are sent. */
export const BASE_BODY = {};

export const withThreshold = (tenths: number | null): IbRunDto => ({ ...IB_RUN, settings: { ...IB_SETTINGS, reverseAboveTenths: tenths } });

export interface SettingsModalDeps {
  act: typeof ReactAct;
  createRoot: typeof ReactCreateRoot;
  createElement: typeof ReactCreateElement;
  IbSettingsModal: typeof IbSettingsModal;
  onSaved: () => void;
}

export function settingsModalHarness({ act, createRoot, createElement, IbSettingsModal: Modal, onSaved }: SettingsModalDeps) {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let mounts = 0;
  const check = { method: 'POST' as const, url: '/api/ib/runs/5/settings/check', status: 200, json: { flip: null } as unknown };
  const save = { method: 'POST' as const, url: '/api/ib/runs/5/settings', status: 200, json: { orders: null } as unknown };

  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const choose = (id: string, value: string) =>
    act(async () => {
      const select = elementByTestId(id) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const press = async (text: string) => {
    await act(async () => buttonByText(text).click());
    await flush();
  };
  const statusText = () => document.querySelector('[role="status"]')?.textContent;
  const mount = async (run: IbRunDto = IB_RUN, cycleSplits?: IbSplits) => {
    await act(async () => root.render(createElement(Modal, { key: (mounts += 1), run, cycleSplits, onClose: () => {}, onSaved })));
    await flush();
  };

  /** Resets the stubs, installs the fetch stub and mounts a fresh root; answers the recorded calls. */
  const start = (): FetchCalls => {
    check.status = 200;
    check.json = { flip: null };
    save.json = { orders: null };
    save.status = 200;
    const calls = installFetchStub([check, save]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    return calls;
  };

  const stop = () => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  };

  return { check, save, flush, buttonByText, type, choose, press, alertText, statusText, mount, start, stop };
}
