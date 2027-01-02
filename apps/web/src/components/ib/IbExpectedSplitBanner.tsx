// Shown while the split calendar lists a split for the run's ticker that nothing has answered: why no new orders are sent, and the three
// ways out. Each one asks the page to read the run again.
import { useState } from 'react';

import type { IbBooksDto, IbExpectedSplitDto } from '../../api.ib.types';
import type { TodayAnswerDto } from '../../api.splitpause.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { ratioWords } from '../../splitratio';
import { useSplitDecision } from '../useSplitDecision';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, ErrorNote } from '../ui';
import { IbManualDialog } from './IbManualDialog';
import { expectedBooks, knownRatio } from './ibManualFigures';
import { IbSplitDialog } from './IbSplitDialog';

type Open = 'split' | 'manual' | null;

export function IbExpectedSplitBanner({
  runId,
  today,
  expected,
  books,
  lastClose,
  onChanged,
  onNote,
}: {
  runId: number;
  today: string;
  expected: IbExpectedSplitDto | null;
  /** The run's books and its newest close: with the entry's ratio they fill "Fix shares and price" (a close dated before the split day is in the old terms). */
  books?: IbBooksDto | null;
  lastClose?: { date: string; close: string } | null;
  /** Reads the run again; the buttons stay off until it has resolved. */
  onChanged: () => Promise<void>;
  /** What an entry that resumed the run did about today's orders. */
  onNote?: (note: SplitNote) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<Open>(null);
  const { busy: deciding, decided, error, decide } = useSplitDecision(onChanged);
  const [reading, setReading] = useState(false);
  const busy = deciding || reading;

  if (expected === null) return null;

  const done = async (answer?: TodayAnswerDto) => {
    if (answer !== undefined) onNote?.({ today: answer });
    setOpen(null);
    setReading(true);
    try {
      await onChanged();
    } finally {
      setReading(false);
    }
  };
  const dialogProps = { runId, hold: null, today, onClose: () => setOpen(null), onDone: done };

  return (
    <div data-testid="ibExpectedSplitBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <p data-testid="ibExpectedSplitText" className="text-sm">
        {t('ib.expected.text', { ratio: ratioWords(t, expected), date: isoDate(expected.effectiveOn) })}
      </p>
      {decided && (
        <p data-testid="ibExpectedSplitNote" role="status" className="text-sm text-warning">
          {t('settings.decisions.decided')}
        </p>
      )}
      {error !== null && <ErrorNote message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => setOpen('split')}>
          {t('ib.expected.enter')}
        </Button>
        <Button disabled={busy} onClick={() => setOpen('manual')}>
          {t('ib.hold.fixShares')}
        </Button>
        <Button disabled={busy} onClick={() => void decide(expected.entryId, 'dismiss')}>
          {t('ib.expected.dismiss')}
        </Button>
      </div>
      {open === 'split' && (
        <IbSplitDialog
          {...dialogProps}
          initial={{ effectiveOn: expected.effectiveOn, ratioNum: expected.numerator, ratioDen: expected.denominator }}
        />
      )}
      {open === 'manual' && (
        <IbManualDialog
          {...dialogProps}
          fixedDate={expected.effectiveOn}
          ratio={knownRatio(expected.numerator, expected.denominator)}
          booksBefore={expectedBooks(books, lastClose, expected.effectiveOn)}
        />
      )}
    </div>
  );
}
