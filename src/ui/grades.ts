import { Grade } from '../domain/card.ts';

/** The four self-assessment buttons, in order, shared by review and free practice. */
export const GRADES = [
  { grade: Grade.Again, label: 'Again', className: 'bg-red-700' },
  { grade: Grade.Hard, label: 'Hard', className: 'bg-amber-700' },
  { grade: Grade.Good, label: 'Good', className: 'bg-green-700' },
  { grade: Grade.Easy, label: 'Easy', className: 'bg-sky-700' },
] as const;

export const GRADE_LABEL: Record<Grade, string> = {
  [Grade.Again]: 'Again',
  [Grade.Hard]: 'Hard',
  [Grade.Good]: 'Good',
  [Grade.Easy]: 'Easy',
};

/** Primary bottom button (≥ 56 px, thumb reach on iPhone). Add a background colour. */
export const BIG_BUTTON =
  'min-h-14 w-full touch-manipulation rounded-xl px-2 text-lg font-semibold text-white disabled:opacity-50';
