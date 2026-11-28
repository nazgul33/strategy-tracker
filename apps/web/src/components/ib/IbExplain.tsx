// The explanation of a day's orders: one line per engine step, worded from the catalog in the viewer's language.
import type { IbExplainStep } from '../../api.ib.types';
import { useT } from '../../i18n';
import { explainParams } from './explainText';

export function IbExplain({ steps }: { steps: IbExplainStep[] }) {
  const t = useT();
  return (
    <ol data-testid="ibExplain" className="list-decimal space-y-1 pl-5 text-sm">
      {steps.map((step, i) => (
        <li key={i}>{t(`ib.explain.${step.code}`, explainParams(t, step))}</li>
      ))}
    </ol>
  );
}
