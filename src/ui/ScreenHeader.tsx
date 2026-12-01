import type { ReactNode, Ref } from 'react';

interface Props {
  readonly title: string;
  readonly titleId: string;
  /** Leaves the screen (back to home). */
  readonly onBack: () => void;
  readonly backLabel?: string;
  /** The back button, e.g. to give it the focus back after a dialog closes. */
  readonly backRef?: Ref<HTMLButtonElement>;
  /** Right-hand content, e.g. a progress counter. */
  readonly children?: ReactNode;
}

/** Top bar of a sub-screen: a large back target on the left (thumb reach on iPhone) and the title. */
export function ScreenHeader({
  title,
  titleId,
  onBack,
  backLabel = 'Home',
  backRef,
  children,
}: Props) {
  return (
    <header className="flex items-center gap-2">
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        className="-ml-2 min-h-11 min-w-11 touch-manipulation rounded-lg px-2 font-medium text-red-700 active:bg-neutral-200 dark:text-red-400 dark:active:bg-neutral-800"
      >
        ‹ {backLabel}
      </button>
      <h1 id={titleId} className="flex-1 truncate text-xl font-bold">
        {title}
      </h1>
      {children}
    </header>
  );
}
