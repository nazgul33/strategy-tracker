// Shown while a split the owner entered and the provider's split of the same ratio a few days off both count (`plan.splitBlock` of kind
// `merge`): no orders go out until the owner says whether they are the same split (the owner's moves to the provider's day) or two.
import { useEffect, useState } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbSplitBlockDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { useConfirmAction } from './useConfirmAction';
import { useCycleEndAccept } from './useCycleEndAccept';

type Action = 'merge' | 'apart';

interface IbSplitMergeBannerProps {
  runId: number;
  block: IbSplitBlockDto | null;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
}

export function IbSplitMergeBanner({ runId, block, onChanged }: IbSplitMergeBannerProps) {
  const t = useT();
  const { open: asked, ask, busy, error, run } = useConfirmAction<Action>(onChanged, (err) => ibWriteErrorText(err, t));
  // A refusal that the page's next reading makes moot (the pair is gone) is kept, so that the owner still reads why the banner went.
  const [gone, setGone] = useState<string | null>(null);
  const { withAccept, dialog } = useCycleEndAccept();
  // A merge question that appears (again) starts without the words of an older one.
  const questionOn = block?.kind === 'merge' ? block.ownerOn : null;
  useEffect(() => {
    if (questionOn !== null) setGone(null);
  }, [questionOn]);

  const send = (action: Action, ownerOn: string) =>
    run(async () => {
      setGone(null);
      try {
        // Cancelled at the warning (`null`): nothing was written.
        return (await withAccept((acceptCycleEnd) => ibApi.mergeSplit(runId, ownerOn, action, { acceptCycleEnd }))) !== null;
      } catch (err) {
        // The pair is gone: the question closes and the page reads again, as after a send.
        if (!(err instanceof ApiError && err.code === 'ib-split-no-pair')) throw err;
        setGone(ibWriteErrorText(err, t));
        return true;
      }
    });

  if (block?.kind !== 'merge') return gone === null ? null : <ErrorNote message={gone} />;
  const { ownerOn, providerOn } = block;
  const words = { ownerOn: isoDate(ownerOn), providerOn: isoDate(providerOn), num: block.ratioNum, den: block.ratioDen };

  return (
    <div data-testid="ibSplitMergeBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <h2 className="text-sm font-semibold text-warning">{t('ib.splitMerge.title')}</h2>
      <p data-testid="ibSplitMergeText" className="text-sm">
        {t('ib.splitMerge.text', words)}
      </p>
      {gone !== null && <ErrorNote message={gone} />}
      {asked === null && error !== null && <ErrorNote message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" data-testid="ibSplitMergeUse" disabled={busy} onClick={() => ask('merge')}>
          {t('ib.splitMerge.merge', words)}
        </Button>
        <Button data-testid="ibSplitMergeApart" disabled={busy} onClick={() => ask('apart')}>
          {t('ib.splitMerge.apart')}
        </Button>
      </div>
      {asked !== null && (
        <Modal title={asked === 'merge' ? t('ib.splitMerge.merge', words) : t('ib.splitMerge.apart')} onClose={() => ask(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t(asked === 'merge' ? 'ib.splitMerge.mergeConfirm' : 'ib.splitMerge.apartConfirm', words)}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => ask(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void send(asked, ownerOn)}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {dialog}
    </div>
  );
}
