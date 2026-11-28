// The ONLY module that imports ts-fsrs. It maps between the app's card shape (epoch ms, optional
// lastReviewAt, no scheduleStatus) and ts-fsrs v6 DefaultScheduler (Date, nullable lastReviewAt).
// Model: FSRS-7, the ts-fsrs v6 default (SPEC §5 "FSRS alignment").
import type { Grade } from '../card.ts';
import { CardState } from '../card.ts';
import { err, ok, type Result } from '../result.ts';
import {
  validateSchedulerSettings,
  type SchedulableCard,
  type Scheduler,
  type SchedulerError,
  type SchedulerFactory,
  type SchedulerSettings,
} from '../scheduler.ts';

type TsFsrs = typeof import('ts-fsrs');
// Type-only imports are erased at build time, so the library stays in its lazy chunk.
type TsFsrsScheduler = import('ts-fsrs').DefaultScheduler<'FSRS-7'>;
type TsFsrsCardInput = import('ts-fsrs').DefaultSchedulerCardInput<'FSRS-7'>;

/** Loads the library. Dynamic import keeps it in a lazy chunk; injectable so tests can make it fail. */
export type TsFsrsLoader = () => Promise<Pick<TsFsrs, 'DefaultScheduler'>>;

const loadTsFsrs: TsFsrsLoader = () => import('ts-fsrs');

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function scheduleStatus(state: CardState): 'new' | 'learning' | 'review' {
  if (state === CardState.New) return 'new';
  return state === CardState.Review ? 'review' : 'learning';
}

function toLibraryCard(card: SchedulableCard): TsFsrsCardInput {
  return {
    cardId: card.id, // ts-fsrs seeds interval fuzzing with it, so each card spreads differently.
    dueAt: new Date(card.dueAt),
    lastReviewAt: card.lastReviewAt === undefined ? null : new Date(card.lastReviewAt),
    stability: card.stability,
    stabilityFast: card.stabilityFast,
    difficulty: card.difficulty,
    scheduledDays: card.scheduledDays,
    learningStep: card.learningStep,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    scheduleStatus: scheduleStatus(card.state),
  };
}

function fromLibraryCard(
  id: string,
  card: {
    readonly dueAt: Date;
    readonly lastReviewAt: Date | null;
    readonly stability: number;
    readonly stabilityFast?: number;
    readonly difficulty: number;
    readonly scheduledDays: number;
    readonly learningStep: number;
    readonly reps: number;
    readonly lapses: number;
    readonly state: CardState;
  },
): SchedulableCard {
  const base = {
    id,
    dueAt: card.dueAt.getTime(),
    stability: card.stability,
    stabilityFast: card.stabilityFast ?? 0,
    difficulty: card.difficulty,
    scheduledDays: card.scheduledDays,
    learningStep: card.learningStep,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
  };
  return card.lastReviewAt === null ? base : { ...base, lastReviewAt: card.lastReviewAt.getTime() };
}

function adapt(library: TsFsrsScheduler): Scheduler {
  return {
    review(card, grade: Grade, now): Result<SchedulableCard, SchedulerError> {
      try {
        const result = library.review({ card: toLibraryCard(card), grade, now: new Date(now) });
        return ok(fromLibraryCard(card.id, result.card));
      } catch (e) {
        return err({ kind: 'invalid-card', message: message(e) });
      }
    },
  };
}

/** Builds the FSRS-7 scheduler. Never throws: load/initialisation failures come back as errors. */
export function createTsFsrsSchedulerFactory(load: TsFsrsLoader = loadTsFsrs): SchedulerFactory {
  return async (settings: SchedulerSettings) => {
    const valid = validateSchedulerSettings(settings);
    if (!valid.ok) return valid;
    try {
      const { DefaultScheduler } = await load();
      const library = await DefaultScheduler({
        version: 'FSRS-7',
        desiredRetention: settings.desiredRetention,
        enableFuzz: settings.enableFuzz,
        // FSRS-7 defaults this to true, which lets Good graduate a NEW card straight to Review
        // (~5 days) and skip the learning steps (1m, 10m). New hanzi should be seen again the
        // same session, so steps win; Easy still graduates directly.
        allowModelOverride: false,
      });
      return ok(adapt(library));
    } catch (e) {
      return err({ kind: 'unavailable', message: message(e) });
    }
  };
}
