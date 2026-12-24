import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { Clock } from './domain/clock.ts';
import type { Random } from './domain/practice.ts';
import type { SchedulerFactory } from './domain/scheduler.ts';
import type { Repositories } from './db/repositories/index.ts';
import type { ShareFile } from './features/backup/BackupPanel.tsx';
import { HomeScreen, type HomeTarget } from './features/home/HomeScreen.tsx';
import {
  createAutoSync,
  type AutoSyncReason,
  type AutoSyncStatus,
} from './features/sync/autoSync.ts';
import { describeAutoSyncStatus } from './features/sync/messages.ts';
import { createSaveBarrier } from './features/review/saveBarrier.ts';
import { SaveGate } from './features/review/SaveGate.tsx';
import { requestPersistentStorage } from './platform/storage.ts';
import { prefetchStrokeData } from './platform/strokeData.ts';
import type { SyncConnection } from './platform/supabaseSync.ts';
import { readSyncConfig, type SyncConfig } from './platform/syncConfig.ts';
import { systemClock, systemTimeZone } from './platform/system.ts';
import { watchForAppUpdates } from './platform/updates.ts';
import { getRepositories } from './services.ts';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';
import { useScreenHistory } from './ui/useScreenHistory.ts';

// Lazy chunks: the importer carries pinyin-pro, review carries the scheduler adapter; none of the
// screens below is needed to show the home screen.
const ImportScreen = lazy(() => import('./features/import/ImportScreen.tsx'));
const ReviewScreen = lazy(() => import('./features/review/ReviewScreen.tsx'));
const RestoreScreen = lazy(() => import('./features/backup/RestoreScreen.tsx'));
const BackupScreen = lazy(() => import('./features/backup/BackupScreen.tsx'));
const MergeScreen = lazy(() => import('./features/backup/MergeScreen.tsx'));
const PracticeScreen = lazy(() => import('./features/practice/PracticeScreen.tsx'));
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen.tsx'));
const LicensesScreen = lazy(() => import('./features/licenses/LicensesScreen.tsx'));
const WordsScreen = lazy(() => import('./features/words/WordsScreen.tsx'));
const StatsScreen = lazy(() => import('./features/stats/StatsScreen.tsx'));
// Carries pinyin-pro (shared chunk with the importer) for the pinyin above the exercises.
const ExercisesScreen = lazy(() => import('./features/exercises/ExercisesScreen.tsx'));
// Cloud sync; supabase-js is loaded only when the screen first connects (connectToSupabase).
const SyncScreen = lazy(() => import('./features/sync/SyncScreen.tsx'));

/** Opens the Supabase connection; its module (and supabase-js) is a separate lazy chunk. */
async function connectToSupabase(config: SyncConfig): Promise<SyncConnection> {
  const { createSupabaseSync } = await import('./platform/supabaseSync.ts');
  return createSupabaseSync(config);
}

/** Home's targets, plus restore/merge (opened from Backup) and licences (from Settings). */
type Screen = 'home' | HomeTarget | 'restore' | 'merge' | 'licenses';

// Full height minus the safe-area padding on <body> (index.css), so the bottom buttons stay in
// thumb reach without scrolling on iPhone. box-sizing is border-box, so p-4 is included.
const SCREEN =
  'mx-auto flex w-full flex-col p-4 min-h-[calc(100dvh_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom))]';

// iPhone-sized column everywhere; desktop gets more room for menus and lists. Review and practice
// stay narrow: the writing canvas is square, so a wider column would push the grades off screen.
const STUDY = 'max-w-md';
const MENU = 'max-w-md md:max-w-xl';
const LIST = 'max-w-md md:max-w-3xl';
const WIDTH: Record<Screen, string> = {
  home: MENU,
  review: STUDY,
  practice: STUDY,
  exercises: MENU,
  import: 'max-w-3xl',
  words: LIST,
  stats: LIST,
  backup: MENU,
  restore: MENU,
  merge: MENU,
  sync: MENU,
  settings: MENU,
  licenses: LIST,
};

interface AppProps {
  /** Everything below is injectable for tests; real implementations by default. */
  readonly repos?: Repositories;
  readonly clock?: Clock;
  readonly timeZone?: string;
  readonly share?: ShareFile;
  readonly schedulerFactory?: SchedulerFactory;
  readonly persistStorage?: () => Promise<boolean>;
  readonly random?: Random;
  /** Review screen timings (undo window, double-tap guard); tests shorten them. */
  readonly reviewTimings?: { readonly undoWindowMs?: number; readonly tapGuardMs?: number };
  /** Reads the licences text; the precached THIRD_PARTY_LICENSES.txt by default. */
  readonly loadLicenses?: () => Promise<string>;
  /** Reports a new app version taking over (service worker); returns a stop function. */
  readonly watchUpdates?: (onUpdate: () => void) => () => void;
  /** Loads the page again, into the new version. */
  readonly reload?: () => void;
  /** Cloud sync settings; from the build's VITE_SUPABASE_* variables by default (none: no sync). */
  readonly syncConfig?: SyncConfig | undefined;
  /** Opens the sync connection; Supabase by default. */
  readonly connectSync?: (config: SyncConfig) => Promise<SyncConnection>;
  /** Warms the stroke-data cache at startup; the self-hosted files by default. */
  readonly prefetchStrokes?: (characters: readonly string[]) => Promise<void>;
}

const BUILD_SYNC_CONFIG = readSyncConfig();

/** Opens the connection on first use and reuses it; a failed open is tried again next time. */
function cachedConnection(open: () => Promise<SyncConnection>): () => Promise<SyncConnection> {
  let opening: Promise<SyncConnection> | undefined;
  return () => {
    if (!opening) {
      const attempt = open();
      opening = attempt;
      attempt.catch(() => {
        if (opening === attempt) opening = undefined;
      });
    }
    return opening;
  };
}

const reloadPage = () => {
  window.location.reload();
};

/**
 * Startup work before the home screen computes what is due: create cards for words that have
 * none (idempotent; covers data from before M4 and any interrupted import) and ask for persistent
 * storage (best effort, not awaited). Then, not awaited either: request the stroke data of every
 * character of the user's words, so the service worker caches it and the stroke-order hint works
 * offline (already cached files cost no network).
 */
async function startUp(
  repos: Repositories,
  persistStorage: () => Promise<boolean>,
  prefetchStrokes: (characters: readonly string[]) => Promise<void>,
) {
  void persistStorage();
  try {
    await repos.cards.generateMissing();
  } catch {
    // The queue still works with the cards that exist; the next start tries again.
  }
  void repos.characters
    .list()
    .then((characters) => prefetchStrokes(characters.map((c) => c.hanzi)))
    .catch(() => {
      // Best effort: the hint loads (and caches) a character when it is opened.
    });
}

export function App({
  repos: injectedRepos,
  clock = systemClock,
  timeZone: injectedTimeZone,
  share,
  schedulerFactory,
  persistStorage = requestPersistentStorage,
  random,
  reviewTimings,
  loadLicenses,
  watchUpdates = watchForAppUpdates,
  reload = reloadPage,
  syncConfig = BUILD_SYNC_CONFIG,
  connectSync = connectToSupabase,
  prefetchStrokes = prefetchStrokeData,
}: AppProps) {
  const repos = injectedRepos ?? getRepositories();
  const timeZone = injectedTimeZone ?? systemTimeZone();
  /** Backed by the browser history, so back and swipe-back return to home, not leave the app. */
  const { screen, navigate, back, previous } = useScreenHistory<Screen>('home');
  /**
   * The review screen's pending-rating save, which can outlive the screen (unmount, pagehide).
   * Every other screen waits for it (SaveGate) before reading or replacing data.
   */
  const [saveBarrier] = useState(createSaveBarrier);
  const [ready, setReady] = useState(false);
  /** One connection per app (one auth client), opened when sync first needs it. */
  const connect = useMemo(
    () =>
      syncConfig
        ? cachedConnection(() => connectSync(syncConfig))
        : () => Promise.reject(new Error('Sync is not configured')),
    [syncConfig, connectSync],
  );
  /** A new version took over: this page runs old code whose lazy chunks may be gone. */
  const [updateReady, setUpdateReady] = useState(false);
  const goHome = () => {
    navigate('home');
  };

  useEffect(() => {
    let active = true;
    void startUp(repos, persistStorage, prefetchStrokes).then(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [repos, persistStorage, prefetchStrokes]);

  useEffect(
    () =>
      watchUpdates(() => {
        setUpdateReady(true);
      }),
    [watchUpdates],
  );

  // Reload into the new version on the home screen only, once the last rating is saved: never in
  // the middle of a review, an import or a restore. A failed save keeps its alert on screen; the
  // reload then waits for the next visit to home.
  useEffect(() => {
    if (!updateReady || screen !== 'home') return;
    let active = true;
    void saveBarrier.settled().then((outcome) => {
      if (active && outcome !== 'failed') reload();
    });
    return () => {
      active = false;
    };
  }, [updateReady, screen, saveBarrier, reload]);

  // Automatic sync (SPEC §5 "Cloud sync"): on start, back from the background, after a review and
  // after the Sync screen. Runs on the home screen only, once the last rating is saved, so it never
  // replaces data under a review, an import or a restore.
  const autoSync = useMemo(
    () => (syncConfig ? createAutoSync({ local: repos.backup, connect, clock }) : undefined),
    [syncConfig, repos, connect, clock],
  );
  const [syncStatus, setSyncStatus] = useState<AutoSyncStatus>({ kind: 'idle' });
  const [syncRequest, setSyncRequest] = useState<{ readonly reason: AutoSyncReason } | undefined>({
    reason: 'start',
  });
  /** Bumped when a sync changed the data on the home screen, so home reloads it. */
  const [homeVersion, setHomeVersion] = useState(0);
  const previousScreen = useRef<Screen>(screen);

  useEffect(() => {
    const from = previousScreen.current;
    previousScreen.current = screen;
    if (!autoSync || screen !== 'home' || from === 'home') return;
    if (from === 'review' || from === 'sync') setSyncRequest({ reason: 'review-done' });
  }, [autoSync, screen]);

  useEffect(() => {
    if (!autoSync) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setSyncRequest({ reason: 'foreground' });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [autoSync]);

  useEffect(() => {
    if (!autoSync || !ready || screen !== 'home' || !syncRequest) return;
    let active = true;
    void saveBarrier.settled().then((outcome) => {
      if (!active || outcome === 'failed') return;
      setSyncRequest(undefined);
      void autoSync
        .run(syncRequest.reason, () => {
          setSyncStatus({ kind: 'syncing' });
        })
        .then((status) => {
          if (!status) return;
          setSyncStatus(status);
          if (status.kind === 'synced' && status.changed) setHomeVersion((v) => v + 1);
        });
    });
    return () => {
      active = false;
    };
  }, [autoSync, ready, screen, syncRequest, saveBarrier]);

  if (!ready) {
    return (
      <main className={`${SCREEN} max-w-md items-center justify-center`}>
        <p role="status">Loading…</p>
      </main>
    );
  }

  if (screen === 'home') {
    return (
      <main className={`${SCREEN} ${WIDTH.home}`}>
        <ErrorBoundary key="home" onHome={goHome} onReload={reload}>
          <SaveGate key="home" barrier={saveBarrier}>
            <HomeScreen
              key={homeVersion}
              repos={repos}
              clock={clock}
              timeZone={timeZone}
              onNavigate={navigate}
              syncEnabled={syncConfig !== undefined}
              syncStatus={describeAutoSyncStatus(syncStatus, timeZone)}
              syncAttention={syncStatus.kind === 'attention'}
            />
          </SaveGate>
        </ErrorBoundary>
      </main>
    );
  }

  return (
    <main className={`${SCREEN} ${WIDTH[screen]}`}>
      <ErrorBoundary key={screen} onHome={goHome} onReload={reload}>
        <Suspense fallback={<p role="status">Loading…</p>}>
          {screen === 'review' ? (
            <ReviewScreen
              review={repos.review}
              clock={clock}
              timeZone={timeZone}
              onHome={goHome}
              schedulerFactory={schedulerFactory}
              saveBarrier={saveBarrier}
              undoWindowMs={reviewTimings?.undoWindowMs}
              tapGuardMs={reviewTimings?.tapGuardMs}
            />
          ) : (
            <SaveGate key={screen} barrier={saveBarrier}>
              {screen === 'import' && <ImportScreen repos={repos} onClose={goHome} />}
              {screen === 'backup' && (
                <BackupScreen
                  backup={repos.backup}
                  clock={clock}
                  timeZone={timeZone}
                  onClose={goHome}
                  onRestore={() => {
                    navigate('restore');
                  }}
                  onMerge={() => {
                    navigate('merge');
                  }}
                  share={share}
                />
              )}
              {screen === 'restore' && (
                <RestoreScreen backup={repos.backup} timeZone={timeZone} onClose={goHome} />
              )}
              {screen === 'merge' && (
                <MergeScreen
                  backup={repos.backup}
                  timeZone={timeZone}
                  onClose={goHome}
                  share={share}
                />
              )}
              {screen === 'sync' && (
                <SyncScreen
                  backup={repos.backup}
                  connect={connect}
                  timeZone={timeZone}
                  onClose={goHome}
                />
              )}
              {screen === 'words' && (
                <WordsScreen
                  repos={repos}
                  onClose={back}
                  backLabel={previous === 'home' ? 'Home' : 'Back'}
                />
              )}
              {screen === 'stats' && (
                <StatsScreen stats={repos.stats} timeZone={timeZone} onClose={goHome} />
              )}
              {screen === 'settings' && (
                <SettingsScreen
                  settings={repos.settings}
                  demo={repos}
                  onOpenWords={() => {
                    navigate('words');
                  }}
                  onClose={goHome}
                  onOpenLicenses={() => {
                    navigate('licenses');
                  }}
                />
              )}
              {screen === 'licenses' && <LicensesScreen onBack={back} loadText={loadLicenses} />}
              {screen === 'practice' && (
                <PracticeScreen practice={repos.practice} onHome={goHome} random={random} />
              )}
              {screen === 'exercises' && <ExercisesScreen onHome={goHome} random={random} />}
            </SaveGate>
          )}
        </Suspense>
      </ErrorBoundary>
    </main>
  );
}
