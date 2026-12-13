// The preview of Confirm all: the waiting rows it will book, the booked fills it will delete and replace, and the rows it leaves
// waiting. Nothing is sent until Confirm; Cancel and Escape send nothing, and neither works while the press is on its way.
import type { VrConfirmAllPreview, VrDupOfDto } from '../../api.vr.types';
import { useT } from '../../i18n';
import { pendingFillText, readPriceUsd } from '../pending/pendingText';
import { Button, Modal } from '../ui';
import { vrDupText } from './vrDupText';

export interface VrConfirmAllDialogProps {
  preview: VrConfirmAllPreview;
  /** True while the press is on its way. */
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function VrConfirmAllDialog({ preview, busy, onConfirm, onCancel }: VrConfirmAllDialogProps) {
  const t = useT();
  // A row that will be booked shows its possible-duplicate mark: Confirm all does not stop at one, so the owner sees it here.
  const line = (r: { side: 'buy' | 'sell'; shares: number; price: string; filledOn: string; orderPrice: string | null; dupPrice?: string | null; dupOf?: VrDupOfDto | null }) => {
    const parts = [pendingFillText(t, r, 'vr.pendingFillLine')];
    if (r.orderPrice !== null) parts.push(t('vr.confirmAllOrderPrice', { price: readPriceUsd(r.orderPrice) }));
    const dup = vrDupText(t, { dupPrice: r.dupPrice ?? null, dupOf: r.dupOf });
    if (dup !== null) parts.push(dup);
    return parts.join(' · ');
  };
  const left: [string, string, number][] = [
    ['Undated', 'vr.confirmAllLeftUndated', preview.skippedUndated],
    ['OutsideCycle', 'vr.confirmAllOutsideCycle', preview.skippedOutsideCycle],
    ['Superseded', 'vr.confirmAllSuperseded', preview.skippedSuperseded],
    ['Future', 'vr.confirmAllFuture', preview.skippedFuture],
    ['Marked', 'vr.confirmAllMarked', preview.skippedMarked],
  ];

  return (
    <Modal title={t('vr.confirmAllPreviewTitle')} onClose={onCancel} wide dismissible={!busy}>
      <div data-testid="vrConfirmAllPreview" className="space-y-3 text-sm">
        {preview.book.length === 0 ? (
          <p data-testid="vrConfirmAllNothing">{t('vr.confirmAllNothing')}</p>
        ) : (
          <div>
            <p className="font-medium">{t('vr.confirmAllPreviewBook', { n: preview.book.length })}</p>
            <ul className="mt-1 list-disc pl-5 tabular-nums">
              {preview.book.map((r) => (
                <li key={r.id} data-testid={`vrConfirmAllBookRow-${r.id}`}>
                  {line(r)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {preview.replace.length > 0 && (
          <div data-testid="vrConfirmAllReplaces">
            <p className="font-medium text-destructive">{t('vr.confirmAllReplaces', { n: preview.replace.length })}</p>
            <ul className="mt-1 list-disc pl-5 tabular-nums">
              {preview.replace.map((f) => (
                <li key={f.id} data-testid={`vrConfirmAllReplaceRow-${f.id}`}>
                  {line(f)}
                </li>
              ))}
            </ul>
            <p data-testid="vrConfirmAllReplaceNote" className="mt-1 text-muted-foreground">{t('vr.confirmAllReplaceNote')}</p>
          </div>
        )}
        {left.map(([id, key, n]) => n > 0 && <p key={id} data-testid={`vrConfirmAllPreview${id}`}>{t(key, { n })}</p>)}
        <div className="flex items-center gap-3">
          <Button data-testid="vrConfirmAllCancel" disabled={busy} onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button data-testid="vrConfirmAllConfirm" variant="primary" busy={busy} disabled={busy || preview.book.length === 0} onClick={onConfirm}>
            {t('pendingConfirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
