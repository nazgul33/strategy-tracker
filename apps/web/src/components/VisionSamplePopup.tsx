import { useState } from 'react';
import { api } from '../api';
import type { MaskRectDto, VisionSampleReadDto } from '../api.types';
import { isoDate, priceUsd } from '../format';
import { useT } from '../i18n';
import { initialIncluded } from '../visionsample';
import { visionReviewErrorText } from '../visionreviewerrors';
import { useAsync } from './hooks';
import { MaskDrawer } from './MaskDrawer';
import { Badge, Button, ErrorNote, Modal, Spinner } from './ui';

function ReadLine({ read, checked, onToggle }: { read: VisionSampleReadDto; checked: boolean; onToggle: () => void }) {
  const t = useT();
  const side = (s: 'buy' | 'sell') => t(s === 'buy' ? 'orderSideBuy' : 'orderSideSell');
  const booked = read.outcome === 'confirmed' ? read.final : null;
  return (
    <li className="py-1.5">
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" data-read={read.id} checked={checked} onChange={onToggle} className="mt-1" />
        <span className="min-w-0 flex-1">
          <span className="tabular-nums">
            {read.ticker} {side(read.side)} {read.shares} · {priceUsd(read.price)} · {isoDate(read.filledOn)}
          </span>{' '}
          {read.outcome === 'confirmed' && <Badge tone="success">{t('pendingConfirmed')}</Badge>}
          {read.outcome === 'rejected' && <Badge tone="danger">{t('pendingRejected')}</Badge>}
          {read.outcome === null && <Badge tone="neutral">{t(`visionSampleDisp.${read.disposition}`)}</Badge>}
          {booked && (
            <span className="block text-xs text-muted-foreground">
              {t('visionSampleBooked', { side: side(booked.side), shares: booked.shares, price: priceUsd(booked.price), date: isoDate(booked.filledOn) })}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

// Marking a kept screenshot as a test sample: the warning about personal data, the picture with a tool to draw black boxes (applied on the
// server, which replaces the stored picture), the reads of the call to tick as expected, and the mark itself.
export function VisionSamplePopup({
  captureId,
  onClose,
  onChanged,
}: {
  captureId: number;
  onClose: () => void;
  /** The screenshot's picture or mark changed: the page reads its list again. */
  onChanged: () => void;
}) {
  const t = useT();
  const { data, error, failure } = useAsync(() => api.visionSampleReads(captureId), [captureId]);
  const [ticked, setTicked] = useState<Set<number> | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [rects, setRects] = useState<MaskRectDto[]>([]);
  const [version, setVersion] = useState(0);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState<'apply' | 'mark' | 'unmark' | null>(null);
  const [problem, setProblem] = useState<unknown>(null);

  const include = ticked ?? (data ? initialIncluded(data) : new Set<number>());
  const toggle = (id: number) => {
    const next = new Set(include);
    if (!next.delete(id)) next.add(id);
    setTicked(next);
  };
  const unapplied = rects.length > 0;
  const none = data !== undefined && include.size === 0;

  const run = async (kind: 'apply' | 'mark' | 'unmark', go: () => Promise<void>, done: () => void) => {
    setBusy(kind);
    setProblem(null);
    try {
      await go();
      done();
    } catch (e) {
      setProblem(e);
    } finally {
      setBusy(null);
    }
  };
  const apply = () =>
    run(
      'apply',
      () => api.maskVisionImage(captureId, rects),
      () => {
        setRects([]);
        setVersion((v) => v + 1);
        setApplied(true);
        onChanged();
      },
    );
  const finish = () => {
    onChanged();
    onClose();
  };
  const src = version === 0 ? api.captureImageUrl(captureId) : `${api.captureImageUrl(captureId)}?v=${version}`;
  const shownError = problem !== null ? visionReviewErrorText(problem, t) : error !== undefined ? visionReviewErrorText(failure, t) : null;

  return (
    <Modal title={t('visionSampleTitle')} onClose={onClose} wide dismissible={busy === null}>
      <div className="space-y-3">
        <div className="rounded border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
          <div className="font-semibold">{t('visionSampleWarningTitle')}</div>
          <div>{t('visionSampleWarning')}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setDrawing((d) => !d)}>{t(drawing ? 'visionSampleDrawStop' : 'visionSampleDraw')}</Button>
          <Button disabled={!unapplied || busy !== null} onClick={() => setRects((r) => r.slice(0, -1))}>
            {t('visionSampleUndo')}
          </Button>
          <Button variant="primary" busy={busy === 'apply'} disabled={!unapplied || busy !== null} onClick={() => void apply()}>
            {t('visionSampleApply')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t(drawing ? 'visionSampleDrawHint' : 'visionSampleApplyNote')}</p>
        <div className="max-h-[60vh] overflow-auto rounded border border-border bg-background">
          <MaskDrawer src={src} alt={t('pendingScreenshotAlt')} drawing={drawing} rects={rects} onRects={setRects} />
        </div>
        {applied && !unapplied && <p className="text-sm text-positive">{t('visionSampleApplied')}</p>}
        <div>
          <h4 className="text-sm font-semibold">{t('visionSampleExpected')}</h4>
          <p className="text-xs text-muted-foreground">{t('visionSampleExpectedHint')}</p>
          {data === undefined && error === undefined && <Spinner />}
          {data && (
            <ul className="divide-y divide-border/60">
              {data.reads.map((r) => (
                <ReadLine key={r.id} read={r} checked={include.has(r.id)} onToggle={() => toggle(r.id)} />
              ))}
            </ul>
          )}
        </div>
        {none && <p className="text-xs text-muted-foreground">{t('visionSampleNoneTicked')}</p>}
        {unapplied && <p className="text-xs text-muted-foreground">{t('visionSampleApplyFirst')}</p>}
        {shownError && <ErrorNote message={shownError} />}
        <div className="flex flex-wrap justify-end gap-2">
          {data?.marked && (
            <Button
              variant="danger"
              busy={busy === 'unmark'}
              disabled={busy !== null}
              onClick={() => void run('unmark', () => api.unmarkVisionSample(captureId), finish)}
            >
              {t('visionSampleUnmark')}
            </Button>
          )}
          <Button disabled={busy !== null} onClick={onClose}>
            {t('close')}
          </Button>
          <Button
            variant="primary"
            busy={busy === 'mark'}
            disabled={data === undefined || none || unapplied || busy !== null}
            onClick={() => void run('mark', () => api.markVisionSample(captureId, [...include].sort((a, b) => a - b)), finish)}
          >
            {t('visionSampleMark')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
