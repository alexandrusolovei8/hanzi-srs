import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserSpeechEnv,
  canSpeakMandarin,
  pickMandarinVoice,
  speakMandarin,
  type SpeechEnv,
  type Voice,
} from './speech.ts';

const voice = (lang: string, name = lang, localService = true): Voice => ({
  lang,
  name,
  localService,
});

function fakeEnv(voices: readonly Voice[]) {
  return {
    getVoices: () => voices,
    speak: vi.fn<SpeechEnv['speak']>(),
    cancel: vi.fn<SpeechEnv['cancel']>(),
    onVoicesChanged: () => () => undefined,
  } satisfies SpeechEnv;
}

describe('pickMandarinVoice', () => {
  it('prefers mainland Mandarin over Taiwanese and generic Chinese voices', () => {
    const voices = [voice('en-US'), voice('zh'), voice('zh-TW'), voice('zh-CN', 'Tingting')];
    expect(pickMandarinVoice(voices)?.name).toBe('Tingting');
  });

  it('accepts underscore and script-subtag spellings', () => {
    expect(pickMandarinVoice([voice('zh_CN')])?.lang).toBe('zh_CN');
    expect(pickMandarinVoice([voice('zh-Hans-CN')])?.lang).toBe('zh-Hans-CN');
    expect(pickMandarinVoice([voice('cmn-Hans-CN')])?.lang).toBe('cmn-Hans-CN');
  });

  it('prefers on-device voices, which work offline', () => {
    const voices = [voice('zh-CN', 'Online', false), voice('zh-CN', 'Local')];
    expect(pickMandarinVoice(voices)?.name).toBe('Local');
  });

  it('falls back to Taiwanese, then generic Chinese', () => {
    expect(pickMandarinVoice([voice('zh'), voice('zh-TW')])?.lang).toBe('zh-TW');
    expect(pickMandarinVoice([voice('en-GB'), voice('zh')])?.lang).toBe('zh');
  });

  it('never picks Cantonese or non-Chinese voices', () => {
    expect(pickMandarinVoice([voice('zh-HK'), voice('yue-HK'), voice('ja-JP')])).toBeUndefined();
    expect(pickMandarinVoice([])).toBeUndefined();
  });
});

describe('canSpeakMandarin', () => {
  it('is false without speech synthesis', () => {
    expect(canSpeakMandarin(undefined)).toBe(false);
  });

  it('is true while the voice list is empty (it loads late, or iOS never lists it)', () => {
    expect(canSpeakMandarin(fakeEnv([]))).toBe(true);
  });

  it('depends on a Chinese voice once voices are listed', () => {
    expect(canSpeakMandarin(fakeEnv([voice('en-US'), voice('zh-CN')]))).toBe(true);
    expect(canSpeakMandarin(fakeEnv([voice('en-US'), voice('zh-HK')]))).toBe(false);
  });
});

describe('speakMandarin', () => {
  it('interrupts what was being said and speaks slowly in zh-CN with the best voice', () => {
    const env = fakeEnv([voice('zh-TW'), voice('zh-CN', 'Tingting')]);
    speakMandarin('你好', env);
    expect(env.cancel).toHaveBeenCalledTimes(1);
    expect(env.speak).toHaveBeenCalledWith({
      text: '你好',
      lang: 'zh-CN',
      voice: voice('zh-CN', 'Tingting'),
      rate: 0.8,
    });
  });

  it('still speaks with the zh-CN language when no voice is listed', () => {
    const env = fakeEnv([]);
    speakMandarin('谢谢', env);
    expect(env.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: '谢谢', lang: 'zh-CN', voice: undefined }),
    );
  });

  it('does nothing for empty text or without speech synthesis', () => {
    const env = fakeEnv([]);
    speakMandarin('  ', env);
    expect(env.speak).not.toHaveBeenCalled();
    expect(() => {
      speakMandarin('你', undefined);
    }).not.toThrow();
  });
});

describe('browserSpeechEnv', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is undefined where the browser has no speech synthesis', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    expect(browserSpeechEnv()).toBeUndefined();
  });

  it('wraps window.speechSynthesis', () => {
    const tingting = { lang: 'zh-CN', name: 'Tingting', localService: true };
    const target = new EventTarget();
    const synth = {
      getVoices: vi.fn(() => [tingting]),
      speak: vi.fn(),
      cancel: vi.fn(),
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
    };
    class FakeUtterance {
      lang = '';
      rate = 1;
      voice: unknown = null;
      readonly text: string;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);

    const env = browserSpeechEnv();
    expect(env?.getVoices()).toEqual([tingting]);

    env?.speak({ text: '好', lang: 'zh-CN', voice: { ...tingting }, rate: 0.8 });
    expect(synth.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: '好', lang: 'zh-CN', rate: 0.8, voice: tingting }),
    );
    env?.speak({ text: '好', lang: 'zh-CN', voice: undefined, rate: 0.8 });
    expect(synth.speak).toHaveBeenLastCalledWith(expect.objectContaining({ voice: null }));

    env?.cancel();
    expect(synth.cancel).toHaveBeenCalled();

    const listener = vi.fn();
    const unsubscribe = env?.onVoicesChanged(listener);
    target.dispatchEvent(new Event('voiceschanged'));
    unsubscribe?.();
    target.dispatchEvent(new Event('voiceschanged'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
