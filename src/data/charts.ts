import { isDonkakaChartV1, type DonkakaChartV1 } from 'donkaka-chart';
import matsuriGrooveRaw from 'donkaka-chart/charts/matsuri-groove.json';
import ennichiOhayashiRaw from 'donkaka-chart/charts/ennichi-ohayashi.json';

function parseChart(raw: unknown, fallbackName: string): DonkakaChartV1 {
  if (!isDonkakaChartV1(raw)) {
    throw new Error(`Invalid DonkakaChartV1 JSON: ${fallbackName}`);
  }
  return raw;
}

export const SAMPLE_CHARTS: readonly DonkakaChartV1[] = [
  parseChart(matsuriGrooveRaw, 'matsuri-groove.json'),
  parseChart(ennichiOhayashiRaw, 'ennichi-ohayashi.json'),
];
