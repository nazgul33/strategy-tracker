// IB run page. The detail view arrives with the next task; until then the route shows a spinner.
import { Spinner } from '../components/ui';

export function IbRunPage({ id }: { id: number }) {
  return (
    <div data-testid="ib-run-page" data-run-id={id}>
      <Spinner />
    </div>
  );
}
