import { describe, expect, test } from 'bun:test';

import { t, VISION, outcome, view } from './testing/uploadlines';
import { captureEventLines } from './uploadlines';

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

  test('rejected', () => {
    expect(view(captureEventLines(outcome('rejected'), t))).toEqual([emptyLine]);
  });

  test('bad-extract empty', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'empty', detail: 'no fills recognized' }, t))).toEqual([emptyLine]);
  });

  test('bad-extract http: error, the vision config in use, the setup advice linking to Settings, and the original error', () => {
    expect(view(captureEventLines({ type: 'bad-extract', reason: 'http', detail: "http 404: The model 'x' is not loaded", vision: VISION }, t))).toEqual([
      { tone: 'error', depth: 0, text: 'The vision service did not accept the request.', href: undefined },
      { tone: 'info', depth: 1, text: 'In use: model qwen2.5-vl (Settings), URL http://lm:1234/v1 (env), key (not set).', href: undefined },
      {
        tone: 'info',
        depth: 1,
        text: 'This is a vision setup problem, not the screenshot. A URL or model changed in Settings applies after a server restart.',
        href: '#/settings',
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
        text: 'Make sure the configured vision API is OpenAI-compatible. A URL or model changed in Settings applies after a server restart.',
        href: '#/settings',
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

  test('brace text in the detail stays literal', () => {
    expect(captureEventLines({ type: 'bad-extract', reason: 'http', detail: 'http 400: unknown field {model}', vision: VISION }, t)[3]!.text).toBe(
      'Original error: http 400: unknown field {model}',
    );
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
});
