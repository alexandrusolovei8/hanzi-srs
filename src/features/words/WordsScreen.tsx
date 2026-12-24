import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import type { Deck } from '../../domain/deck.ts';
import type { Word } from '../../domain/word.ts';
import { matchesWord } from '../../domain/wordSearch.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { describeWordError, saveWord, type WordsRepos } from './saveWord.ts';

export interface WordsScreenProps {
  readonly repos: WordsRepos;
  readonly onClose: () => void;
  /** "Home", or "Back" when opened from Settings. */
  readonly backLabel?: string | undefined;
}

interface Data {
  readonly decks: readonly Deck[];
  readonly words: readonly Word[];
}

const ALL = '';
/** Rows drawn at once: a phone stays quick with thousands of words. */
const PAGE = 50;
const LOAD_FAILED = 'Your words could not be read from this device.';
const WRITE_FAILED = 'The change could not be saved on this device. Try again.';

const SECONDARY =
  'min-h-11 touch-manipulation rounded-lg border border-grid-strong px-3 font-semibold disabled:opacity-50';
const DANGER =
  'min-h-11 touch-manipulation rounded-lg border border-pen px-3 font-semibold text-pen disabled:opacity-50';
const FIELD = 'min-h-11 rounded-lg border border-grid-strong bg-paper-raised px-3 text-base';

const count = (n: number) => (n === 1 ? '1 word' : `${String(n)} words`);

/**
 * Browse and search the words of each deck, correct them, and delete words or whole decks. Deleted
 * rows are kept (soft delete), so backups and merges stay consistent.
 */
export default function WordsScreen({ repos, onClose, backLabel }: WordsScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [data, setData] = useState<Data>();
  const [loadFailed, setLoadFailed] = useState(false);
  /** Bumped to read the words again (after a change, or "Try again"). */
  const [version, setVersion] = useState(0);
  const [deckId, setDeckId] = useState(ALL);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<string>();
  const [confirmingDeck, setConfirmingDeck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    repos.decks
      .list()
      .then(async (decks) => {
        const perDeck = await Promise.all(decks.map((d) => repos.words.listByDeck(d.id)));
        return { decks, words: perDeck.flat() };
      })
      .then(
        (next) => {
          if (!active) return;
          setData(next);
          setLoadFailed(false);
        },
        () => {
          if (active) setLoadFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [repos, version]);

  /** Runs a change, then reads the words again. Resolves to whether it succeeded. */
  async function change(action: () => Promise<string | undefined>, done: string) {
    setBusy(true);
    setError(undefined);
    setStatus('');
    let refused: string | undefined;
    try {
      refused = await action();
    } catch {
      refused = WRITE_FAILED;
    }
    setBusy(false);
    setVersion((n) => n + 1);
    if (refused === undefined) setStatus(done);
    else setError(refused);
    return refused === undefined;
  }

  const deck = data?.decks.find((d) => d.id === deckId);
  const inDeck = data?.words.filter((w) => !deck || w.deckId === deck.id) ?? [];
  const matching = inDeck.filter((w) => matchesWord(w, query));
  const deckName = new Map(data?.decks.map((d) => [d.id, d.name]));

  async function deleteDeck(target: Deck) {
    const deleted = await change(async () => {
      const result = await repos.decks.softDelete(target.id);
      if (!result.ok) return describeWordError(result.error);
      await repos.characters.rebuild();
      return undefined;
    }, `Deck "${target.name}" deleted.`);
    setConfirmingDeck(false);
    if (deleted) setDeckId(ALL);
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader
        title="Words & decks"
        titleId={titleId}
        onBack={onClose}
        backLabel={backLabel ?? 'Home'}
      />

      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {error !== undefined && (
        <p role="alert" className="rounded-lg border-2 border-pen bg-pen-soft p-3">
          {error}
        </p>
      )}
      {loadFailed && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p>{LOAD_FAILED}</p>
          <button
            type="button"
            onClick={() => {
              setVersion((n) => n + 1);
            }}
            className={SECONDARY}
          >
            Try again
          </button>
        </div>
      )}
      {!data && !loadFailed && <p role="status">Loading words…</p>}

      {data && data.decks.length === 0 && (
        <p className="text-ink-soft">No decks yet. Import a CSV file or load the demo deck.</p>
      )}

      {data && data.decks.length > 0 && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Deck</span>
              <select
                value={deck?.id ?? ALL}
                onChange={(e) => {
                  setDeckId(e.target.value);
                  setShown(PAGE);
                  setConfirmingDeck(false);
                }}
                className={FIELD}
              >
                <option value={ALL}>All decks</option>
                {data.decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Search</span>
              <input
                type="search"
                value={query}
                placeholder="Hanzi, pinyin or meaning"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShown(PAGE);
                }}
                className={FIELD}
              />
            </label>
          </div>
          <p role="status" className="text-sm text-ink-soft">
            {query.trim() === ''
              ? count(inDeck.length)
              : `${String(matching.length)} of ${count(inDeck.length)} match`}
          </p>

          <ul aria-label="Words" className="ruled border-y border-grid">
            {matching.slice(0, shown).map((word) => (
              <li key={word.id}>
                {editing === word.id ? (
                  <EditWord
                    word={word}
                    busy={busy}
                    onCancel={() => {
                      setEditing(undefined);
                      setError(undefined);
                    }}
                    onSave={async (changes) => {
                      const saved = await change(async () => {
                        const result = await saveWord(repos, word.id, changes);
                        return result.ok ? undefined : describeWordError(result.error);
                      }, 'Word saved.');
                      if (saved) setEditing(undefined);
                    }}
                    onDelete={async () => {
                      const deleted = await change(async () => {
                        const result = await repos.words.softDelete(word.id);
                        if (!result.ok) return describeWordError(result.error);
                        await repos.characters.rebuild();
                        return undefined;
                      }, `${word.hanzi} deleted.`);
                      if (deleted) setEditing(undefined);
                    }}
                  />
                ) : (
                  <div className="flex items-center gap-3 py-2">
                    <span lang="zh-Hans" className="shrink-0 text-3xl">
                      {word.hanzi}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span lang="zh-Latn-pinyin" className="truncate font-semibold">
                        {word.pinyin}
                      </span>
                      <span className="truncate text-ink-soft">{word.meaning}</span>
                      {!deck && (
                        <span className="truncate text-xs text-ink-soft">
                          {deckName.get(word.deckId)}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      aria-label={`Edit ${word.hanzi}`}
                      onClick={() => {
                        setEditing(word.id);
                        setError(undefined);
                      }}
                      className={SECONDARY}
                    >
                      Edit
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {matching.length > shown && (
            <button
              type="button"
              onClick={() => {
                setShown((n) => n + PAGE);
              }}
              className={SECONDARY}
            >
              Show more ({matching.length - shown} left)
            </button>
          )}

          {deck &&
            (confirmingDeck ? (
              <Confirm
                question={`Delete the deck "${deck.name}" and its ${count(inDeck.length)}?`}
                confirmLabel="Delete deck"
                busy={busy}
                onKeep={() => {
                  setConfirmingDeck(false);
                }}
                onConfirm={() => void deleteDeck(deck)}
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmingDeck(true);
                }}
                className={`${DANGER} self-start`}
              >
                Delete this deck…
              </button>
            ))}
        </>
      )}
    </section>
  );
}

/** An in-place question; the safe answer takes the focus. */
function Confirm({
  question,
  confirmLabel,
  busy,
  onKeep,
  onConfirm,
}: {
  readonly question: string;
  readonly confirmLabel: string;
  readonly busy: boolean;
  readonly onKeep: () => void;
  readonly onConfirm: () => void;
}) {
  const id = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
  }, []);
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-2 rounded-lg border-2 border-pen p-3"
    >
      <p id={id} className="font-semibold">
        {question}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button ref={keepRef} type="button" onClick={onKeep} className={SECONDARY}>
          Keep
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="min-h-11 touch-manipulation rounded-lg bg-primary px-3 font-semibold text-white disabled:opacity-50"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

function EditWord({
  word,
  busy,
  onSave,
  onCancel,
  onDelete,
}: {
  readonly word: Word;
  readonly busy: boolean;
  readonly onSave: (changes: { hanzi: string; pinyin: string; meaning: string }) => Promise<void>;
  readonly onCancel: () => void;
  readonly onDelete: () => Promise<void>;
}) {
  const [hanzi, setHanzi] = useState(word.hanzi);
  const [pinyin, setPinyin] = useState(word.pinyin);
  const [meaning, setMeaning] = useState(word.meaning);
  const [confirming, setConfirming] = useState(false);

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    void onSave({ hanzi, pinyin, meaning });
  }

  return (
    <form aria-label={`Edit ${word.hanzi}`} onSubmit={submit} className="flex flex-col gap-2 py-3">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-semibold">Hanzi</span>
        <input
          autoFocus
          lang="zh-CN"
          value={hanzi}
          onChange={(e) => {
            setHanzi(e.target.value);
          }}
          className={`${FIELD} text-2xl`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-semibold">Pinyin</span>
        <input
          value={pinyin}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => {
            setPinyin(e.target.value);
          }}
          className={FIELD}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-semibold">Meaning</span>
        <input
          value={meaning}
          onChange={(e) => {
            setMeaning(e.target.value);
          }}
          className={FIELD}
        />
      </label>
      {confirming ? (
        <Confirm
          question={`Delete ${word.hanzi}?`}
          confirmLabel="Delete"
          busy={busy}
          onKeep={() => {
            setConfirming(false);
          }}
          onConfirm={() => void onDelete()}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="min-h-11 flex-1 touch-manipulation rounded-lg bg-primary px-4 font-semibold text-white disabled:opacity-50"
          >
            Save
          </button>
          <button type="button" onClick={onCancel} className={SECONDARY}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirming(true);
            }}
            className={DANGER}
          >
            Delete word
          </button>
        </div>
      )}
    </form>
  );
}
