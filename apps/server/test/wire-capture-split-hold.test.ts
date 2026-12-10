import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types';
import { activeRun, makeCapture, photoAs } from './wire-capture-fakes';

describe('capture onConfirm — a split refuses the confirm in words', () => {
  async function held(lang: 'en' | 'ko') {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], lang });
    await photoAs(h, 'mr');
    return { h, p: h.pending[0]! };
  }

  test('a held run: split-held text, the row stays pending', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const { h, p } = await held(lang);
      h.repos.settingsRepo.getAll = async () => ({ [SPLIT_HOLD_FROM]: '2026-11-01' });
      h.repos.priceSplitRepo.listForTicker = async () => [
        { ticker: 'NVDA', effectiveOn: '2026-11-09', numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-11-09 08:00:00' },
      ];
      h.repos.runRepo.get = async () => ({ ...activeRun(1, 'NVDA'), createdAt: '2026-10-01 00:00:00' });
      await h.handlers.onConfirm('777', `yes:${p.id}`, true);
      expect(h.sent.at(-1)!.text).toBe(t('confirm-err-split-held', lang));
      expect(h.sent.at(-1)!.text).not.toBe(t('confirm-err-unknown', lang, { code: 'split-held' }));
      expect(p.status).toBe('pending');
      expect(h.fills.length).toBe(0);
    }
  });

  test('an answered split and a fill dated before it: split-answered text', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const { h, p } = await held(lang);
      p.filledOn = '2026-11-05';
      await h.repos.runSplitRepo.insert({
        runId: 1, ticker: 'NVDA', effectiveOn: '2026-11-09', numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
      });
      await h.handlers.onConfirm('777', `yes:${p.id}`, true);
      expect(h.sent.at(-1)!.text).toBe(t('confirm-err-split-answered', lang));
      expect(p.status).toBe('pending');
    }
  });
});
