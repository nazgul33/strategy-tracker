import type { ReactNode } from 'react';
import { ErrorNote, Spinner } from '../ui';
import type { SettingsForm } from './useSettingsForm';

/** What needs the saved settings: the spinner while the first read runs, the error when the last read failed, else its children. */
export function SettingsRead({ form, children }: { form: SettingsForm; children: ReactNode }) {
  if (form.loading && !form.data) return <Spinner />;
  if (form.error) return <ErrorNote message={form.error} />;
  return <>{children}</>;
}
