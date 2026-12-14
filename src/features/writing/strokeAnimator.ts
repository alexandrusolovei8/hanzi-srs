// Adapter around Hanzi Writer: the rest of the app only knows `StrokeAnimator`, so the library
// (loaded as a lazy chunk on first use) can be replaced, and tests pass a fake.
import type { StrokeData } from '../../platform/strokeData.ts';

export interface StrokeColors {
  /** The strokes as they are drawn. */
  readonly stroke: string;
  /** The grey outline of the whole character, drawn first. */
  readonly outline: string;
}

export interface StrokeAnimation {
  /** Stops the animation and removes what it drew. */
  readonly destroy: () => void;
}

/** Draws `character` into `element` and animates its strokes in order, looping. */
export type StrokeAnimator = (
  element: HTMLElement,
  character: string,
  data: StrokeData,
  options: {
    readonly size: number;
    readonly colors: StrokeColors;
    readonly reducedMotion: boolean;
  },
) => Promise<StrokeAnimation>;

/** The real animator: Hanzi Writer (SVG), fed with the self-hosted data already loaded. */
export const hanziWriterAnimator: StrokeAnimator = async (element, character, data, options) => {
  const { default: HanziWriter } = await import('hanzi-writer');
  const writer = HanziWriter.create(element, character, {
    width: options.size,
    height: options.size,
    padding: Math.round(options.size * 0.06),
    showOutline: true,
    // Reduced motion: the finished character in full, no animation.
    showCharacter: options.reducedMotion,
    strokeColor: options.colors.stroke,
    outlineColor: options.colors.outline,
    strokeAnimationSpeed: 1,
    delayBetweenStrokes: 250,
    delayBetweenLoops: 1500,
    // Hanzi Writer may mutate what it is given: a fresh copy each time.
    charDataLoader: () => ({
      strokes: [...data.strokes],
      medians: data.medians.map((m) => m.map((p) => [...p])),
    }),
  });
  if (!options.reducedMotion) void writer.loopCharacterAnimation();
  return {
    destroy: () => {
      void writer.pauseAnimation();
      element.replaceChildren();
    },
  };
};
