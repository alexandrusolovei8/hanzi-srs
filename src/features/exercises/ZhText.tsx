import type { Annotate } from './annotate.ts';

interface Props {
  readonly text: string;
  readonly annotate: Annotate;
  /** Pinyin above each character (exam sheets show it); plain hanzi when off. */
  readonly showPinyin: boolean;
}

/** Chinese text with optional per-character pinyin (ruby). */
export function ZhText({ text, annotate, showPinyin }: Props) {
  if (!showPinyin || text === '') return <span lang="zh-CN">{text}</span>;
  return (
    <span lang="zh-CN" className="[&_rt]:text-[0.6em] [&_rt]:font-normal">
      {annotate(text).map((part, i) =>
        part.pinyin === undefined ? (
          <span key={i}>{part.text}</span>
        ) : (
          <ruby key={i}>
            {part.text}
            <rt lang="zh-Latn-pinyin">{part.pinyin}</rt>
          </ruby>
        ),
      )}
    </span>
  );
}
