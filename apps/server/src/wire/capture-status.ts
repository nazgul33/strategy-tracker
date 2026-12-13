import { formatUsd } from '@st/core';
import { ageState } from '@st/strategies';
import { bucketNo, langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import { nyNowOf, orderDay } from '../domain/ib/order-day';
import type { CaptureDeps } from './capture-types';
import { sendBlocks } from './send-blocks';
import { splitHoldStatusLines } from './split-hold-status';
import { ibOrdersBlocks, ibStatusBlocks } from './ib-status';
import { vrOrdersBlocks, vrStatusBlocks } from './vr-status';

export function makeStatusHandlers(deps: CaptureDeps, langSource: LangSource) {
  async function onStatus(chatId: string): Promise<void> {
    const lang = langOf(langSource);
    const runs = (await deps.repos.runRepo.list()).filter((r) => r.status === 'active');
    const today = deps.today();
    const blocks: string[] = await splitHoldStatusLines(deps.repos, today, lang);
    for (const run of runs) {
      const st = ageState(await deps.repos.bucketRepo.loadState(run.id), today);
      const lines = [
        t('status-run-line', lang, { id: run.id, ticker: run.ticker }),
        t('status-cash', lang, { amount: formatUsd(BigInt(st.cashCents) * 100n) }),
      ];
      for (const b of st.buckets) {
        if (b.state === 'empty') {
          lines.push(t('bucket-idle', lang, { index: bucketNo(b.index) }));
        } else if (b.state === 'force_sell') {
          lines.push(t('bucket-force-sell', lang, { index: bucketNo(b.index), shares: b.shares, price: formatUsd(b.buyPrice) }));
        } else {
          lines.push(t('bucket-held', lang, { index: bucketNo(b.index), shares: b.shares, price: formatUsd(b.buyPrice) }));
        }
      }
      blocks.push(lines.join('\n'));
    }
    blocks.push(...(await vrStatusBlocks(deps.repos, lang)));
    blocks.push(...(await ibStatusBlocks(deps.repos, lang, today, orderDay(nyNowOf(deps)))));
    if (blocks.length === 0) {
      await deps.send(chatId, t('no-runs', lang));
      return;
    }
    await sendBlocks(deps.send, chatId, blocks);
  }

  async function onOrders(chatId: string): Promise<void> {
    const lang = langOf(langSource);
    const date = deps.today();
    const orders = await deps.repos.orderRepo.listOpenForDate(date);
    const blocks: string[] = await splitHoldStatusLines(deps.repos, date, lang);
    if (orders.length > 0) {
      const tickerOf = new Map((await deps.repos.runRepo.list()).map((r) => [r.id, r.ticker]));
      const byRun = new Map<number, string[]>();
      for (const o of orders) {
        const line = t('orders-line', lang, {
          id: o.id,
          kind: o.kind,
          shares: o.shares,
          price: formatUsd(o.limitPrice),
        });
        const group = byRun.get(o.runId);
        if (group) group.push(line);
        else byRun.set(o.runId, [line]);
      }
      for (const runId of [...byRun.keys()].sort((a, b) => a - b)) {
        const ticker = tickerOf.get(runId);
        const header =
          ticker === undefined
            ? t('orders-run-missing', lang, { id: runId })
            : t('status-run-line', lang, { id: runId, ticker });
        blocks.push([header, ...byRun.get(runId)!].join('\n'));
      }
    }
    blocks.push(...(await vrOrdersBlocks(deps.repos, lang, date)));
    blocks.push(...(await ibOrdersBlocks(deps.repos, lang, date, orderDay(nyNowOf(deps)))));
    if (blocks.length === 0) {
      await deps.send(chatId, t('no-orders', lang, { date }));
      return;
    }
    await sendBlocks(deps.send, chatId, blocks);
  }

  return { onStatus, onOrders };
}
