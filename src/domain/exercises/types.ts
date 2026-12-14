// Exam-style exercises (SPEC §5 "Exam exercises"): the four question types of the class's mid-term exam,
// minus the composition. Content is a fixed bank written from the class homework (bank.ts); these
// types describe it. Pure data: nothing here is stored in IndexedDB.

/** A group of the course the content comes from, used to filter exercises. */
export interface Lesson {
  readonly id: string;
  /** Short English title shown in the lesson picker. */
  readonly title: string;
}

/** 连线: a word to match with its pinyin. */
export interface VocabWord {
  readonly lesson: string;
  readonly hanzi: string;
  /** Tone marks, syllables separated by spaces (`xué sheng`). */
  readonly pinyin: string;
  readonly meaning: string;
}

/** Marks the gap in a sentence or a dialogue line. */
export const BLANK = '__';

/** One sentence of a 选词填空 set. */
export interface FillBlankSentence {
  /** Contains {@link BLANK} exactly once. */
  readonly text: string;
  /** The bank word that fills the gap. */
  readonly answer: string;
}

/**
 * 选词填空: a word bank and as many sentences; every word is used exactly once. The bank is the
 * set's answers, shuffled.
 */
export interface FillBlankSet {
  readonly id: string;
  readonly lesson: string;
  readonly sentences: readonly FillBlankSentence[];
}

/** Sentence-final punctuation of a 连词成句 answer. */
export type EndMark = '。' | '？' | '！';

/** 连词成句: words given in random order, to be put back into a sentence. */
export interface ReorderItem {
  readonly id: string;
  readonly lesson: string;
  /** The words in the order of the model answer. */
  readonly words: readonly string[];
  readonly end: EndMark;
  /** Other correct orders of the same words (as complete word lists), e.g. a moved time phrase. */
  readonly alternatives?: readonly (readonly string[])[];
  readonly meaning: string;
}

export interface DialogueLine {
  readonly speaker: 'A' | 'B';
  /** One line of the dialogue contains {@link BLANK}. */
  readonly text: string;
}

/** 用所给的词完成对话: fill the gap of a dialogue, using the given word. */
export interface DialogueItem {
  readonly id: string;
  readonly lesson: string;
  readonly lines: readonly DialogueLine[];
  /** The word the answer must contain, shown in brackets after the gap. */
  readonly given: string;
  /**
   * Accepted answers for the gap, without punctuation. The first is the model answer. An answer
   * outside this list is not wrong by itself: the learner compares it with the model answer.
   */
  readonly answers: readonly string[];
}

export type ExerciseKind = 'match' | 'fill' | 'reorder' | 'dialogue';

export interface ExerciseBank {
  readonly lessons: readonly Lesson[];
  readonly vocab: readonly VocabWord[];
  readonly fill: readonly FillBlankSet[];
  readonly reorder: readonly ReorderItem[];
  readonly dialogue: readonly DialogueItem[];
}
