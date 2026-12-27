import { describe, expect, test } from 'bun:test';

import { lookup } from './i18n/catalog';
import { t, VISION, outcome, view } from './testing/uploadlines';
import { captureEventLines, uploadItemLines, uploadRetryable } from './uploadlines';

const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('captureEventLines', () => {
  const emptyLine = {
    tone: 'error',
    depth: 0,
    text: 'No fills were found in this image. Check that it shows the fills list, or book the fill manually.',
    href: undefined,
  } as const;

  test('an event type this page does not know gives one info line asking for a reload', () => {
    const unknown = { type: 'something-new' } as unknown as Parameters<typeof captureEventLines>[0];
    expect(view(captureEventLines(unknown, t))).toEqual([
      { tone: 'info', depth: 0, text: 'This result needs a newer page. Reload to see it.', href: undefined },
    ]);
  });

  test('a rejected read and an empty one say no fills were found', () => {
    expect(view(captureEventLines(outcome('rejected'), t))).toEqual([emptyLine]);
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'empty', detail: 'no fills recognized' }, t))).toEqual([emptyLine]);
  });

  test('bad-extract http: error, the vision config in use, the setup advice linking to Settings, and the original error', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'http', detail: "http 404: The model 'x' is not loaded", vision: VISION }, t))).toEqual([
      { tone: 'error', depth: 0, text: 'The vision service did not accept the request.', href: undefined },
      { tone: 'info', depth: 1, text: 'In use: model qwen2.5-vl (Settings), URL http://lm:1234/v1 (env), key (not set).', href: undefined },
      {
        tone: 'info',
        depth: 1,
        text: 'This is a vision setup problem, not the screenshot.',
        href: '#/settings/vision',
      },
      { tone: 'info', depth: 1, text: "Original error: http 404: The model 'x' is not loaded", href: undefined },
    ]);
  });

  test('bad-extract incompatible: error, config in use, compatibility advice linking to Settings, and the original error', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'incompatible', detail: 'response body not json', vision: { ...VISION, keySource: 'env' } }, t))).toEqual([
      { tone: 'error', depth: 0, text: 'The vision service answered, but not as an OpenAI-compatible API.', href: undefined },
      { tone: 'info', depth: 1, text: 'In use: model qwen2.5-vl (Settings), URL http://lm:1234/v1 (env), key (env).', href: undefined },
      {
        tone: 'info',
        depth: 1,
        text: 'Make sure the configured vision API is OpenAI-compatible.',
        href: '#/settings/vision',
      },
      { tone: 'info', depth: 1, text: 'Original error: response body not json', href: undefined },
    ]);
  });

  test('bad-extract unparseable: error and the vision config in use, no advice', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'unparseable', detail: 'no json', vision: { ...VISION, keySource: 'env' } }, t))).toEqual([
      {
        tone: 'error',
        depth: 0,
        text: 'The vision model answered, but not in a form the tracker understands — no json. Try again; if it keeps happening, check the vision model.',
        href: undefined,
      },
      { tone: 'info', depth: 1, text: 'In use: model qwen2.5-vl (Settings), URL http://lm:1234/v1 (env), key (env).', href: undefined },
    ]);
  });

  test('vision timeout', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'http', detail: 'vision timed out', vision: VISION }, t))).toEqual([
      { tone: 'error', depth: 0, text: 'Vision took too long to answer — nothing was booked. Upload the file again.', href: undefined },
    ]);
  });

  test('no-run and ambiguous name the strategy', () => {
    expect(view(captureEventLines({ type: 'no-run', ticker: 'TSLA', strategy: 'mr' }, t))).toEqual([
      { tone: 'info', depth: 0, text: 'TSLA: no active MR run.', href: undefined },
    ]);
    expect(view(captureEventLines({ type: 'no-run', ticker: 'TSLA', strategy: 'vr' }, t))[0]!.text).toBe('TSLA: no active VR run.');
    expect(view(captureEventLines({ type: 'ambiguous', ticker: 'TQQQ', strategy: 'vr' }, t))).toEqual([
      { tone: 'info', depth: 0, text: 'TQQQ: several active VR runs — open the run you mean and upload from its page.', href: undefined },
    ]);
    expect(view(captureEventLines({ type: 'ambiguous', ticker: 'TQQQ', strategy: 'mr' }, t))[0]!.text).toBe(
      'TQQQ: several active MR runs — open the run you mean and upload from its page.',
    );
  });

  test('pin-nomatch', () => {
    expect(view(captureEventLines({ type: 'pin-nomatch', runId: 1, ticker: 'NVDA' }, t))).toEqual([
      { tone: 'info', depth: 0, text: 'No NVDA fills in this image — run #1 unchanged.', href: undefined },
    ]);
  });

  test('pin-skipped', () => {
    expect(view(captureEventLines({ type: 'pin-skipped', runId: 1, tickers: ['AAPL', 'TSLA'] }, t))).toEqual([
      { tone: 'info', depth: 0, text: 'Ignored AAPL, TSLA — not the ticker of run #1.', href: undefined },
    ]);
  });

  test('a screenshot pinned to a closed run is one refusal line naming the run, with no link', () => {
    expect(view(captureEventLines({ type: 'run-closed', runId: 4, ticker: 'NVDA' }, t))).toEqual([
      { tone: 'error', depth: 0, text: 'Run #4 NVDA is closed: this screenshot was not read and nothing was added.', href: undefined },
    ]);
  });

  test("a screenshot that could not be checked for personal data is one refusal line, the upload item's result, and may be retried", () => {
    const event = { type: 'not-checked' } as const;
    expect(view(captureEventLines(event, t))).toEqual([
      { tone: 'error', depth: 0, text: 'The screenshot could not be checked for personal data, so it was not kept and nothing was added. Upload it again.', href: undefined },
    ]);
    expect(view(captureEventLines(event, ko))[0]!.text).toMatch(/개인정보/);
    expect(uploadItemLines({ events: [event] }, t)).toHaveLength(1);
    // a second read can answer
    expect(uploadRetryable({ events: [event] })).toBe(true);
  });
});
