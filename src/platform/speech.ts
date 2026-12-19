// Reading a word aloud with the browser's own speech synthesis (Web Speech API). It uses the
// voices installed on the device (iOS: the system Mandarin voice), so it works offline and needs
// no audio files. Browser APIs are injected for tests.

/** The subset of `SpeechSynthesisVoice` we use. */
export interface Voice {
  readonly lang: string;
  readonly name: string;
  readonly localService?: boolean;
}

/** The subset of `window.speechSynthesis` we use. */
export interface SpeechEnv {
  readonly getVoices: () => readonly Voice[];
  readonly speak: (request: SpeakRequest) => void;
  readonly cancel: () => void;
  /** Calls `listener` when the voice list changes (it loads asynchronously); returns an unsubscribe. */
  readonly onVoicesChanged: (listener: () => void) => () => void;
}

export interface SpeakRequest {
  readonly text: string;
  readonly lang: string;
  readonly voice: Voice | undefined;
  readonly rate: number;
}

/** BCP 47 tag of Mandarin in mainland China (pinyin + simplified characters). */
export const MANDARIN = 'zh-CN';

/** Slightly slower than normal: a learner wants to hear each tone. */
const RATE = 0.8;

function normalise(lang: string): string {
  return lang.replace('_', '-').toLowerCase();
}

/**
 * The best Mandarin voice: mainland Mandarin (zh-CN, then zh-Hans) before other Chinese voices,
 * then on-device voices before network ones (these work offline). Cantonese (zh-HK, yue) is never
 * picked: it would read the characters with the wrong pronunciation.
 */
export function pickMandarinVoice(voices: readonly Voice[]): Voice | undefined {
  const rank = (voice: Voice): number => {
    const lang = normalise(voice.lang);
    const local = voice.localService === false ? 1 : 0;
    if (lang === 'zh-cn' || lang.startsWith('zh-hans') || lang.startsWith('cmn')) return local;
    if (lang === 'zh-tw' || lang.startsWith('zh-hant')) return 2 + local;
    if (lang === 'zh') return 4 + local;
    return Number.POSITIVE_INFINITY;
  };
  let best: Voice | undefined;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const voice of voices) {
    const r = rank(voice);
    if (r < bestRank) {
      best = voice;
      bestRank = r;
    }
  }
  return best;
}

/**
 * Whether the device can say a Mandarin word. An empty voice list counts as yes: browsers fill it
 * asynchronously, and some iOS versions never list voices yet speak `zh-CN` fine. Only a list that
 * has voices but no Chinese one means no.
 */
export function canSpeakMandarin(env: SpeechEnv | undefined): boolean {
  if (!env) return false;
  const voices = env.getVoices();
  return voices.length === 0 || pickMandarinVoice(voices) !== undefined;
}

/** Says `text` in Mandarin, interrupting whatever was being said. */
export function speakMandarin(text: string, env: SpeechEnv | undefined): void {
  if (!env || text.trim() === '') return;
  env.cancel();
  env.speak({ text, lang: MANDARIN, voice: pickMandarinVoice(env.getVoices()), rate: RATE });
}

/** The real speech synthesis, or undefined where the browser has none (old browsers, jsdom). */
export function browserSpeechEnv(): SpeechEnv | undefined {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  const Utterance = (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance })
    .SpeechSynthesisUtterance;
  if (!synth || !Utterance) return undefined;
  return {
    getVoices: () => synth.getVoices(),
    speak: ({ text, lang, voice, rate }) => {
      const utterance = new Utterance(text);
      utterance.lang = lang;
      utterance.rate = rate;
      // Only a real voice object from getVoices() can be assigned.
      const real = synth.getVoices().find((v) => v.name === voice?.name && v.lang === voice.lang);
      if (real) utterance.voice = real;
      synth.speak(utterance);
    },
    cancel: () => {
      synth.cancel();
    },
    onVoicesChanged: (listener) => {
      synth.addEventListener('voiceschanged', listener);
      return () => {
        synth.removeEventListener('voiceschanged', listener);
      };
    },
  };
}
