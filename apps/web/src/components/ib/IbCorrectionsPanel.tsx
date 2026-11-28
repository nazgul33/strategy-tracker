// Placeholder: the panel arrives with the next task. The props are the ones every IB run panel takes.
export interface IbCorrectionsPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

export function IbCorrectionsPanel(_props: IbCorrectionsPanelProps) {
  return <div data-testid="ibCorrectionsPanel" />;
}
