import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewItem } from '../../db/repositories/index.ts';
import type { CardKind } from '../../domain/card.ts';
import { newEntityBase } from '../../domain/entity.ts';
import { fakeDeps } from '../../domain/test-utils/fakes.ts';
import { makeCard } from '../../domain/test-utils/fixtures.ts';
import type { SpeechEnv } from '../../platform/speech.ts';
import { StudyCard } from './StudyCard.tsx';

function item(kind: CardKind): ReviewItem {
  const deps = fakeDeps();
  const word = {
    ...newEntityBase(deps),
    deckId: 'deck',
    hanzi: '你好',
    pinyin: 'nǐ hǎo',
    meaning: 'hello',
    meaningSource: 'user' as const,
    tags: [],
  };
  return { word, card: makeCard(deps, word.id, kind) };
}

const speech: SpeechEnv = {
  getVoices: () => [{ lang: 'zh-CN', name: 'Tingting' }],
  speak: vi.fn(),
  cancel: vi.fn(),
  onVoicesChanged: () => () => undefined,
};

const listen = () => screen.queryByRole('button', { name: 'Listen' });

describe('StudyCard listen button', () => {
  it('waits for "Show answer" on a recognition card (it would give the pinyin away)', () => {
    const { rerender } = render(
      <StudyCard item={item('recognition')} revealed={false} speech={speech} />,
    );
    expect(listen()).not.toBeInTheDocument();
    rerender(<StudyCard item={item('recognition')} revealed speech={speech} />);
    expect(listen()).toBeInTheDocument();
  });

  it('is there from the start on a writing card, whose pinyin is already shown', () => {
    render(<StudyCard item={item('production')} revealed={false} speech={speech} />);
    expect(listen()).toBeInTheDocument();
  });
});
