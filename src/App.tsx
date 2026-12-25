import { useCallback, useEffect, useRef, useState } from 'react';
import { LANE_DEFINITIONS, type DonkakaChartV1, type Lane } from 'donkaka-chart';
import { taikoAudio } from './audio/taikoAudio';
import { OrientationGuard } from './components/OrientationGuard';
import {
  PerspectiveStage,
  type PerspectiveStageHandle,
} from './components/PerspectiveStage';
import { TouchPads } from './components/TouchPads';
import { SAMPLE_CHARTS } from './data/charts';
import {
  applyJudgmentToStats,
  clampTimingOffsetMs,
  computeAccuracyPercent,
  computeClearRank,
  createInitialStats,
  createRuntimeNotes,
  getChartEndBeat,
  processTap,
  sweepMissedNotes,
  type ClearRank,
  type GameStats,
  type RuntimeNote,
} from './engine/gameEngine';

type GamePhase = 'ready' | 'playing' | 'finished';

interface TapDebugHitItem {
  id: number;
  lane: Lane;
  laneLabel: string;
  judgment: string;
  timingLabel: string;
  noteInfo: string;
}

interface DebugStatsState {
  emptyCount: number;
  lastEmptyInfo: string | null;
  hits: TapDebugHitItem[];
}

function createEmptyDebugState(): DebugStatsState {
  return {
    emptyCount: 0,
    lastEmptyInfo: null,
    hits: [],
  };
}

const OFFSET_STORAGE_KEY = 'donkaka-game:offset-ms:v1';
const BEST_SCORES_STORAGE_KEY = 'donkaka-game:best-scores:v1';

const RANK_LABELS: Record<ClearRank, string> = {
  S: '極・S',
  A: '優・A',
  B: '良・B',
  C: '可・C',
};

function loadTimingOffset(): number {
  try {
    const raw = localStorage.getItem(OFFSET_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampTimingOffsetMs(parsed) : 0;
  } catch {
    return 0;
  }
}

function loadBestScores(): Record<string, number> {
  try {
    const raw = localStorage.getItem(BEST_SCORES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}

const KEY_TO_LANE: Record<string, Lane> = {
  KeyD: 0,
  KeyF: 1,
  KeyJ: 2,
  KeyK: 3,
};

export function App() {
  const [selectedChartId, setSelectedChartId] = useState<string>(
    SAMPLE_CHARTS[0].meta.id,
  );
  const chart: DonkakaChartV1 =
    SAMPLE_CHARTS.find((c) => c.meta.id === selectedChartId) ?? SAMPLE_CHARTS[0];

  const [phase, setPhase] = useState<GamePhase>('ready');
  const [stats, setStats] = useState<GameStats>(createInitialStats);
  const [metronomeOn, setMetronomeOn] = useState(true);
  const [guideAudioOn, setGuideAudioOn] = useState(false);
  const [debugOverlayOn, setDebugOverlayOn] = useState(false);
  const [debugStats, setDebugStats] = useState<DebugStatsState>(
    createEmptyDebugState,
  );
  const [milestonePulseKey, setMilestonePulseKey] = useState(0);
  const [timingOffsetMs, setTimingOffsetMs] = useState<number>(loadTimingOffset);
  const [bestScores, setBestScores] =
    useState<Record<string, number>>(loadBestScores);
  const [isNewRecord, setIsNewRecord] = useState(false);
  const [progressRatio, setProgressRatio] = useState(0);
  const [pressedKeys, setPressedKeys] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);

  const stageRef = useRef<PerspectiveStageHandle>(null);
  const runtimeNotesRef = useRef<RuntimeNote[]>(createRuntimeNotes(chart));
  const songBeatRef = useRef<number>(-(chart.meta.countInBeats ?? 4));
  const countInRemainingRef = useRef<number>(chart.meta.countInBeats ?? 4);
  const startPerfMsRef = useRef<number>(0);
  const lastMetronomeBeatRef = useRef<number>(-999);
  const playedGuideIndicesRef = useRef<Set<number>>(new Set());

  const phaseRef = useRef<GamePhase>(phase);
  phaseRef.current = phase;
  const statsRef = useRef<GameStats>(stats);
  statsRef.current = stats;
  const metronomeRef = useRef(metronomeOn);
  metronomeRef.current = metronomeOn;
  const guideAudioRef = useRef(guideAudioOn);
  guideAudioRef.current = guideAudioOn;
  const debugOverlayRef = useRef(debugOverlayOn);
  debugOverlayRef.current = debugOverlayOn;
  const debugSeqRef = useRef(0);
  const timingOffsetRef = useRef(timingOffsetMs);
  timingOffsetRef.current = timingOffsetMs;
  const bestScoresRef = useRef(bestScores);
  bestScoresRef.current = bestScores;

  const adjustTimingOffset = (deltaMs: number) => {
    setTimingOffsetMs((prev) => {
      const next = clampTimingOffsetMs(prev + deltaMs);
      try {
        localStorage.setItem(OFFSET_STORAGE_KEY, String(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const resetChartState = useCallback((targetChart: DonkakaChartV1) => {
    const countIn = targetChart.meta.countInBeats ?? 4;
    runtimeNotesRef.current = createRuntimeNotes(targetChart);
    songBeatRef.current = -countIn;
    countInRemainingRef.current = countIn;
    lastMetronomeBeatRef.current = -countIn - 1;
    playedGuideIndicesRef.current = new Set();
    const initial = createInitialStats();
    statsRef.current = initial;
    setStats(initial);
    setMilestonePulseKey(0);
    setDebugStats(createEmptyDebugState());
    setIsNewRecord(false);
    setProgressRatio(0);
    stageRef.current?.clearEffects();
  }, []);

  const handleSelectChart = (nextId: string) => {
    const nextChart =
      SAMPLE_CHARTS.find((c) => c.meta.id === nextId) ?? SAMPLE_CHARTS[0];
    setSelectedChartId(nextChart.meta.id);
    setPhase('ready');
    resetChartState(nextChart);
  };

  const startGame = useCallback(async () => {
    await taikoAudio.resume();
    resetChartState(chart);
    startPerfMsRef.current = performance.now();
    setPhase('playing');
  }, [chart, resetChartState]);

  const stopGame = useCallback(() => {
    setPhase('ready');
    resetChartState(chart);
  }, [chart, resetChartState]);

  const handleHitLane = useCallback(
    (lane: Lane) => {
      taikoAudio.unlockSync();
      stageRef.current?.triggerLaneFlash(lane, 1.0);

      if (phaseRef.current !== 'playing') {
        taikoAudio.play(LANE_DEFINITIONS[lane].defaultSound);
        return;
      }

      const currentBeat = songBeatRef.current;
      const result = processTap(
        lane,
        currentBeat,
        chart.meta.bpm,
        runtimeNotesRef.current,
        timingOffsetRef.current,
      );

      if (debugOverlayRef.current) {
        const seq = ++debugSeqRef.current;
        const laneDef = LANE_DEFINITIONS[lane];
        if (
          result.matched &&
          result.note &&
          result.judgment &&
          result.deltaMs !== undefined
        ) {
          const rounded = Math.round(result.deltaMs);
          const dir = rounded < -3 ? 'EARLY' : rounded > 3 ? 'LATE' : 'JUST';
          const signed = rounded > 0 ? `+${rounded}` : `${rounded}`;
          const item: TapDebugHitItem = {
            id: seq,
            lane,
            laneLabel: laneDef.label,
            judgment: result.judgment,
            timingLabel: `${dir} ${signed}ms`,
            noteInfo: `${result.note.label}@b${result.note.beat}${result.isBothHands ? '[両]' : ''}`,
          };
          setDebugStats((prev) => ({
            ...prev,
            hits: [item, ...prev.hits].slice(0, 4),
          }));
        } else {
          const emptyInfo = `L${lane}(${laneDef.label}) @b${currentBeat.toFixed(2)}`;
          setDebugStats((prev) => ({
            ...prev,
            emptyCount: prev.emptyCount + 1,
            lastEmptyInfo: emptyInfo,
          }));
        }
      }

      if (result.matched && result.note && result.judgment) {
        taikoAudio.play(result.note.sound);
        stageRef.current?.spawnHitEffect(
          lane,
          result.judgment,
          result.isBothHands,
        );
        const nextStats = applyJudgmentToStats(
          statsRef.current,
          result.judgment,
          result.isBothHands,
        );
        statsRef.current = nextStats;
        setStats(nextStats);
        if (nextStats.combo > 0 && nextStats.combo % 10 === 0) {
          setMilestonePulseKey((k) => k + 1);
          stageRef.current?.spawnComboMilestone(nextStats.combo);
        }
      } else {
        taikoAudio.play(LANE_DEFINITIONS[lane].defaultSound);
      }
    },
    [chart.meta.bpm],
  );

  // メインゲームループ（時刻同期・クリック音・見逃し判定・終了判定）
  useEffect(() => {
    if (phase !== 'playing') return;

    const countIn = chart.meta.countInBeats ?? 4;
    const endBeat = getChartEndBeat(chart);
    const beatsPerSec = chart.meta.bpm / 60;
    const beatsPerMeasure = chart.meta.beatsPerMeasure || 4;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsedSec = (now - startPerfMsRef.current) / 1000;
      const beat = elapsedSec * beatsPerSec - countIn;
      songBeatRef.current = beat;
      countInRemainingRef.current = beat < 0 ? -beat : 0;

      // 拍クリック音（カウントイン中は常に、本編中は metronomeOn 時）
      const floorBeat = Math.floor(beat);
      if (floorBeat > lastMetronomeBeatRef.current && beat >= -countIn) {
        lastMetronomeBeatRef.current = floorBeat;
        const isCountIn = floorBeat < 0;
        if (isCountIn || metronomeRef.current) {
          const isMeasureHead =
            ((floorBeat % beatsPerMeasure) + beatsPerMeasure) % beatsPerMeasure ===
            0;
          taikoAudio.playClick(
            undefined,
            isMeasureHead,
            isCountIn ? 0.65 : 0.32,
          );
        }
      }

      // お手本ガイド音（ONの場合のみ自動発音）
      if (guideAudioRef.current) {
        for (const note of runtimeNotesRef.current) {
          if (
            note.beat <= beat &&
            !playedGuideIndicesRef.current.has(note.index)
          ) {
            playedGuideIndicesRef.current.add(note.index);
            taikoAudio.play(note.sound, undefined, 0.55);
          }
        }
      }

      // 見逃し（MISS）回収
      const missed = sweepMissedNotes(
        beat,
        chart.meta.bpm,
        runtimeNotesRef.current,
        timingOffsetRef.current,
      );
      if (missed.length > 0) {
        let nextStats = statsRef.current;
        for (const m of missed) {
          stageRef.current?.spawnHitEffect(m.lane, 'MISS');
          nextStats = applyJudgmentToStats(nextStats, 'MISS', m.isBothHands);
        }
        statsRef.current = nextStats;
        setStats(nextStats);
      }

      setProgressRatio(Math.max(0, Math.min(1, beat / endBeat)));

      if (beat >= endBeat) {
        const finalScore = statsRef.current.score;
        const prevBest = bestScoresRef.current[chart.meta.id] ?? 0;
        if (finalScore > prevBest && finalScore > 0) {
          const updated = {
            ...bestScoresRef.current,
            [chart.meta.id]: finalScore,
          };
          bestScoresRef.current = updated;
          setBestScores(updated);
          setIsNewRecord(true);
          try {
            localStorage.setItem(BEST_SCORES_STORAGE_KEY, JSON.stringify(updated));
          } catch {
            // ignore storage errors
          }
        }
        setPhase('finished');
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [phase, chart]);

  // PC キーボードテスト用（D / F / J / K + Space）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (phaseRef.current === 'playing') {
          stopGame();
        } else {
          void startGame();
        }
        return;
      }
      const lane = KEY_TO_LANE[e.code];
      if (lane !== undefined) {
        e.preventDefault();
        setPressedKeys((prev) => {
          const next: [boolean, boolean, boolean, boolean] = [...prev];
          next[lane] = true;
          return next;
        });
        handleHitLane(lane);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const lane = KEY_TO_LANE[e.code];
      if (lane !== undefined) {
        setPressedKeys((prev) => {
          const next: [boolean, boolean, boolean, boolean] = [...prev];
          next[lane] = false;
          return next;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleHitLane, startGame, stopGame]);

  const accuracy = computeAccuracyPercent(stats);
  const clearRank = computeClearRank(accuracy, stats.miss);

  return (
    <div className="game-shell">
      <OrientationGuard />

      <main className="play-area">
        <div className="stage-container">
          <PerspectiveStage
            ref={stageRef}
            chart={chart}
            runtimeNotesRef={runtimeNotesRef}
            songBeatRef={songBeatRef}
            isPlaying={phase === 'playing'}
            isFinished={phase === 'finished'}
            combo={stats.combo}
            countInRemainingRef={countInRemainingRef}
          />

          <TouchPads
            onHitLane={handleHitLane}
            externalPressedLanes={pressedKeys}
          />

          {/* 再生中のスリム上部HUD＆常時表示コンボ（中央上空・背景キャラ領域は開放） */}
          {phase === 'playing' && (
            <>
              <div className="progress-track" aria-hidden="true">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round(progressRatio * 100)}%` }}
                />
              </div>

              <div className="floating-hud">
                <div className="hud-corner hud-corner-left">
                  <button
                    type="button"
                    className="hud-pill-btn is-stop"
                    onClick={stopGame}
                  >
                    ■ 戻る
                  </button>
                  <button
                    type="button"
                    className={`hud-pill-btn ${metronomeOn ? 'is-on' : ''}`}
                    onClick={() => setMetronomeOn((v) => !v)}
                  >
                    拍音
                  </button>
                  <button
                    type="button"
                    className={`hud-pill-btn ${guideAudioOn ? 'is-on' : ''}`}
                    onClick={() => setGuideAudioOn((v) => !v)}
                  >
                    お手本
                  </button>
                </div>

                <div className="hud-corner hud-corner-right">
                  <div className="hud-stat hud-score-pill">
                    <span className="hud-stat-label">SCORE</span>
                    <span className="hud-stat-value">
                      {stats.score.toLocaleString()}
                    </span>
                  </div>
                  <div
                    key={milestonePulseKey}
                    className={`hud-stat combo-counter ${
                      stats.combo >= 10
                        ? 'is-fever'
                        : stats.combo >= 5
                          ? 'is-hot'
                          : stats.combo >= 1
                            ? 'is-active'
                            : ''
                    } ${milestonePulseKey > 0 && stats.combo > 0 && stats.combo % 10 === 0 ? 'is-milestone-pop' : ''}`}
                  >
                    <span className="hud-stat-label">COMBO</span>
                    <span className="hud-stat-value">{stats.combo}</span>
                  </div>
                </div>
              </div>

              {debugOverlayOn && (
                <div className="debug-overlay" aria-live="off">
                  <div className="debug-header-row">
                    <span className="debug-title">
                      判定 (補正 {timingOffsetMs > 0 ? `+${timingOffsetMs}` : timingOffsetMs}ms)
                    </span>
                    <span className="debug-empty-badge">
                      空振り {debugStats.emptyCount}回
                      {debugStats.lastEmptyInfo
                        ? ` (${debugStats.lastEmptyInfo})`
                        : ''}
                    </span>
                  </div>
                  <div className="debug-hits-list">
                    {debugStats.hits.length === 0 ? (
                      <div className="debug-line is-muted">ヒット待機中…</div>
                    ) : (
                      debugStats.hits.map((item) => (
                        <div
                          key={item.id}
                          className={`debug-line is-hit judgment-${item.judgment}`}
                        >
                          L{item.lane}({item.laneLabel}) {item.timingLabel} →{' '}
                          {item.noteInfo} [{item.judgment}]
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {phase === 'ready' && (
            <div className="stage-overlay">
              <div className="ready-card">
                <div className="ready-top-row">
                  <span className="brand-badge">DONKAKA</span>
                  <div className="ready-toggles">
                    <button
                      type="button"
                      className={`hud-pill-btn ${metronomeOn ? 'is-on' : ''}`}
                      onClick={() => setMetronomeOn((v) => !v)}
                    >
                      拍音 {metronomeOn ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      className={`hud-pill-btn ${guideAudioOn ? 'is-on' : ''}`}
                      onClick={() => setGuideAudioOn((v) => !v)}
                    >
                      お手本 {guideAudioOn ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      className={`hud-pill-btn ${debugOverlayOn ? 'is-on' : ''}`}
                      onClick={() => setDebugOverlayOn((v) => !v)}
                    >
                      デバッグ {debugOverlayOn ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>

                <div className="song-pills" role="tablist" aria-label="曲選択">
                  {SAMPLE_CHARTS.map((item) => {
                    const best = bestScores[item.meta.id];
                    return (
                      <button
                        key={item.meta.id}
                        type="button"
                        className={`song-pill ${item.meta.id === chart.meta.id ? 'is-selected' : ''}`}
                        onClick={() => handleSelectChart(item.meta.id)}
                      >
                        <span className="song-pill-title">
                          {item.meta.title}
                        </span>
                        <span className="song-bpm">
                          BPM {item.meta.bpm}
                          {best ? ` · BEST ${best.toLocaleString()}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="ready-action-row">
                  <button
                    type="button"
                    className="big-start-btn"
                    onClick={() => void startGame()}
                  >
                    スタート！
                  </button>
                  <div
                    className="offset-stepper"
                    title="Bluetoothや端末ごとの音ズレ補正（遅く感じる時は+）"
                  >
                    <span className="offset-label">判定補正</span>
                    <button
                      type="button"
                      className="offset-btn"
                      onClick={() => adjustTimingOffset(-10)}
                      aria-label="判定を10ms早くする"
                    >
                      −
                    </button>
                    <span className="offset-value">
                      {timingOffsetMs > 0 ? `+${timingOffsetMs}` : timingOffsetMs}
                      ms
                    </span>
                    <button
                      type="button"
                      className="offset-btn"
                      onClick={() => adjustTimingOffset(10)}
                      aria-label="判定を10ms遅くする"
                    >
                      ＋
                    </button>
                  </div>
                </div>

                <p className="ready-hint">
                  判定ライン付近の4レーンを直接タップ（両手同時押しOK）／ PC: D・F・J・K
                </p>
              </div>
            </div>
          )}

          {phase === 'finished' && (
            <div className="stage-overlay">
              <div className="result-card">
                <div className="result-header">
                  <span className={`rank-badge rank-${clearRank}`}>
                    {RANK_LABELS[clearRank]}
                  </span>
                  <h2>{chart.meta.title}</h2>
                  {isNewRecord && (
                    <span className="new-record-badge">NEW RECORD!</span>
                  )}
                </div>
                <div className="result-score-row">
                  <div>
                    <span className="res-label">SCORE</span>
                    <strong className="res-big">
                      {stats.score.toLocaleString()}
                    </strong>
                  </div>
                  <div>
                    <span className="res-label">MAX COMBO</span>
                    <strong className="res-big">{stats.maxCombo}</strong>
                  </div>
                  <div>
                    <span className="res-label">ACCURACY</span>
                    <strong className="res-big">{accuracy}%</strong>
                  </div>
                </div>
                <div className="result-breakdown">
                  <span className="bd-perfect">PERFECT {stats.perfect}</span>
                  <span className="bd-good">GOOD {stats.good}</span>
                  <span className="bd-miss">MISS {stats.miss}</span>
                </div>
                <div className="result-actions">
                  <button
                    type="button"
                    className="big-start-btn"
                    onClick={() => void startGame()}
                  >
                    もう一回！
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={stopGame}
                  >
                    曲選択へ
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
