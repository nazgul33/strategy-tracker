import { describe, expect, test } from 'bun:test';

import { lookup } from './i18n/catalog';
import { captureEventLines } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const view = (lines: ReturnType<typeof captureEventLines>) => lines.map(({ tone, depth, text, href }) => ({ tone, depth, text, href }));

describe('captureEventLines of a screenshot pinned to a closed run', () => {
  const event = { type: 'run-closed', runId: 4, ticker: 'NVDA' } as const;

  test('is one refusal line naming the run, with no link', () => {
    expect(view(captureEventLines(event, en))).toEqual([
      { tone: 'error', depth: 0, text: 'Run #4 NVDA is closed: this screenshot was not read and nothing was added.', href: undefined },
    ]);
  });
});
