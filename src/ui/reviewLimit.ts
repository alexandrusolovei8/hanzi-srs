/** SPEC §5 "Settings": shown on home and in the review done state when the limit holds cards back. */
export function reviewLimitMessage(limit: number): string {
  return `Daily review limit reached (${String(limit)}). Change it in Settings`;
}
