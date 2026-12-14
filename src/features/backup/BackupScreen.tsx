import { useId } from 'react';
import type { Clock } from '../../domain/clock.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { BackupPanel, type ShareFile } from './BackupPanel.tsx';

export interface BackupScreenProps {
  readonly backup: Repositories['backup'];
  readonly clock: Clock;
  readonly timeZone: string;
  readonly onClose: () => void;
  readonly onRestore: () => void;
  readonly onMerge: () => void;
  readonly share?: ShareFile | undefined;
}

/** Export, restore and merge, opened from the compact "Backup" button on home. */
export default function BackupScreen({ onClose, ...panel }: BackupScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Backup" titleId={titleId} onBack={onClose} />
      <BackupPanel {...panel} />
    </section>
  );
}
