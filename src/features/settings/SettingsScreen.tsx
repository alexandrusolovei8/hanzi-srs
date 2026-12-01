// Settings screen (SPEC §5 "Settings"). M4b SKELETON: only the header and Back; the form, the
// validation messages and the device-local note come with the implementation (TODO(M4b)).
import { useId } from 'react';
import type { Repositories } from '../../db/repositories/index.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';

export interface SettingsScreenProps {
  readonly settings: Repositories['settings'];
  /** Back to home; home reloads its counts, so new settings apply at once. */
  readonly onClose: () => void;
}

export default function SettingsScreen({ onClose }: SettingsScreenProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Settings" titleId={titleId} onBack={onClose} />
    </section>
  );
}
