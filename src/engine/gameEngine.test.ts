import { describe, expect, it } from 'vitest';
import type { DonkakaChartV1 } from 'donkaka-chart';
import {
  applyJudgmentToStats,
  createInitialStats,
  createRuntimeNotes,
  processTap,
  sweepMissedNotes,
} from './gameEngine';

const TEST_CHART: DonkakaChartV1 = {
  schemaVersion: 1,
  meta: {
    id: 'test-beat',
    title: 'テストビート',
    bpm: 120,
    beatsPerMeasure: 4,
    countInBeats: 4,
  },
  notes: [
    { beat: 0, lane: 2, sound: 'don', label: 'ドン' },
    { beat: 2, lane: 1, sound: 'don', label: 'ドン' },
    { beat: 2, lane: 2, sound: 'don', label: 'ドン' },
  ],
};

describe('gameEngine', () => {
  it('tags simultaneous left+right notes with isBothHands', () => {
    const runtime = createRuntimeNotes(TEST_CHART);
    expect(runtime).toHaveLength(3);
    expect(runtime[0].isBothHands).toBe(false);
    expect(runtime[1].isBothHands).toBe(true);
    expect(runtime[2].isBothHands).toBe(true);
  });

  it('scores PERFECT and GOOD within timing windows', () => {
    const runtime = createRuntimeNotes(TEST_CHART);
    // At BPM 120, 1 beat = 500ms -> 0.04 beats = 20ms (PERFECT)
    const r1 = processTap(2, 0.04, 120, runtime);
    expect(r1.matched).toBe(true);
    expect(r1.judgment).toBe('PERFECT');

    // 0.22 beats = 110ms (GOOD)
    const r2 = processTap(1, 2.22, 120, runtime);
    expect(r2.matched).toBe(true);
    expect(r2.judgment).toBe('GOOD');
    expect(r2.isBothHands).toBe(true);
  });

  it('does not break or match when tapping far from any note', () => {
    const runtime = createRuntimeNotes(TEST_CHART);
    const empty = processTap(0, 1.0, 120, runtime);
    expect(empty.matched).toBe(false);
  });

  it('sweeps late unhit notes as missed and resets combo', () => {
    const runtime = createRuntimeNotes(TEST_CHART);
    const missed = sweepMissedNotes(1.0, 120, runtime); // 500ms late for beat 0
    expect(missed).toHaveLength(1);
    expect(missed[0].status).toBe('missed');

    let stats = createInitialStats();
    stats = applyJudgmentToStats(stats, 'PERFECT', false);
    expect(stats.combo).toBe(1);
    stats = applyJudgmentToStats(stats, 'MISS', false);
    expect(stats.combo).toBe(0);
    expect(stats.miss).toBe(1);
  });
});
