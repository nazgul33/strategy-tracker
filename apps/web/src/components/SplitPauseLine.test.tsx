// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { OpenSplitDto, RunPauseCauseDto } from '../api.splitpause.types';
import { openSplit, PAUSE_LINE, STAYS_TEXT } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitPauseLine } = await import('./SplitPauseLine');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('SplitPauseLine', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const line = async (split: OpenSplitDto, pauseCause?: RunPauseCauseDto, lang?: 'ko'): Promise<string> => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(null));
    await act(async () => root.render(d(LangProvider, null, d(SplitPauseLine, { split, pauseCause }))));
    return container.textContent ?? '';
  };

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('says the split that is not answered, or what is left to do', async () => {
    expect(await line(openSplit(), 'split')).toBe(PAUSE_LINE);
    expect(await line(openSplit({ numerator: null, denominator: null }), 'split')).toBe('Paused: a split, not answered');
    expect(await line(openSplit({ question: false }), 'split')).toBe('Paused: split 2 for 1, check the count and resume');
    expect(await line(openSplit({ question: false, numerator: null, denominator: null }), 'split')).toBe('Paused: a split, check the count and resume');
  });

  it('a run he paused himself stays paused: a null cause says so', async () => {
    expect(await line(openSplit(), null)).toBe(`${PAUSE_LINE}${STAYS_TEXT}`);
    // not paused (the callers pass no cause): the line alone
    expect(await line(openSplit())).toBe(PAUSE_LINE);
  });

  it('is worded in Korean', async () => {
    expect(await line(openSplit(), 'split', 'ko')).toBe('일시정지: 2대 1 분할, 답하지 않음');
  });
});
