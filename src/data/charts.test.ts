import { describe, expect, it } from 'vitest';
import { groupSimultaneousNotes, isDonkakaChartV1 } from 'donkaka-chart';
import { SAMPLE_CHARTS } from './charts';

describe('SAMPLE_CHARTS', () => {
  it('validates all sample charts against DonkakaChartV1 schema', () => {
    expect(SAMPLE_CHARTS.length).toBe(2);
    for (const chart of SAMPLE_CHARTS) {
      expect(isDonkakaChartV1(chart)).toBe(true);
      expect(chart.cues?.length).toBeGreaterThan(0);

      const groups = groupSimultaneousNotes(chart.notes);
      const hasSingle = groups.some((g) => !g.isBothHands);
      const hasBothHands = groups.some((g) => g.isBothHands);
      expect(hasSingle).toBe(true);
      expect(hasBothHands).toBe(true);
    }
  });
});
