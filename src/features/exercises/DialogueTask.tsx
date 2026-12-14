import { useId, useState } from 'react';
import {
  checkDialogue,
  modelLine,
  splitBlank,
  type DialogueVerdict,
} from '../../domain/exercises/exercises.ts';
import { BLANK, type DialogueItem } from '../../domain/exercises/types.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import type { TaskProps } from './task.ts';
import { ZhText } from './ZhText.tsx';

const SECONDARY =
  'min-h-14 w-full touch-manipulation rounded-xl border-2 border-red-700 px-2 text-lg font-semibold text-red-700 dark:text-red-400';

/** Where the exercise stands after "Check" or "Show answer". */
type Outcome = DialogueVerdict | 'gave-up';

/**
 * 用所给的词完成对话: type the missing part with the given word. An answer outside the accepted
 * list is shown next to the model answer and the learner decides whether it is right too.
 */
export function DialogueTask({ item, annotate, showPinyin, onDone }: TaskProps<DialogueItem>) {
  const inputId = useId();
  const [answer, setAnswer] = useState('');
  const [outcome, setOutcome] = useState<Outcome>();
  const finished = outcome === 'correct' || outcome === 'compare' || outcome === 'gave-up';

  function check() {
    setOutcome(checkDialogue(item, answer));
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h2 className="text-lg font-semibold">
        <span lang="zh-CN">完成对话</span> · Complete the dialogue with the given word
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xl leading-loose">
        {item.lines.map((line, i) => {
          const gap = line.text.includes(BLANK);
          const { before, after } = splitBlank(line.text);
          return (
            <div key={i} className="contents">
              <dt className="font-semibold">{line.speaker}</dt>
              <dd>
                {gap ? (
                  <>
                    <ZhText text={before} annotate={annotate} showPinyin={showPinyin} />
                    <span
                      aria-label="gap"
                      className="mx-1 inline-block min-w-20 border-b-2 border-neutral-500"
                    >
                      &nbsp;
                    </span>
                    <ZhText text={after} annotate={annotate} showPinyin={showPinyin} />
                    <span className="ml-1 whitespace-nowrap">
                      （<ZhText text={item.given} annotate={annotate} showPinyin={showPinyin} />）
                    </span>
                  </>
                ) : (
                  <ZhText text={line.text} annotate={annotate} showPinyin={showPinyin} />
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!finished) check();
        }}
        className="flex flex-col gap-2"
      >
        <label htmlFor={inputId} className="font-medium">
          Your answer for the gap
        </label>
        <input
          id={inputId}
          lang="zh-CN"
          value={answer}
          readOnly={finished}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(event) => {
            setAnswer(event.target.value);
            if (outcome === 'missing-given' || outcome === 'empty') setOutcome(undefined);
          }}
          className="min-h-12 rounded-lg border-2 border-neutral-400 px-3 text-xl dark:border-neutral-500 dark:bg-neutral-900"
        />
      </form>

      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        {outcome === 'empty' && <p>Type your answer first.</p>}
        {outcome === 'missing-given' && (
          <p className="font-semibold text-red-700 dark:text-red-400">
            Use <span lang="zh-CN">{item.given}</span> in your answer.
          </p>
        )}
        {outcome === 'correct' && <p className="font-semibold">Right!</p>}
        {outcome === 'compare' && (
          <p className="font-semibold">Compare your answer with the model answer:</p>
        )}
        {(outcome === 'correct' || outcome === 'compare' || outcome === 'gave-up') && (
          <p className="text-xl">
            <ZhText text={modelLine(item)} annotate={annotate} showPinyin={showPinyin} />
          </p>
        )}
        {(outcome === 'compare' || outcome === 'gave-up') && item.answers.length > 1 && (
          <p className="text-neutral-600 dark:text-neutral-300">
            Also accepted: <span lang="zh-CN">{item.answers.slice(1).join(' · ')}</span>
          </p>
        )}
      </div>

      <div className="mt-auto flex flex-col gap-3">
        {outcome === 'compare' ? (
          <>
            <button
              type="button"
              onClick={() => {
                onDone(1, 1);
              }}
              className={`${BIG_BUTTON} bg-green-700`}
            >
              Mine is right too
            </button>
            <button
              type="button"
              onClick={() => {
                onDone(0, 1);
              }}
              className={SECONDARY}
            >
              Mine was wrong
            </button>
          </>
        ) : finished ? (
          <button
            type="button"
            onClick={() => {
              onDone(outcome === 'correct' ? 1 : 0, 1);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Next
          </button>
        ) : (
          <>
            <button type="button" onClick={check} className={`${BIG_BUTTON} bg-red-700`}>
              Check
            </button>
            <button
              type="button"
              onClick={() => {
                setOutcome('gave-up');
              }}
              className={SECONDARY}
            >
              Show answer
            </button>
          </>
        )}
      </div>
    </div>
  );
}
