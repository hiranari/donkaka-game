import { describe, expect, it } from 'vitest';
import type { DonkakaChartV1 } from 'donkaka-chart';
import {
  applyJudgmentToStats,
  clampTimingOffsetMs,
  computeAccuracyPercent,
  computeClearRank,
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

  it('applies timing offsetMs cleanly to tap and miss checks', () => {
    const runtime = createRuntimeNotes(TEST_CHART);
    // 0.25 beats = 125ms late, but with +100ms offset -> 25ms (PERFECT)
    const hit = processTap(2, 0.25, 120, runtime, 100);
    expect(hit.matched).toBe(true);
    expect(hit.judgment).toBe('PERFECT');

    // Note at beat 2: at 2.46 beats (230ms late) with +100ms offset -> 130ms (not yet missed)
    expect(sweepMissedNotes(2.46, 120, runtime, 100)).toHaveLength(0);
    // At 2.70 beats (350ms late) with +100ms offset -> 250ms > 210ms (missed)
    expect(sweepMissedNotes(2.7, 120, runtime, 100)).toHaveLength(2);
  });

  it('computes accuracy, clear rank, and clamps timing offset', () => {
    expect(clampTimingOffsetMs(250)).toBe(120);
    expect(clampTimingOffsetMs(-250)).toBe(-120);
    expect(computeClearRank(98, 0)).toBe('S');
    expect(computeClearRank(98, 1)).toBe('A');
    expect(computeClearRank(85, 2)).toBe('A');
    expect(computeClearRank(74, 3)).toBe('B');
    expect(computeClearRank(50, 5)).toBe('C');

    const stats = {
      score: 5000,
      combo: 3,
      maxCombo: 3,
      perfect: 3,
      good: 1,
      miss: 0,
    };
    expect(computeAccuracyPercent(stats)).toBe(88);
  });
});
