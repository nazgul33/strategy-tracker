// Placeholder: the panel arrives with the next task. The props are the ones every IB run panel takes.
export interface IbCyclesPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

export function IbCyclesPanel(_props: IbCyclesPanelProps) {
  return <div data-testid="ibCyclesPanel" />;
}
