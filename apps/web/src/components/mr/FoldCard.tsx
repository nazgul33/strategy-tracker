// A card whose title folds it; the choice is this browser's, shared by every mean-reversion run.
import { useState, type ReactNode } from 'react';

import { Card, SectionTitle } from '../ui';

export const MR_FOLD_KEY = 'st-mr-fold'; // localStorage: JSON { chart?: boolean; buckets?: boolean }, true = folded

type Folds = { chart?: unknown; buckets?: unknown };

// localStorage may be missing, refused or full, and hold anything: none of that may reach the page.
function readFolds(): Folds {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(MR_FOLD_KEY) ?? '{}');
    return typeof stored === 'object' && stored !== null ? stored : {};
  } catch {
    return {};
  }
}

function storeFold(id: keyof Folds, folded: boolean): void {
  try {
    localStorage.setItem(MR_FOLD_KEY, JSON.stringify({ ...readFolds(), [id]: folded }));
  } catch {
    // The card still folds; it is only not remembered.
  }
}

/** A Card whose title is a button (`aria-expanded`, `data-testid={`mrFold-${id}`}`). Folded, its children stay mounted and are `hidden`. */
export function MrFoldCard({ id, title, children }: { id: 'chart' | 'buckets'; title: string; children: ReactNode }) {
  const [folded, setFolded] = useState(() => readFolds()[id] === true);
  const toggle = () => {
    setFolded(!folded);
    storeFold(id, !folded);
  };

  return (
    <Card className={folded ? '[&>h2]:mb-0' : ''}>
      <SectionTitle>
        <button
          type="button"
          data-testid={`mrFold-${id}`}
          aria-expanded={!folded}
          onClick={toggle}
          className="-my-1 block w-full py-1 text-left uppercase tracking-wide"
        >
          <span aria-hidden="true" className="mr-1.5">
            {folded ? '▸' : '▾'}
          </span>
          {title}
        </button>
      </SectionTitle>
      <div hidden={folded}>{children}</div>
    </Card>
  );
}
