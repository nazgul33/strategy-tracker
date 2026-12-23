import type { useAsync } from '../hooks';
import type { SplitBoardDto } from '../../api.splitcalendar';
import { useT } from '../../i18n';
import { PriceBarsStatus } from '../PriceBarsStatus';
import { SplitCalendarRefusal } from '../SplitCalendarRefusal';
import { SplitCalendarTable } from '../SplitCalendarTable';
import { SplitDecisionNote } from '../SplitDecisionNote';
import { SplitDecisions } from '../SplitDecisions';
import type { useSplitDecision } from '../useSplitDecision';
import { ErrorNote, Field, Textarea } from '../ui';
import { SettingsRead } from './SettingsRead';
import { SettingsSaveBar } from './SettingsSaveBar';
import type { SettingsForm } from './useSettingsForm';

interface Props {
  form: SettingsForm;
  board: ReturnType<typeof useAsync<SplitBoardDto>>;
  decision: ReturnType<typeof useSplitDecision>;
  /** one counter for what the candle job and the split calendar show */
  refresh: number;
  onDecided: () => void;
}

export function MarketSection({ form, board, decision, refresh, onDecided }: Props) {
  const t = useT();
  return (
    <div>
      {board.error !== undefined && <ErrorNote message={board.error} />}
      {/* A board whose last read failed is not shown: its buttons would act on a list that may be out of date. */}
      {board.error === undefined && board.data !== undefined && (
        <>
          <SplitDecisionNote decided={decision.decided} error={decision.error} />
          {board.data.refusal != null && <SplitCalendarRefusal key={board.data.refusal.token} refusal={board.data.refusal} onChanged={onDecided} />}
          <SplitDecisions decisions={board.data.decisions} busy={decision.busy} decide={decision.decide} onChanged={onDecided} />
          <SplitCalendarTable board={board.data} busy={decision.busy} decide={decision.decide} />
        </>
      )}
      {/* only the extra tickers need the saved settings: the rest of the section does not wait for them */}
      <SettingsRead form={form}>
        <form
          noValidate
          className="mb-6 max-w-lg space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.save('tickers');
          }}
        >
          <Field label={t('settings.barTickers')} hint={t('settings.barTickersHint')}>
            <Textarea className="w-full" data-testid="barTickers" rows={2} value={form.values.barTickers} onChange={(e) => form.set('barTickers', e.target.value)} placeholder="TQQQ, SOXL" autoComplete="off" />
          </Field>
          <SettingsSaveBar form={form} group="tickers" />
        </form>
      </SettingsRead>
      <PriceBarsStatus refresh={refresh} />
    </div>
  );
}
