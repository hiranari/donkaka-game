import { describe, expect, it } from 'vitest';
import type { ChartCue } from 'donkaka-chart';
import {
  createInitialPerformersState,
  findActiveCue,
  resolvePerformerPose,
  stepPerformersState,
  triggerPerformerReaction,
  triggerPerformerStrike,
} from './stageCharacters';

const SAMPLE_CUES: ChartCue[] = [
  { beat: -2, durationBeats: 2, type: 'kamae', hand: 'both', label: '構え！' },
  { beat: 0, durationBeats: 1, type: 'kakegoe', label: 'ソレ！' },
  { beat: 16, durationBeats: 2, type: 'pose', hand: 'both', label: 'キメ！' },
];

describe('stageCharacters state machine', () => {
  it('finds active cues including count-in negative beats', () => {
    const kamae = findActiveCue(SAMPLE_CUES, -1.5);
    expect(kamae?.type).toBe('kamae');
    expect(kamae?.label).toBe('構え！');

    const kakegoe = findActiveCue(SAMPLE_CUES, 0.5);
    expect(kakegoe?.type).toBe('kakegoe');

    expect(findActiveCue(SAMPLE_CUES, 5)).toBeUndefined();
  });

  it('resolves performer pose from game phase and cues', () => {
    expect(resolvePerformerPose(false, false, undefined, 4)).toBe('idle');
    expect(resolvePerformerPose(false, true, undefined, 0)).toBe('celebrate');
    expect(resolvePerformerPose(true, false, SAMPLE_CUES[0], 1.5)).toBe('kamae');
    expect(resolvePerformerPose(true, false, SAMPLE_CUES[1], 0)).toBe('kakegoe');
    expect(resolvePerformerPose(true, false, SAMPLE_CUES[2], 0)).toBe('pose');
    expect(resolvePerformerPose(true, false, undefined, 1.2)).toBe('kamae');
    expect(resolvePerformerPose(true, false, undefined, 0)).toBe('playing');
  });

  it('triggers left/right strike targets and decays smoothly', () => {
    const state = createInitialPerformersState();
    triggerPerformerStrike(state, 0); // 左フチ
    expect(state.left.strikeTimer).toBe(1);
    expect(state.left.strikeTarget).toBe('rim');
    expect(state.right.strikeTimer).toBe(0);

    triggerPerformerStrike(state, 2); // 右面
    expect(state.right.strikeTimer).toBe(1);
    expect(state.right.strikeTarget).toBe('face');

    triggerPerformerReaction(state, 2, 'PERFECT');
    expect(state.right.reactionKind).toBe('happy');

    stepPerformersState(state, 1.0);
    expect(state.left.strikeTimer).toBe(0);
    expect(state.right.reactionKind).toBe('none');
  });
});
