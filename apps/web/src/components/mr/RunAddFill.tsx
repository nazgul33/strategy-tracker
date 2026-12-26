import { useState } from 'react';
import type { RunDetailDto } from '../../api';
import { emptyBucketsOf, heldBucketsOf, mergeableBucketsOf } from '../../viewmodels';
import { MrFillDialog } from './FillDialog';

/**
 * The run page's "Add fill" opening. The dialog takes the server's date when it mounts: the run is read again first, so a page
 * left open past New York midnight does not offer yesterday. `opening` is true meanwhile and a second press is ignored; a failed
 * read opens the dialog with the date already held.
 */
export function useMrAddFill(reload: () => Promise<unknown>) {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const openFill = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await reload();
    } finally {
      setOpening(false);
      setOpen(true);
    }
  };
  return { open, opening, openFill, close: () => setOpen(false) };
}

export function MrRunAddFillDialog({ run, onClose, onSaved, onStale }: { run: RunDetailDto; onClose: () => void; onSaved: () => void; onStale?: () => void }) {
  return (
    <MrFillDialog
      runId={run.id}
      costPpm={run.costPpm}
      initialSide="buy"
      today={run.today}
      heldBuckets={heldBucketsOf(run.state.buckets)}
      mergeableBuckets={mergeableBucketsOf(run.state.buckets, run.state.closed)}
      emptyBuckets={emptyBucketsOf(run.state.buckets)}
      onClose={onClose}
      onSaved={onSaved}
      onStale={onStale}
    />
  );
}
