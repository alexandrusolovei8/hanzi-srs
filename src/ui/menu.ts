/**
 * A row of the home menu: full width, ≥ 56 px, ruled like an exercise-book line (the list gets the
 * `ruled` class from index.css). Text on the left, a status or a chevron on the right.
 */
export const MENU_ROW =
  'flex min-h-14 w-full touch-manipulation items-center justify-between gap-3 px-1 text-left text-lg font-semibold active:bg-paper-raised';

/** A menu row whose status needs the user (overdue backup, sync problem). */
export const MENU_ROW_ATTENTION = 'text-ochre';

/** The small status text on the right of a menu row (colour from the row when it needs the user). */
export function menuStatus(attention: boolean): string {
  return `text-right text-sm font-normal ${attention ? '' : 'text-ink-soft'}`;
}
