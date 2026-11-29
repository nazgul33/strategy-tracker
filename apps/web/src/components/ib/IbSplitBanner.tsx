// Shown while a recorded split is assumed in a run's figures: per split, what is assumed and the ways to answer it.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedSplitDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';
import { IbManualDialog } from './IbManualDialog';

type Open = { kind: 'manual' | 'none' | 'remove'; date: string } | null;

function splitTextKey(s: IbAssumedSplitDto): string {
  const flat = s.avg === null || s.avgBefore === null;
  if (s.source === 'owner') return flat ? 'ib.splitAssumed.textOwnerFlat' : 'ib.splitAssumed.textOwner';
  return flat ? 'ib.splitAssumed.textFlat' : 'ib.splitAssumed.text';
}

interface IbSplitBannerProps {
  runId: number;
  splits: IbAssumedSplitDto[];
  today: string;
  onChanged: () => void;
}

/** Nothing without a split. The state lives below, so a refusal shown for one split is gone once nothing is assumed. */
export function IbSplitBanner(props: IbSplitBannerProps) {
  return props.splits.length === 0 ? null : <AssumedSplits {...props} />;
}

function AssumedSplits({ runId, splits, today, onChanged }: IbSplitBannerProps) {
  const t = useT();
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = (next: Open) => {
    setError(null);
    setOpen(next);
  };

  const done = () => {
    setOpen(null);
    onChanged();
  };

  const send = async (request: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await request();
      done();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const oldestFirst = [...splits].sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn));

  // The two answers that are asked about first.
  const question = (): { title: string; text: string; request: () => Promise<unknown> } | null => {
    if (open?.kind === 'none') {
      const request = () => ibApi.addCorrection(runId, { kind: 'none', effectiveOn: open.date });
      return { title: 'ib.hold.noSplit', text: 'ib.splitAssumed.noSplitConfirm', request };
    }
    if (open?.kind === 'remove') {
      return { title: 'ib.splitAssumed.remove', text: 'ib.splitAssumed.removeConfirm', request: () => ibApi.removeSplit(runId, open.date) };
    }
    return null;
  };
  const asked = question();

  return (
    <div data-testid="ibSplitBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <h2 className="text-sm font-semibold text-warning">{t('ib.splitAssumed.title')}</h2>
      {open === null && error !== null && <ErrorNote message={error} />}
      {oldestFirst.map((s) => (
        <div key={s.effectiveOn} className="space-y-2">
          <p data-testid={`ibSplitText-${s.effectiveOn}`} className="text-sm tabular-nums">
            {t(splitTextKey(s), {
              num: s.ratioNum,
              den: s.ratioDen,
              date: isoDate(s.effectiveOn),
              shares: s.shares,
              avg: priceUsd(s.avg),
              sharesBefore: s.sharesBefore,
              avgBefore: priceUsd(s.avgBefore),
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              data-testid={`ibSplitAsAssumed-${s.effectiveOn}`}
              disabled={busy}
              onClick={() => void send(() => ibApi.addCorrection(runId, { kind: 'split', effectiveOn: s.effectiveOn }))}
            >
              {t('ib.splitAssumed.confirm')}
            </Button>
            <Button data-testid={`ibSplitFix-${s.effectiveOn}`} disabled={busy} onClick={() => show({ kind: 'manual', date: s.effectiveOn })}>
              {t('ib.hold.fixShares')}
            </Button>
            <Button data-testid={`ibSplitNo-${s.effectiveOn}`} disabled={busy} onClick={() => show({ kind: 'none', date: s.effectiveOn })}>
              {t('ib.hold.noSplit')}
            </Button>
            {s.source === 'owner' && (
              <Button data-testid={`ibSplitRemove-${s.effectiveOn}`} disabled={busy} onClick={() => show({ kind: 'remove', date: s.effectiveOn })}>
                {t('ib.splitAssumed.remove')}
              </Button>
            )}
          </div>
        </div>
      ))}
      {open?.kind === 'manual' && (
        <IbManualDialog runId={runId} hold={null} today={today} fixedDate={open.date} onClose={() => show(null)} onDone={done} />
      )}
      {asked !== null && (
        <Modal title={t(asked.title)} onClose={() => show(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t(asked.text)}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => show(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void send(asked.request)}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
