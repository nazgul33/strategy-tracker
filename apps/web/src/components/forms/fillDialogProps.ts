import type { FillDto, HeldBucketDto } from '../../api.types';

export interface FillDialogProps {
  runId: number;
  costPpm?: number;
  /** When present the dialog edits this fill instead of adding a new one. */
  fill?: FillDto;
  /** Show the Delete step (fill is the bucket's last one). */
  deletable?: boolean;
  /** Fill lives in a closed bucket: edits re-book cash on a settled bucket. */
  bucketClosed?: boolean;
  initialSide?: 'buy' | 'sell';
  /** Add mode only: the run's held buckets a sell can be booked to. */
  heldBuckets?: HeldBucketDto[];
  /** Add mode only: the held buckets a buy can be added to (not force-sell). */
  mergeableBuckets?: HeldBucketDto[];
  /** Add mode only: the indexes of the empty buckets a buy can start. */
  emptyBuckets?: number[];
  /** Add mode only: the server's New York date, the default for a new fill. */
  today?: string;
  onClose: () => void;
  onSaved: () => void;
  /** Add mode only: the server refused the buy's bucket as changed (409 `bucket-changed`); the host re-reads the run so the buckets offered are current. */
  onStale?: () => void;
}
