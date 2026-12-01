import { useRef, useState, type MutableRefObject } from 'react';
import type { IbPendingDto } from '../../api.ib.pending.types';

// The row as it was when the button was pressed: a confirm sends what the page showed then.
export type KeepAsk = { row: IbPendingDto; action: 'confirm' | 'reject' };

// A reject, or a confirm of a row the owner edited, asks first whether to keep the screenshot, when the row has one that is not kept
// yet (a kept screenshot stays kept whatever is answered, so nothing is asked). Asking is not an action: nothing is busy and nothing is
// sent until a choice is made. While a question is open no row action, Edit or Confirm all starts, so a choice always meets an idle
// panel and the question cannot be replaced. `asking` is the ref of `keepAsk`, for the handlers of one batch of clicks; `acting` is the
// panel's own guard of a running action.
export function useKeepAsk(acting: MutableRefObject<boolean>, decide: (row: IbPendingDto, action: 'confirm' | 'reject', keepImage?: boolean) => Promise<void>) {
  const [keepAsk, setKeepAsk] = useState<KeepAsk | null>(null);
  const asking = useRef<KeepAsk | null>(null);

  const ask = (row: IbPendingDto, action: 'confirm' | 'reject') => {
    if (acting.current || asking.current) return;
    if (row.hasImage && !row.imageKept && (action === 'reject' || row.edited)) {
      asking.current = { row, action };
      setKeepAsk(asking.current);
    } else void decide(row, action);
  };

  const closeAsk = () => {
    asking.current = null;
    setKeepAsk(null);
  };

  const choose = (keep: boolean) => {
    if (!keepAsk) return;
    closeAsk();
    void decide(keepAsk.row, keepAsk.action, keep ? true : undefined);
  };

  return { keepAsk, asking, ask, closeAsk, choose };
}
