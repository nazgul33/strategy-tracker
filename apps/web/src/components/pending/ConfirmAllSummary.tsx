// What Confirm all did, as the strategies share it: how many rows were booked, each refused row with its reason, and the strategy's
// own lines (the kinds of row it left) as `children`. The strategy words every line; test ids start with `testIdPrefix`.
import type { ReactNode } from 'react';

export interface ConfirmAllSummaryProps {
  /** `vrConfirmAll` or `ibConfirmAll`: the ids are `{prefix}Summary`, `{prefix}Booked` and `{prefix}Refused`. */
  testIdPrefix: string;
  booked: string;
  /** The heading of the refused list; a strategy that refuses the whole press (VR) has none. */
  refusedHead?: string;
  refused?: { id: number; text: string }[];
  children?: ReactNode;
}

export function ConfirmAllSummary({ testIdPrefix, booked, refusedHead = '', refused = [], children }: ConfirmAllSummaryProps) {
  return (
    <div role="status" data-testid={`${testIdPrefix}Summary`} className="mb-3 rounded-md bg-muted px-2 py-1.5 text-sm">
      <p data-testid={`${testIdPrefix}Booked`}>{booked}</p>
      {refused.length > 0 && (
        <>
          <p>{refusedHead}</p>
          <ul data-testid={`${testIdPrefix}Refused`}>
            {refused.map((r) => (
              <li key={r.id}>{r.text}</li>
            ))}
          </ul>
        </>
      )}
      {children}
    </div>
  );
}
