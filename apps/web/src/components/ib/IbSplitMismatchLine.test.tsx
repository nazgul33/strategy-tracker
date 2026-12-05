// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSplitMismatchDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitMismatchLine } = await import('./IbSplitMismatchLine');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const A: IbSplitMismatchDto = { effectiveOn: '2026-12-08', ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 };
const B: IbSplitMismatchDto = { effectiveOn: '2026-12-03', ratioNum: 1, ratioDen: 4, recordedNum: 1, recordedDen: 3 };

describe('IbSplitMismatchLine', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = (mismatches: IbSplitMismatchDto[]) => act(async () => root.render(React.createElement(IbSplitMismatchLine, { mismatches })));

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders nothing without a mismatch', async () => {
    await mount([]);
    expect(container.textContent).toBe('');
  });

  it('says one line per mismatch, in the order given', async () => {
    await mount([A, B]);
    const lines = [...container.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual([
      'Your answer to the split of 2026-12-08 is 3 for 2; the recorded split is 2 for 1. Take it back on the Corrections tab and answer again.',
      'Your answer to the split of 2026-12-03 is 1 for 4; the recorded split is 1 for 3. Take it back on the Corrections tab and answer again.',
    ]);
  });

  it('is worded in Korean as the spec has it', () => {
    expect(lookup('ko', 'ib.splitMismatch', { date: '2026-12-08', num: 3, den: 2, rnum: 2, rden: 1 })).toBe(
      '2026-12-08 분할에 대한 답은 3대 2인데 기록된 분할은 2대 1입니다. 보정 탭에서 답을 취소하고 다시 답하세요.',
    );
  });
});
