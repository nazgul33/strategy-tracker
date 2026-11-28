// Placeholder: the panel arrives with the next task. The props are the ones every IB run panel takes.
export interface IbFillsPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

export function IbFillsPanel(_props: IbFillsPanelProps) {
  return <div data-testid="ibFillsPanel" />;
}
