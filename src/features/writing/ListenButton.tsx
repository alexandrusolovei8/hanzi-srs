import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  browserSpeechEnv,
  canSpeakMandarin,
  speakMandarin,
  type SpeechEnv,
} from '../../platform/speech.ts';

export interface ListenButtonProps {
  /** The text to say: the word's hanzi. */
  readonly text: string;
  /** Injectable for tests: the browser's speech synthesis by default. */
  readonly speech?: SpeechEnv | undefined;
}

const defaultSpeech = browserSpeechEnv();

/**
 * Says the word aloud with the device's Mandarin voice. Hidden where the device has none (no
 * speech synthesis, or voices listed but none Chinese), rather than reading it with a wrong voice.
 */
export function ListenButton({ text, speech = defaultSpeech }: ListenButtonProps) {
  // The voice list loads asynchronously: follow it as an external store.
  const subscribe = useCallback(
    (onChange: () => void) => speech?.onVoicesChanged(onChange) ?? (() => undefined),
    [speech],
  );
  const available = useSyncExternalStore(subscribe, () => canSpeakMandarin(speech));

  // Stop talking when the card goes away (next card, leaving the screen).
  useEffect(() => () => speech?.cancel(), [speech, text]);

  if (!available) return null;
  return (
    <button
      type="button"
      onClick={() => {
        speakMandarin(text, speech);
      }}
      className="inline-flex min-h-11 touch-manipulation items-center gap-2 rounded-full border border-grid px-4 text-sm font-semibold text-ink-soft"
    >
      <span aria-hidden="true">🔊</span>
      Listen
    </button>
  );
}
