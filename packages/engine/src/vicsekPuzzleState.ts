import type { MengerPuzzleState } from './types';
import { generateVicsek } from './generateVicsek';
import { createFrameMap, generateRotationFrames } from './frameDefinitions';
import { createTurnTargetMap, frameToTurnTarget } from './turnTargets';
import { normalizePuzzleLevel } from './levels';

/** Vicsek uses slice turns; each proposed turn is checked against its actual geometry. */
export const createVicsekPuzzleState = (level: number): MengerPuzzleState => {
  const normalized = normalizePuzzleLevel(level);
  const frames = generateRotationFrames(normalized);
  const targets = frames.map(frameToTurnTarget);
  return {
    level: normalized,
    interactionTier: normalized <= 2 ? 'competitive-manual' : 'assisted-manual',
    cubies: generateVicsek(normalized),
    frames,
    frameById: createFrameMap(frames),
    turnTargets: targets,
    turnTargetById: createTurnTargetMap(targets),
  };
};
