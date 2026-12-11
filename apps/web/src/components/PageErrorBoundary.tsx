// Catches a render error in the page under the menu, so one broken page does not blank the whole app. It shows a worded card
// with a "Reload page" action; the menu (outside the boundary) stays. It lets go when `resetOn` changes (the route).
import { Component } from 'react';
import type { ReactNode } from 'react';

import { useT } from '../i18n';
import { Button, Card } from './ui';

function PageErrorCard({ reload }: { reload: () => void }) {
  const t = useT();
  return (
    <Card className="space-y-3">
      <div role="alert" data-testid="pageError" className="space-y-1">
        <h2 className="text-base font-semibold">{t('pageError.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('pageError.text')}</p>
      </div>
      <Button onClick={reload}>{t('pageError.reload')}</Button>
    </Card>
  );
}

interface Props {
  children: ReactNode;
  /** a new value (the route) clears a caught error */
  resetOn: unknown;
  reload?: () => void;
}

export class PageErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error('page render failed:', error);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.failed && prev.resetOn !== this.props.resetOn) this.setState({ failed: false });
  }

  render(): ReactNode {
    return this.state.failed ? <PageErrorCard reload={this.props.reload ?? (() => window.location.reload())} /> : this.props.children;
  }
}
