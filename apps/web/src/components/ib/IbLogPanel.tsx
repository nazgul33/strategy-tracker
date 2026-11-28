// Placeholder: the panel arrives with the next task. The props are the ones every IB run panel takes.
export interface IbLogPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

export function IbLogPanel(_props: IbLogPanelProps) {
  return <div data-testid="ibLogPanel" />;
}
