import {
  getDefaultNoteLabel,
  groupSimultaneousNotes,
  type ChartNote,
  type DonkakaChartV1,
  type Lane,
} from 'donkaka-chart';

export type JudgmentType = 'PERFECT' | 'GOOD' | 'MISS';

export const JUDGMENT_WINDOWS_MS = {
  PERFECT: 80,
  GOOD: 150,
  MISS: 210,
} as const;

export interface RuntimeNote {
  index: number;
  beat: number;
  lane: Lane;
  sound: ChartNote['sound'];
  label: string;
  accent: boolean;
  isBothHands: boolean;
  status: 'pending' | 'hit' | 'missed';
  judgment?: JudgmentType;
  hitDeltaMs?: number;
}

export interface TapMatchResult {
  matched: boolean;
  note?: RuntimeNote;
  judgment?: JudgmentType;
  deltaMs?: number;
  isBothHands: boolean;
}

export interface GameStats {
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
}

export function createInitialStats(): GameStats {
  return {
    score: 0,
    combo: 0,
    maxCombo: 0,
    perfect: 0,
    good: 0,
    miss: 0,
  };
}

/**
 * DonkakaChartV1 から実行時ノーツ一覧を生成する。
 * 同時打ち（L + R）グループには isBothHands = true を付与する。
 */
export function createRuntimeNotes(chart: DonkakaChartV1): RuntimeNote[] {
  const groups = groupSimultaneousNotes(chart.notes);
  const result: RuntimeNote[] = [];
  let idx = 0;

  for (const group of groups) {
    for (const note of group.notes) {
      result.push({
        index: idx++,
        beat: note.beat,
        lane: note.lane,
        sound: note.sound,
        label: note.label ?? getDefaultNoteLabel(note.sound),
        accent: Boolean(note.accent),
        isBothHands: group.isBothHands,
        status: 'pending',
      });
    }
  }

  return result;
}

/**
 * 曲全体の終了拍を算出（最終ノーツから少し余韻を残す）
 */
export function getChartEndBeat(chart: DonkakaChartV1): number {
  const maxBeat = chart.notes.reduce((max, n) => Math.max(max, n.beat), 0);
  const measure = chart.meta.beatsPerMeasure || 4;
  return Math.ceil((maxBeat + 2) / measure) * measure;
}

export type ClearRank = 'S' | 'A' | 'B' | 'C';

export const TIMING_OFFSET_LIMIT_MS = 120;

export function clampTimingOffsetMs(ms: number): number {
  return Math.max(-TIMING_OFFSET_LIMIT_MS, Math.min(TIMING_OFFSET_LIMIT_MS, Math.round(ms)));
}

export function computeAccuracyPercent(stats: GameStats): number {
  const total = stats.perfect + stats.good + stats.miss;
  if (total === 0) return 100;
  return Math.round(((stats.perfect + stats.good * 0.5) / total) * 100);
}

export function computeClearRank(accuracyPercent: number, missCount: number): ClearRank {
  if (accuracyPercent >= 95 && missCount === 0) return 'S';
  if (accuracyPercent >= 85) return 'A';
  if (accuracyPercent >= 70) return 'B';
  return 'C';
}

/**
 * ユーザーのレーン打鍵を判定する。
 * 判定ウィンドウ内に未処理ノーツがあれば状態を更新して結果を返す。
 */
export function processTap(
  lane: Lane,
  songBeat: number,
  bpm: number,
  notes: RuntimeNote[],
  offsetMs = 0,
): TapMatchResult {
  const msPerBeat = 60000 / bpm;

  let bestNote: RuntimeNote | undefined;
  let bestAbsMs = Infinity;
  let bestDeltaMs = 0;

  for (const note of notes) {
    if (note.status !== 'pending' || note.lane !== lane) continue;
    const deltaMs = (songBeat - note.beat) * msPerBeat - offsetMs;
    const absMs = Math.abs(deltaMs);
    if (absMs <= JUDGMENT_WINDOWS_MS.MISS && absMs < bestAbsMs) {
      bestAbsMs = absMs;
      bestDeltaMs = deltaMs;
      bestNote = note;
    }
    // notes は時刻順なので、十分未来のノーツに達したら打ち切り
    if (deltaMs < -JUDGMENT_WINDOWS_MS.MISS) {
      break;
    }
  }

  if (!bestNote) {
    return { matched: false, isBothHands: false };
  }

  let judgment: JudgmentType;
  if (bestAbsMs <= JUDGMENT_WINDOWS_MS.PERFECT) {
    judgment = 'PERFECT';
    bestNote.status = 'hit';
  } else if (bestAbsMs <= JUDGMENT_WINDOWS_MS.GOOD) {
    judgment = 'GOOD';
    bestNote.status = 'hit';
  } else {
    judgment = 'MISS';
    bestNote.status = 'missed';
  }

  bestNote.judgment = judgment;
  bestNote.hitDeltaMs = bestDeltaMs;

  return {
    matched: true,
    note: bestNote,
    judgment,
    deltaMs: bestDeltaMs,
    isBothHands: bestNote.isBothHands,
  };
}

/**
 * 判定ラインを通過して見逃されたノーツを MISS として回収する。
 */
export function sweepMissedNotes(
  songBeat: number,
  bpm: number,
  notes: RuntimeNote[],
  offsetMs = 0,
): RuntimeNote[] {
  const msPerBeat = 60000 / bpm;
  const missed: RuntimeNote[] = [];

  for (const note of notes) {
    if (note.status !== 'pending') continue;
    const lateMs = (songBeat - note.beat) * msPerBeat - offsetMs;
    if (lateMs > JUDGMENT_WINDOWS_MS.MISS) {
      note.status = 'missed';
      note.judgment = 'MISS';
      note.hitDeltaMs = lateMs;
      missed.push(note);
    }
  }

  return missed;
}

/**
 * 判定結果に応じてスコア・コンボ統計を更新する
 */
export function applyJudgmentToStats(
  stats: GameStats,
  judgment: JudgmentType,
  isBothHands: boolean,
): GameStats {
  if (judgment === 'MISS') {
    return {
      ...stats,
      combo: 0,
      miss: stats.miss + 1,
    };
  }

  const nextCombo = stats.combo + 1;
  const maxCombo = Math.max(stats.maxCombo, nextCombo);
  const base = judgment === 'PERFECT' ? 1000 : 500;
  const comboBonus = Math.min(nextCombo, 50) * (judgment === 'PERFECT' ? 20 : 10);
  const multiplier = isBothHands ? 1.25 : 1;
  const addScore = Math.round((base + comboBonus) * multiplier);

  return {
    ...stats,
    score: stats.score + addScore,
    combo: nextCombo,
    maxCombo,
    perfect: stats.perfect + (judgment === 'PERFECT' ? 1 : 0),
    good: stats.good + (judgment === 'GOOD' ? 1 : 0),
  };
}
