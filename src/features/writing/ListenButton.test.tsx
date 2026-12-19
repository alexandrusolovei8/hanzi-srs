import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SpeechEnv, Voice } from '../../platform/speech.ts';
import { ListenButton } from './ListenButton.tsx';

function fakeSpeech(initial: readonly Voice[]) {
  let voices = initial;
  const listeners = new Set<() => void>();
  const speech = {
    getVoices: () => voices,
    speak: vi.fn<SpeechEnv['speak']>(),
    cancel: vi.fn(),
    onVoicesChanged: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } satisfies SpeechEnv;
  const setVoices = (next: readonly Voice[]) => {
    voices = next;
    act(() => {
      listeners.forEach((l) => {
        l();
      });
    });
  };
  return { speech, setVoices, listeners };
}

describe('ListenButton', () => {
  it('says the word in Mandarin when tapped', async () => {
    const { speech } = fakeSpeech([{ lang: 'zh-CN', name: 'Tingting' }]);
    render(<ListenButton text="你好" speech={speech} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Listen' }));
    expect(speech.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: '你好', lang: 'zh-CN' }),
    );
  });

  it('is hidden without speech synthesis', () => {
    render(<ListenButton text="你好" speech={undefined} />);
    expect(screen.queryByRole('button', { name: 'Listen' })).not.toBeInTheDocument();
  });

  it('follows the voice list as it loads, and hides when no voice is Chinese', () => {
    const { speech, setVoices, listeners } = fakeSpeech([]);
    const { unmount } = render(<ListenButton text="你好" speech={speech} />);
    expect(screen.getByRole('button', { name: 'Listen' })).toBeInTheDocument();
    setVoices([{ lang: 'en-US', name: 'Samantha' }]);
    expect(screen.queryByRole('button', { name: 'Listen' })).not.toBeInTheDocument();
    setVoices([{ lang: 'zh-CN', name: 'Tingting' }]);
    expect(screen.getByRole('button', { name: 'Listen' })).toBeInTheDocument();
    unmount();
    expect(listeners.size).toBe(0);
  });

  it('stops talking when the word changes or the button goes away', () => {
    const { speech } = fakeSpeech([]);
    const { rerender, unmount } = render(<ListenButton text="你" speech={speech} />);
    rerender(<ListenButton text="好" speech={speech} />);
    expect(speech.cancel).toHaveBeenCalledTimes(1);
    unmount();
    expect(speech.cancel).toHaveBeenCalledTimes(2);
  });
});
