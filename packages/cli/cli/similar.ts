import { ThresholdTypeEnums, default as didYouMean } from '../vendor/didyoumean2/index.js';

const AT_MOST_HALF_THE_CHARACTERS_DIFFER = 0.5;

export const closeMatch = (word: string, possibilities: readonly string[]): string | null =>
  didYouMean(word, possibilities, { threshold: AT_MOST_HALF_THE_CHARACTERS_DIFFER, thresholdType: ThresholdTypeEnums.SIMILARITY });
