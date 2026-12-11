// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExpectedSplitDto } from '../../api.ib.types';
import { inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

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

const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 3, denominator: 2, ratioText: '3:2' };

describe('IbCorrectionsPanel while the split calendar lists a split', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (expectedSplit?: IbExpectedSplitDto | null) => {
    await act(async () =>
      root.render(d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', cashAdjustable: true, cycleStart: '2026-12-01', onChanged: async () => {}, expectedSplit })),
    );
    await h.flush();
  };
  const openSplit = async () => {
    await act(async () => (container.querySelector('[data-testid="ibCorrSplit"]') as HTMLButtonElement).click());
    await h.flush();
  };

  beforeEach(() => {
    calls = installFetchStub([{ method: 'POST', url: '/splits', status: 201, json: { id: 9, applied: true } }, { url: '/corrections', json: [] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('"enter a split" opens filled in with the calendar\'s day and ratio, which can still be changed', async () => {
    await mount(EXPECTED);
    await openSplit();
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('3');
    expect(inputByTestId('ibSplitDen').value).toBe('2');
    await h.type('ibSplitNum', '5');
    await h.click('Save');
    expect(calls[0]!.body).toEqual({ effectiveOn: '2026-12-07', ratioNum: 5, ratioDen: 2 });
  });

  it('a ratio that could not be read fills the day only', async () => {
    await mount({ ...EXPECTED, numerator: null, denominator: null });
    await openSplit();
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-07', '', '']);
  });

  it.each([[undefined], [null]])('with no expected split (%p) it opens empty and dated today, as before', async (expectedSplit) => {
    await mount(expectedSplit);
    await openSplit();
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-09', '', '']);
  });
});
