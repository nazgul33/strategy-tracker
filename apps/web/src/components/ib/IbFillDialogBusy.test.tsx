// IbFillDialog: nothing closes the dialog while a save or a delete runs, and a refusal or a cancelled question gives that back.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { holdNext } from '../../testing/holdFetch';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

describe('IbFillDialog while a write runs', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let closed = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: () => {}, ...props }),
      ),
    );
    await h.flush();
  };
  const cross = () => document.querySelector('[role="dialog"] button[aria-label="Cancel"]') as HTMLButtonElement;
  const backdrop = () => act(async () => (document.querySelector('[role="dialog"]') as HTMLElement).click());
  const fillIn = async () => {
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
  };
  const finish = async (held: { release: () => void }) => {
    await act(async () => held.release());
    await h.flush();
  };

  beforeEach(() => {
    Object.assign(post, { status: 201, json: { id: 13 } });
    installFetchStub([post, put, del]);
    closed = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('an add cannot be dismissed while it runs, and closes when it ends', async () => {
    await mount();
    await fillIn();
    const held = holdNext('POST', '/fills');
    await h.submit();
    expect(h.button('Cancel').disabled).toBe(true);
    expect(cross().disabled).toBe(true);
    await backdrop();
    expect(closed).toBe(0);
    await finish(held);
    expect(closed).toBe(1);
  });

  it('an edit that runs also disables the Delete button', async () => {
    await mount({ fill: IB_FILLS[0] });
    const held = holdNext('PUT', '/fills/');
    await h.click('Save');
    expect((elementByTestId('ibFillDeleteBtn') as HTMLButtonElement).disabled).toBe(true);
    expect(h.button('Cancel').disabled).toBe(true);
    await finish(held);
    expect(closed).toBe(1);
  });

  it('the delete step cannot be dismissed while the delete runs', async () => {
    await mount({ fill: IB_FILLS[0], startOnDelete: true });
    const held = holdNext('DELETE', '/fills/');
    await h.click('Delete for real');
    expect(h.button('Cancel').disabled).toBe(true);
    expect(cross().disabled).toBe(true);
    await backdrop();
    expect(closed).toBe(0);
    await finish(held);
    expect(closed).toBe(1);
  });

  it('a refused save leaves the dialog dismissible again', async () => {
    Object.assign(post, { status: 422, json: { error: 'ib-negative-cash' } });
    await mount();
    await fillIn();
    await h.submit();
    expect(h.button('Cancel').disabled).toBe(false);
    expect(cross().disabled).toBe(false);
    await backdrop();
    expect(closed).toBe(1);
  });

  it('a cancelled cycle-end question leaves the dialog dismissible again', async () => {
    Object.assign(post, { status: 409, json: CYCLE_ENDS_BODY });
    await mount();
    await fillIn();
    await h.submit();
    await h.click('Cancel', elementByTestId('ibCycleEnd'));
    expect(h.button('Cancel').disabled).toBe(false);
    expect(cross().disabled).toBe(false);
  });
});
