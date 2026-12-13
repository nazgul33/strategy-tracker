import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionReviewEntryDto, VisionReviewFillDto } from '../api.types';
import { EDITED, FEELESS, LEGACY, LEGACY_REJECTED, REJECTED, TYPED_FEE, UNDATED, UNDATED_EDITED, UNEDITED } from '../testing/visionReview';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VisionReviewEntry } = await import('./VisionReviewEntry');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function entry(fills: VisionReviewFillDto[], over: Partial<VisionReviewEntryDto> = {}): VisionReviewEntryDto {
  return {
    captureId: 3, runId: 7, ticker: 'AAPL', createdAt: '2026-11-10 14:30:00', mime: 'image/png', byteLen: 20480, fills,
    model: 'qwen-vl', promptVersion: '0123456789ab', masked: false, sampleMarked: false, ...over,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem('st-lang');
});

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

function render(fills: VisionReviewFillDto[], over: Partial<VisionReviewEntryDto> = {}) {
  act(() => root.render(d(LangProvider, null, d(VisionReviewEntry, { entry: entry(fills, over), runHref: '#/mr/7', onDelete: () => {} }))));
}

describe('VisionReviewEntry call details', () => {
  it('a card shows model, prompt version, masked note and sample badge', () => {
    render([EDITED], { masked: true, sampleMarked: true });
    const info = container.querySelector('[data-testid="call-info"]')!;
    expect(info.textContent).toContain('Model qwen-vl, prompt 0123456789ab');
    expect(container.querySelector('[data-testid="masked-note"]')!.textContent).toBe('Private data masked');
    expect(container.querySelector('[data-testid="sample-badge"]')!.textContent).toBe('Test sample');
  });

  it('a card of an unmasked screenshot that is no sample shows neither the note nor the badge', () => {
    render([EDITED]);
    expect(container.querySelector('[data-testid="call-info"]')!.textContent).toContain('qwen-vl');
    expect(container.querySelector('[data-testid="masked-note"]')).toBeNull();
    expect(container.querySelector('[data-testid="sample-badge"]')).toBeNull();
  });

  it('speaks Korean when the language is Korean', () => {
    localStorage.setItem('st-lang', 'ko');
    act(() => root.unmount());
    root = createRoot(container);
    render([EDITED], { masked: true, sampleMarked: true });
    expect(container.querySelector('[data-testid="masked-note"]')!.textContent).toBe('개인정보 가림');
    expect(container.querySelector('[data-testid="sample-badge"]')!.textContent).toBe('테스트 샘플');
  });
});

describe('VisionReviewEntry accessibility', () => {
  it('names the row-label column for screen readers', () => {
    render([EDITED]);
    const th = container.querySelectorAll('thead th')[1]!;
    expect(th.querySelector('.sr-only')!.textContent).toBe('Source');
  });

  it('marks a changed field with a labelled glyph as well as the tint', () => {
    render([EDITED]);
    for (const kind of ['detected', 'final']) {
      const tr = container.querySelector(`[data-fill="11"][data-row="${kind}"]`)!;
      const marks = tr.querySelectorAll('[role="img"][aria-label="changed"]');
      expect(marks.length).toBe(1);
      expect(marks[0]!.closest('td')!.querySelector('[data-field]')!.getAttribute('data-field')).toBe('price');
      expect(marks[0]!.textContent).toBe('✎');
    }
  });

  it('marks a typed fee with the glyph', () => {
    render([TYPED_FEE]);
    // The glyph renders in both rows of a changed field; the final row is the one that holds the typed fee.
    const marks = container.querySelectorAll('[data-fill="15"][data-row="final"] [role="img"]');
    expect(marks.length).toBe(1);
    expect(marks[0]!.closest('td')!.querySelector('[data-field]')!.getAttribute('data-field')).toBe('fee');
  });

  it('a rejected fill has no glyph', () => {
    render([REJECTED]);
    expect(container.querySelector('[role="img"]')).toBeNull();
  });

  it('keeps the marker out of a text selection, after the value it marks', () => {
    render([EDITED]);
    const mark = container.querySelector('[role="img"][aria-label="changed"]')!;
    expect(mark.className).toContain('select-none');
    expect(mark.previousElementSibling!.hasAttribute('data-field')).toBe(true);
  });

  it('an unchanged fill carries no marker', () => {
    render([UNEDITED]);
    expect(container.querySelector('[role="img"]')).toBeNull();
  });

  it('labels each value row with a row header', () => {
    render([EDITED]);
    const label = (row: string) => container.querySelector(`tr[data-row=${row}] th[scope=row]`)!.textContent;
    expect(label('detected')).toBe('Vision read');
    expect(label('final')).toBe('Final');
    const heads = Array.from(container.querySelectorAll('thead th'));
    expect(heads.length).toBeGreaterThan(0);
    expect(heads.every((th) => th.getAttribute('scope') === 'col')).toBe(true);
  });

  it('names both in Korean', () => {
    localStorage.setItem('st-lang', 'ko');
    render([EDITED]);
    expect(container.querySelectorAll('thead th')[1]!.querySelector('.sr-only')!.textContent).toBe('출처');
    expect(container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('변경됨');
  });
});

describe('VisionReviewEntry marks only what the owner changed', () => {
  const marked = (id: number) =>
    Array.from(container.querySelectorAll(`[data-fill="${id}"][data-row="final"] [data-changed]`)).map((el) => el.getAttribute('data-field'));
  const badge = (id: number) => container.querySelector(`[data-fill="${id}"][data-row="detected"] td`)!.textContent;
  const readValue = (id: number, field: string) =>
    container.querySelector(`[data-fill="${id}"][data-row="detected"] [data-field="${field}"]`)!.textContent;

  it('an undated fill confirmed as it stands is as read, with no field marked', () => {
    render([UNDATED]);
    expect(badge(16)).toContain('As read');
    expect(marked(16)).toEqual([]);
    expect(container.querySelector('[role="img"]')).toBeNull();
    expect(readValue(16, 'filledOn')).toBe('—');
  });

  it('an edited undated fill marks the changed price and the date it had no read value for', () => {
    render([UNDATED_EDITED]);
    expect(badge(17)).toContain('Edited');
    expect(marked(17)).toEqual(['filledOn', 'price']);
    expect(readValue(17, 'filledOn')).toBe('—');
  });

  it('a fill from before the read values were kept has no mark and no auto tag', () => {
    render([LEGACY]);
    expect(badge(18)).toContain('As read');
    expect(marked(18)).toEqual([]);
    expect(container.querySelector('[data-auto-fee]')).toBeNull();
    for (const f of ['side', 'shares', 'filledOn', 'price', 'fee']) expect(readValue(18, f)).toBe('—');
  });

  it('a rejected fill from before the read values were kept renders with no mark', () => {
    render([LEGACY_REJECTED]);
    expect(container.querySelector('[role="img"]')).toBeNull();
    expect(container.querySelector('[data-changed]')).toBeNull();
    expect(container.querySelector('[data-auto-fee]')).toBeNull();
  });

  it('still tags a derived fee when the other values were read', () => {
    render([FEELESS]);
    expect(container.querySelectorAll('[data-auto-fee]').length).toBe(1);
  });
});
