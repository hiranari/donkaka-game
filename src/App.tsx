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
  createInitialStats,
  createRuntimeNotes,
  getChartEndBeat,
  processTap,
  sweepMissedNotes,
  type GameStats,
  type RuntimeNote,
} from './engine/gameEngine';

type GamePhase = 'ready' | 'playing' | 'finished';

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
  const metronomeRef = useRef(metronomeOn);
  metronomeRef.current = metronomeOn;
  const guideAudioRef = useRef(guideAudioOn);
  guideAudioRef.current = guideAudioOn;

  const resetChartState = useCallback((targetChart: DonkakaChartV1) => {
    const countIn = targetChart.meta.countInBeats ?? 4;
    runtimeNotesRef.current = createRuntimeNotes(targetChart);
    songBeatRef.current = -countIn;
    countInRemainingRef.current = countIn;
    lastMetronomeBeatRef.current = -countIn - 1;
    playedGuideIndicesRef.current = new Set();
    setStats(createInitialStats());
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

      const result = processTap(
        lane,
        songBeatRef.current,
        chart.meta.bpm,
        runtimeNotesRef.current,
      );

      if (result.matched && result.note && result.judgment) {
        taikoAudio.play(result.note.sound);
        stageRef.current?.spawnHitEffect(
          lane,
          result.judgment,
          result.isBothHands,
        );
        const judgment = result.judgment;
        const bothHands = result.isBothHands;
        setStats((prev) => applyJudgmentToStats(prev, judgment, bothHands));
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
      );
      if (missed.length > 0) {
        for (const m of missed) {
          stageRef.current?.spawnHitEffect(m.lane, 'MISS');
        }
        setStats((prev) => {
          let next = prev;
          for (const m of missed) {
            next = applyJudgmentToStats(next, 'MISS', m.isBothHands);
          }
          return next;
        });
      }

      setProgressRatio(Math.max(0, Math.min(1, beat / endBeat)));

      if (beat >= endBeat) {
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

  const totalJudged = stats.perfect + stats.good + stats.miss;
  const accuracy =
    totalJudged > 0
      ? Math.round(((stats.perfect + stats.good * 0.5) / totalJudged) * 100)
      : 100;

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

          {/* 再生中のみ上端プログレス＆左右コーナーに最小限のフローティングHUD（中央上空は将来の背景キャラ用に開放） */}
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
                  <div className="hud-stat">
                    <span className="hud-stat-label">SCORE</span>
                    <span className="hud-stat-value">
                      {stats.score.toLocaleString()}
                    </span>
                  </div>
                  <div
                    className={`hud-stat ${stats.combo >= 5 ? 'is-hot' : ''}`}
                  >
                    <span className="hud-stat-label">COMBO</span>
                    <span className="hud-stat-value">{stats.combo}</span>
                  </div>
                </div>
              </div>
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
                  </div>
                </div>

                <div className="song-pills" role="tablist" aria-label="曲選択">
                  {SAMPLE_CHARTS.map((item) => (
                    <button
                      key={item.meta.id}
                      type="button"
                      className={`song-pill ${item.meta.id === chart.meta.id ? 'is-selected' : ''}`}
                      onClick={() => handleSelectChart(item.meta.id)}
                    >
                      <span className="song-pill-title">{item.meta.title}</span>
                      <span className="song-bpm">BPM {item.meta.bpm}</span>
                    </button>
                  ))}
                </div>

                <div className="ready-action-row">
                  <button
                    type="button"
                    className="big-start-btn"
                    onClick={() => void startGame()}
                  >
                    スタート！
                  </button>
                  <span className="ready-meta-inline">
                    {chart.notes.length}打 / 約{chart.meta.durationSec ?? 20}秒
                  </span>
                </div>

                <p className="ready-hint">
                  下の4パッドをタップ（両手同時押しOK）／ PC: D・F・J・K
                </p>
              </div>
            </div>
          )}

          {phase === 'finished' && (
            <div className="stage-overlay">
              <div className="result-card">
                <div className="result-header">
                  <span className="ready-tag">おつかれさま！</span>
                  <h2>{chart.meta.title}</h2>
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

        <TouchPads onHitLane={handleHitLane} externalPressedLanes={pressedKeys} />
      </main>
    </div>
  );
}

export default App;
