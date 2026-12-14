import { describe, expect, it } from 'vitest';
import { pinyinProTool } from '../../importers/enrich/pinyinTool.ts';
import { EXERCISE_BANK as bank } from './bank.ts';
import { checkDialogue, normalizeAnswer, usesGiven } from './exercises.ts';
import { writtenSyllables } from './pinyinDisplay.ts';
import { BLANK } from './types.ts';

const lessonIds = new Set(bank.lessons.map((l) => l.id));
const count = (text: string, part: string) => text.split(part).length - 1;
const sorted = (words: readonly string[]) => [...words].sort();

describe('exercise bank', () => {
  it('uses known lessons everywhere, and every lesson has items of every kind', () => {
    const all = [...bank.vocab, ...bank.fill, ...bank.reorder, ...bank.dialogue];
    expect(all.filter((item) => !lessonIds.has(item.lesson))).toEqual([]);
    for (const { id } of bank.lessons) {
      expect(bank.vocab.filter((w) => w.lesson === id).length, id).toBeGreaterThanOrEqual(12);
      expect(
        bank.fill.some((s) => s.lesson === id),
        id,
      ).toBe(true);
      expect(
        bank.reorder.some((r) => r.lesson === id),
        id,
      ).toBe(true);
      expect(
        bank.dialogue.some((d) => d.lesson === id),
        id,
      ).toBe(true);
    }
  });

  it('has unique ids per kind', () => {
    for (const items of [bank.fill, bank.reorder, bank.dialogue]) {
      const ids = items.map((item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('lists each word once per lesson, with a meaning', () => {
    const keys = bank.vocab.map((w) => `${w.lesson}:${w.hanzi}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(bank.vocab.filter((w) => w.meaning === '' || w.pinyin === '')).toEqual([]);
  });

  it('writes vocabulary pinyin as pinyin-pro reads it, bar neutral tones and erhua (catches tone typos)', () => {
    const wrong = bank.vocab.filter(
      (w) => !writtenSyllables(w.hanzi, w.pinyin, pinyinProTool.readings(w.hanzi)),
    );
    expect(wrong.map((w) => `${w.hanzi} ${w.pinyin} (${pinyinProTool.suggest(w.hanzi)})`)).toEqual(
      [],
    );
  });

  it('gives every fill-in sentence one gap and every set distinct answers', () => {
    for (const set of bank.fill) {
      expect(set.sentences.length, set.id).toBeGreaterThanOrEqual(4);
      for (const s of set.sentences) expect(count(s.text, BLANK), s.text).toBe(1);
      const answers = set.sentences.map((s) => s.answer);
      expect(new Set(answers).size, set.id).toBe(answers.length);
    }
  });

  it('builds reorder alternatives from the same words, and never from a single word', () => {
    for (const item of bank.reorder) {
      expect(item.words.length, item.id).toBeGreaterThanOrEqual(3);
      for (const alt of item.alternatives ?? []) {
        expect(sorted(alt), item.id).toEqual(sorted(item.words));
        expect(alt.join(''), item.id).not.toBe(item.words.join(''));
      }
    }
  });

  it('gives every dialogue one gap, and answers that use the given word and pass the check', () => {
    for (const item of bank.dialogue) {
      const gaps = item.lines.reduce((n, line) => n + count(line.text, BLANK), 0);
      expect(gaps, item.id).toBe(1);
      expect(item.answers.length, item.id).toBeGreaterThan(0);
      for (const answer of item.answers) {
        expect(usesGiven(item.given, answer), `${item.id}: ${answer}`).toBe(true);
        expect(normalizeAnswer(answer), item.id).toBe(answer);
        expect(checkDialogue(item, answer), item.id).toBe('correct');
      }
    }
  });
});
