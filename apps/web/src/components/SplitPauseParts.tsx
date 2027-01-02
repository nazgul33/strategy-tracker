// The pieces of a split pause that the banners, today's note and the run pages share: an order as the messages write it, the orders to
// cancel at the broker, the banner's Resume and which of the banner and the header offers Resume.
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { RunStatus } from '../api';
import type { CancelListDto, OpenSplitDto, OutOrderDto, RunPauseCauseDto } from '../api.splitpause.types';
import type { Translate } from '../errortext';
import { priceUsd } from '../format';
import { useT } from '../i18n';
import { Button } from './ui';

export type SplitOrder = Pick<OutOrderDto, 'side' | 'type' | 'shares' | 'price'>;

/** A price inside an order or a fill, as the messages write it: no "$". */
export const orderPrice = (myriadths: string): string => priceUsd(myriadths).replace('$', '');

export function splitOrderText(t: Translate, o: SplitOrder): string {
  const head = `${t(`splitPause.side.${o.side}`)} ${t(`splitPause.type.${o.type}`)} ${o.shares}`;
  return o.price === null ? head : `${head} @ ${orderPrice(o.price)}`;
}

/** Above 6 orders two to a line where both fit whole: an order never breaks, so on a narrow screen it takes the line itself. */
export function OrderLines({ orders }: { orders: readonly SplitOrder[] }) {
  const t = useT();
  const paired = orders.length > 6;
  return (
    <ul className={`max-w-md select-text font-mono text-xs tabular-nums${paired ? ' flex flex-wrap' : ''}`}>
      {orders.map((o, i) => (
        <li key={i} className={paired ? 'grow basis-1/2 whitespace-nowrap pr-3' : undefined}>
          {splitOrderText(t, o)}
        </li>
      ))}
    </ul>
  );
}

/** How a fill of one of the orders gets into the books: MR and VR refuse one of the split's day until the answer. */
export type FilledKey = 'splitPause.cancel.filled' | 'splitPause.cancel.filledShot' | 'splitPause.cancel.filledAfter';

export const namesOrders = (list: CancelListDto | null): boolean => Boolean(list && (list.unreadable || list.orders.length > 0));

/** What to cancel at the broker, as the pause message says it; nothing when there is no order to name. */
export function CancelOrders({ list, filledKey = 'splitPause.cancel.filled' }: { list: CancelListDto | null; filledKey?: FilledKey }) {
  const t = useT();
  if (!list || !namesOrders(list)) return null;
  const filled = <p className="text-sm">{t(filledKey)}</p>;
  if (list.unreadable) {
    return (
      <div data-testid="cancelOrdersUnreadable" className="space-y-1">
        <p className="text-sm">{t('splitPause.cancel.unreadable')}</p>
        {filled}
      </div>
    );
  }
  return (
    <div data-testid="cancelOrders" className="space-y-1">
      <p className="text-sm">{t('splitPause.cancel.lead')}</p>
      <OrderLines orders={list.orders} />
      {filled}
    </div>
  );
}

interface SplitResumeProps {
  onResume: () => Promise<void>;
  testId: string;
  /** Something else of the banner runs. */
  disabled?: boolean;
  /** The banner's heading says already that the run stays paused (he paused it himself). */
  said?: boolean;
  /** A sentence after "the run stays paused until you resume it". */
  text?: string;
  /** The buttons beside Resume; they are told while the resume runs. */
  children?: (resuming: boolean) => ReactNode;
}

/** The Resume of a banner on a paused run, with what it means that the run waits. */
export function SplitResume({ onResume, testId, disabled = false, said = false, text, children }: SplitResumeProps) {
  const t = useT();
  const [resuming, setResuming] = useState(false);
  const resume = async () => {
    setResuming(true);
    try {
      await onResume();
    } finally {
      setResuming(false);
    }
  };
  const line = [said ? '' : t('splitPause.untilResume'), text].filter(Boolean).join(' ');
  return (
    <>
      {line !== '' && <p data-testid="splitUntilResume" className="text-sm">{line}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" data-testid={testId} busy={resuming} disabled={disabled} onClick={() => void resume()}>
          {t('splitPause.btn.resume')}
        </Button>
        {children?.(resuming)}
      </div>
    </>
  );
}

/**
 * Whether the run page's banner offers Resume, and the header therefore does not: a run paused for a split, by an open one or by its
 * cause. Header and banner both ask here, so answering false gives every run page its header Resume back and takes the banner's.
 * VR's ladder card and IB's nothing-open banner and orders card ask it too, for a split that paused the run: check them then.
 */
export function bannerOwnsResume(run: { status: RunStatus; pauseCause?: RunPauseCauseDto }, splitHold: OpenSplitDto | null | undefined): boolean {
  return run.status === 'paused' && (Boolean(splitHold) || run.pauseCause === 'split');
}
