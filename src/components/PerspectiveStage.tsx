import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  LANE_DEFINITIONS,
  type DonkakaChartV1,
  type Lane,
} from 'donkaka-chart';
import type { JudgmentType, RuntimeNote } from '../engine/gameEngine';
import {
  createInitialPerformersState,
  drawFestivalLanterns,
  drawStagePerformers,
  findActiveCue,
  resolvePerformerPose,
  stepPerformersState,
  triggerPerformerReaction,
  triggerPerformerStrike,
} from './stageCharacters';

export interface PerspectiveStageHandle {
  triggerLaneFlash: (lane: Lane, strength?: number) => void;
  spawnHitEffect: (
    lane: Lane,
    judgment: JudgmentType,
    isBothHands?: boolean,
  ) => void;
  spawnComboMilestone: (combo: number) => void;
  clearEffects: () => void;
}

interface Props {
  chart: DonkakaChartV1;
  runtimeNotesRef: React.MutableRefObject<RuntimeNote[]>;
  songBeatRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  isFinished: boolean;
  combo: number;
  countInRemainingRef: React.MutableRefObject<number>;
}

interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

interface RingWave {
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FloatingJudgment {
  x: number;
  y: number;
  text: string;
  subText?: string;
  color: string;
  life: number;
  maxLife: number;
}

interface NoteGroupRender {
  beat: number;
  notes: RuntimeNote[];
  isBothHands: boolean;
  minLane: Lane;
  maxLane: Lane;
}

const LOOKAHEAD_BEATS = 4.25;
const PAST_BEATS = 0.35;
const PERSPECTIVE_K = 2.4;

function projectDepth(z: number): { t: number; scale: number } {
  const minProj = 1 / (1 + PERSPECTIVE_K);
  const raw = 1 / (1 + Math.max(-0.15, z) * PERSPECTIVE_K);
  const t = (raw - minProj) / (1 - minProj);
  const scale = 0.28 + 0.72 * t;
  return { t, scale };
}

function getStageGeometry(width: number, height: number) {
  const horizonY = height * 0.12;
  const judgeY = height * 0.75;
  const bottomWidth = Math.min(width * 0.8, height * 2.35);
  const apronWidth = width;
  const centerX = width * 0.5;
  return { horizonY, judgeY, bottomWidth, apronWidth, centerX };
}

function getLaneCenterX(
  lane: number,
  z: number,
  width: number,
  height: number,
): { x: number; y: number; scale: number; laneW: number } {
  const { horizonY, judgeY, bottomWidth, centerX } = getStageGeometry(
    width,
    height,
  );
  const { t, scale } = projectDepth(z);
  const y = horizonY + (judgeY - horizonY) * t;
  const totalW = bottomWidth * scale;
  const laneW = totalW / 4;
  const x = centerX + (lane - 1.5) * laneW;
  return { x, y, scale, laneW };
}

function groupVisibleNotes(
  notes: readonly RuntimeNote[],
  currentBeat: number,
): NoteGroupRender[] {
  const groups: NoteGroupRender[] = [];
  for (const note of notes) {
    if (note.status === 'hit') continue;
    const diff = note.beat - currentBeat;
    if (diff < -PAST_BEATS || diff > LOOKAHEAD_BEATS) continue;

    const last = groups[groups.length - 1];
    if (last && Math.abs(last.beat - note.beat) < 0.001) {
      last.notes.push(note);
      if (note.lane < last.minLane) last.minLane = note.lane;
      if (note.lane > last.maxLane) last.maxLane = note.lane;
      const hasLeft = last.notes.some((n) => n.lane <= 1);
      const hasRight = last.notes.some((n) => n.lane >= 2);
      last.isBothHands = hasLeft && hasRight;
    } else {
      groups.push({
        beat: note.beat,
        notes: [note],
        isBothHands: false,
        minLane: note.lane,
        maxLane: note.lane,
      });
    }
  }
  return groups;
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  radius: number,
) {
  const x = cx - w / 2;
  const y = cy - h / 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

export const PerspectiveStage = forwardRef<PerspectiveStageHandle, Props>(
  function PerspectiveStage(
    {
      chart,
      runtimeNotesRef,
      songBeatRef,
      isPlaying,
      isFinished,
      combo,
      countInRemainingRef,
    },
    ref,
  ) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const sizeRef = useRef({ width: 800, height: 320 });
    const laneFlashRef = useRef<[number, number, number, number]>([0, 0, 0, 0]);
    const particlesRef = useRef<FireworkParticle[]>([]);
    const ringsRef = useRef<RingWave[]>([]);
    const popupsRef = useRef<FloatingJudgment[]>([]);
    const performersRef = useRef(createInitialPerformersState());
    const chartRef = useRef(chart);
    const isPlayingRef = useRef(isPlaying);
    const isFinishedRef = useRef(isFinished);
    const comboRef = useRef(combo);

    useEffect(() => {
      chartRef.current = chart;
    }, [chart]);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
    }, [isPlaying]);

    useEffect(() => {
      isFinishedRef.current = isFinished;
    }, [isFinished]);

    useEffect(() => {
      comboRef.current = combo;
    }, [combo]);

    useImperativeHandle(ref, () => ({
      triggerLaneFlash(lane: Lane, strength = 1) {
        laneFlashRef.current[lane] = Math.max(
          laneFlashRef.current[lane],
          Math.min(1.2, strength),
        );
        triggerPerformerStrike(performersRef.current, lane);
      },
      spawnHitEffect(
        lane: Lane,
        judgment: JudgmentType,
        isBothHands = false,
      ) {
        triggerPerformerReaction(performersRef.current, lane, judgment);
        const { width, height } = sizeRef.current;
        const { x, y, laneW } = getLaneCenterX(lane, 0, width, height);
        const laneDef = LANE_DEFINITIONS[lane];

        if (judgment === 'MISS') {
          popupsRef.current.push({
            x,
            y: y - laneW * 0.25,
            text: 'MISS',
            color: '#9ca3af',
            life: 0,
            maxLife: 0.45,
          });
          return;
        }

        const isPerfect = judgment === 'PERFECT';
        const sparkCount = isPerfect ? (isBothHands ? 28 : 20) : 11;
        const palette = isPerfect
          ? ['#ffd166', '#ffef9f', laneDef.color, laneDef.glowColor, '#ffffff']
          : [laneDef.color, laneDef.glowColor, '#e2e8f0'];

        for (let i = 0; i < sparkCount; i++) {
          const angle =
            (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.35;
          const speed =
            (isPerfect ? 150 : 95) + Math.random() * (isPerfect ? 210 : 120);
          particlesRef.current.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - (isPerfect ? 55 : 25),
            radius: (isPerfect ? 3.4 : 2.5) + Math.random() * 2.5,
            color: palette[i % palette.length],
            life: 0,
            maxLife: (isPerfect ? 0.52 : 0.38) + Math.random() * 0.16,
          });
        }

        ringsRef.current.push({
          x,
          y,
          startRadius: laneW * 0.2,
          endRadius: laneW * (isPerfect ? 0.72 : 0.5),
          color: isPerfect ? '#ffd166' : laneDef.glowColor,
          life: 0,
          maxLife: isPerfect ? 0.34 : 0.24,
        });

        popupsRef.current.push({
          x,
          y: y - laneW * 0.32,
          text: isPerfect ? 'PERFECT!' : 'GOOD',
          subText: isBothHands && isPerfect ? '両手！' : undefined,
          color: isPerfect ? '#ffd166' : '#7dd3fc',
          life: 0,
          maxLife: isPerfect ? 0.55 : 0.42,
        });
      },
      spawnComboMilestone(milestoneCombo: number) {
        const { width, height } = sizeRef.current;
        const burstY = height * 0.21;
        const palette = ['#ffffff', '#ffd166', '#ffef9f', '#ff4d6d', '#72efdd'];
        for (const bx of [width * 0.16, width * 0.84]) {
          // 外側・内側の二重衝撃波リング
          ringsRef.current.push({
            x: bx,
            y: burstY,
            startRadius: 6,
            endRadius: Math.min(width, height) * 0.28,
            color: '#ffd166',
            life: 0,
            maxLife: 0.72,
          });
          ringsRef.current.push({
            x: bx,
            y: burstY,
            startRadius: 4,
            endRadius: Math.min(width, height) * 0.16,
            color: '#ffffff',
            life: 0,
            maxLife: 0.48,
          });
          // 外側の大きな花火スパーク
          for (let i = 0; i < 28; i++) {
            const angle = (Math.PI * 2 * i) / 28 + (Math.random() - 0.5) * 0.2;
            const speed = 105 + Math.random() * 195;
            particlesRef.current.push({
              x: bx,
              y: burstY,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed - 48,
              radius: 4.2 + Math.random() * 3.2,
              color: palette[i % palette.length],
              life: 0,
              maxLife: 1.0 + Math.random() * 0.28,
            });
          }
          // 中心の明るい芯スパーク
          for (let i = 0; i < 12; i++) {
            const angle = (Math.PI * 2 * i) / 12 + Math.random() * 0.25;
            const speed = 45 + Math.random() * 75;
            particlesRef.current.push({
              x: bx,
              y: burstY,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed - 20,
              radius: 3.5 + Math.random() * 2,
              color: '#ffffff',
              life: 0,
              maxLife: 0.65 + Math.random() * 0.2,
            });
          }
        }
        // レーン中央のノーツ先読みを邪魔しないよう右上余白側にポップアップ
        popupsRef.current.push({
          x: width * 0.84,
          y: Math.min(height * 0.34, burstY + 42),
          text: `${milestoneCombo} COMBO!`,
          subText: '絶好調！',
          color: '#ffd166',
          life: 0,
          maxLife: 1.0,
        });
      },
      clearEffects() {
        laneFlashRef.current = [0, 0, 0, 0];
        particlesRef.current = [];
        ringsRef.current = [];
        popupsRef.current = [];
        performersRef.current = createInitialPerformersState();
      },
    }));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const updateSize = () => {
        const parent = canvas.parentElement;
        if (!parent) return;
        const rect = parent.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.floor(rect.width);
        const h = Math.floor(rect.height);
        const targetW = Math.floor(w * dpr);
        const targetH = Math.floor(h * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        sizeRef.current = { width: w, height: h };
      };

      let orientationTimers: number[] = [];
      const handleOrientationOrResize = () => {
        updateSize();
        orientationTimers.forEach((id) => window.clearTimeout(id));
        orientationTimers = [
          window.setTimeout(updateSize, 120),
          window.setTimeout(updateSize, 320),
        ];
      };

      updateSize();
      const observer = new ResizeObserver(updateSize);
      if (canvas.parentElement) {
        observer.observe(canvas.parentElement);
      }
      window.addEventListener('resize', handleOrientationOrResize);
      window.addEventListener('orientationchange', handleOrientationOrResize);
      window.visualViewport?.addEventListener('resize', updateSize);

      let rafId = 0;
      let lastTime = performance.now();

      const render = (now: number) => {
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const { width: W, height: H } = sizeRef.current;
        const { horizonY, judgeY, bottomWidth, apronWidth, centerX } =
          getStageGeometry(W, H);
        const currentBeat = songBeatRef.current;
        const activeChart = chartRef.current;
        const farScale = projectDepth(1).scale;
        const topWidth = bottomWidth * farScale;
        const bottomLeft = centerX - bottomWidth / 2;
        const topLeft = centerX - topWidth / 2;
        const apronLeft = centerX - apronWidth / 2;

        stepPerformersState(performersRef.current, dt);
        const activeCue = isPlayingRef.current
          ? findActiveCue(activeChart.cues, currentBeat)
          : undefined;
        const performerPose = resolvePerformerPose(
          isPlayingRef.current,
          isFinishedRef.current,
          activeCue,
          countInRemainingRef.current,
        );

        // 1. 背景（夜のお祭りステージ）
        const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
        bgGrad.addColorStop(0, '#090717');
        bgGrad.addColorStop(0.45, '#130d26');
        bgGrad.addColorStop(1, '#1a0e22');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // 遠くの地平線グロー
        const horizonGlow = ctx.createRadialGradient(
          centerX,
          horizonY,
          8,
          centerX,
          horizonY,
          bottomWidth * 0.45,
        );
        horizonGlow.addColorStop(0, 'rgba(255, 138, 76, 0.25)');
        horizonGlow.addColorStop(0.55, 'rgba(230, 57, 70, 0.08)');
        horizonGlow.addColorStop(1, 'rgba(13, 10, 26, 0)');
        ctx.fillStyle = horizonGlow;
        ctx.fillRect(0, 0, W, H);

        // 1b. 背景の提灯＆左右お祭りマスコット（レーンより奥・袖に配置）
        drawFestivalLanterns({
          ctx,
          width: W,
          height: H,
          horizonY,
          centerX,
          topWidth,
          bottomWidth,
          currentBeat,
          isPlaying: isPlayingRef.current,
          combo: comboRef.current,
        });

        drawStagePerformers({
          ctx,
          width: W,
          height: H,
          horizonY,
          judgeY,
          centerX,
          bottomWidth,
          currentBeat,
          isPlaying: isPlayingRef.current,
          pose: performerPose,
          activeCue,
          state: performersRef.current,
          combo: comboRef.current,
        });

        // 2. 奥行き4レーンの台形背景＆直接タップ領域エプロン
        ctx.beginPath();
        ctx.moveTo(topLeft, horizonY);
        ctx.lineTo(topLeft + topWidth, horizonY);
        ctx.lineTo(bottomLeft + bottomWidth, judgeY);
        ctx.lineTo(apronLeft + apronWidth, H);
        ctx.lineTo(apronLeft, H);
        ctx.lineTo(bottomLeft, judgeY);
        ctx.closePath();
        ctx.fillStyle = 'rgba(14, 12, 28, 0.88)';
        ctx.fill();

        for (let i = 0; i < 4; i++) {
          const laneDef = LANE_DEFINITIONS[i];
          const flash = laneFlashRef.current[i];
          if (flash > 0) {
            laneFlashRef.current[i] = Math.max(0, flash - dt * 4.4);
          }

          const tl = topLeft + (topWidth / 4) * i;
          const tr = topLeft + (topWidth / 4) * (i + 1);
          const jl = bottomLeft + (bottomWidth / 4) * i;
          const jr = bottomLeft + (bottomWidth / 4) * (i + 1);
          const al = apronLeft + (apronWidth / 4) * i;
          const ar = apronLeft + (apronWidth / 4) * (i + 1);

          // 上段ハイウェイ（horizonY -> judgeY）の色帯＋タップ発光ビーム
          ctx.beginPath();
          ctx.moveTo(tl, horizonY);
          ctx.lineTo(tr, horizonY);
          ctx.lineTo(jr, judgeY);
          ctx.lineTo(jl, judgeY);
          ctx.closePath();
          const baseAlpha = i === 1 || i === 2 ? 0.08 : 0.055;
          ctx.fillStyle = hexToRgba(laneDef.color, baseAlpha + flash * 0.42);
          ctx.fill();

          // 下段ダイレクトタップ領域（judgeY -> H）の色帯＋強いタップフィードバック
          ctx.beginPath();
          ctx.moveTo(jl, judgeY);
          ctx.lineTo(jr, judgeY);
          ctx.lineTo(ar, H);
          ctx.lineTo(al, H);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(
            flash > 0.1 ? laneDef.glowColor : laneDef.color,
            0.12 + flash * 0.44,
          );
          ctx.fill();

          // 下端のレーン識別アクセントバー
          ctx.fillStyle = hexToRgba(
            flash > 0.1 ? '#ffffff' : laneDef.color,
            0.45 + flash * 0.55,
          );
          ctx.fillRect(al + 2, H - 4, ar - al - 4, 4);

          // レーン境界線（上段〜下段タップ領域まで一気通貫）
          ctx.strokeStyle =
            i === 2
              ? 'rgba(255, 224, 130, 0.46)'
              : 'rgba(255, 255, 255, 0.18)';
          ctx.lineWidth = i === 2 ? 2.2 : 1.2;
          ctx.beginPath();
          ctx.moveTo(tl, horizonY);
          ctx.lineTo(jl, judgeY);
          ctx.lineTo(al, H);
          ctx.stroke();
        }

        // 外枠（左端・右端）
        ctx.strokeStyle = 'rgba(255, 215, 130, 0.38)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(topLeft, horizonY);
        ctx.lineTo(bottomLeft, judgeY);
        ctx.lineTo(apronLeft, H);
        ctx.moveTo(topLeft + topWidth, horizonY);
        ctx.lineTo(bottomLeft + bottomWidth, judgeY);
        ctx.lineTo(apronLeft + apronWidth, H);
        ctx.stroke();

        // 3. 拍線・小節線（奥行きスクロール）
        const beatsPerMeasure = activeChart.meta.beatsPerMeasure || 4;
        const firstBeat = Math.floor(currentBeat);
        const lastBeat = Math.ceil(currentBeat + LOOKAHEAD_BEATS);
        for (let b = firstBeat; b <= lastBeat; b++) {
          const z = (b - currentBeat) / LOOKAHEAD_BEATS;
          if (z < -0.05 || z > 1) continue;
          const { t, scale } = projectDepth(z);
          const y = horizonY + (judgeY - horizonY) * t;
          const lineW = bottomWidth * scale;
          const isMeasure = ((b % beatsPerMeasure) + beatsPerMeasure) % beatsPerMeasure === 0;

          ctx.strokeStyle = isMeasure
            ? 'rgba(255, 220, 140, 0.42)'
            : 'rgba(255, 255, 255, 0.11)';
          ctx.lineWidth = isMeasure ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(centerX - lineW / 2, y);
          ctx.lineTo(centerX + lineW / 2, y);
          ctx.stroke();
        }

        // 4. 判定ラインと4つの打面ターゲットリング
        ctx.strokeStyle = 'rgba(255, 232, 165, 0.88)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(centerX - bottomWidth / 2, judgeY);
        ctx.lineTo(centerX + bottomWidth / 2, judgeY);
        ctx.stroke();

        for (let i = 0; i < 4; i++) {
          const laneDef = LANE_DEFINITIONS[i];
          const { x, y, laneW } = getLaneCenterX(i, 0, W, H);
          const flash = laneFlashRef.current[i];
          const r = Math.min(laneW * 0.34, H * 0.11);

          // ターゲット楕円（奥行きパース表現）
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(1, 0.56);

          ctx.beginPath();
          ctx.arc(0, 0, r * (1 + flash * 0.14), 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(laneDef.color, 0.16 + flash * 0.45);
          ctx.fill();
          ctx.lineWidth = 2.5 + flash * 2;
          ctx.strokeStyle = flash > 0.15 ? '#ffffff' : laneDef.glowColor;
          ctx.stroke();
          ctx.restore();

          // レーン位置ラベル（判定ライン下の直接タップ領域内に控えめに表示）
          const labelFontSize = Math.max(10, Math.min(14, laneW * 0.12));
          const apronCenterX = apronLeft + (apronWidth / 4) * (i + 0.5);
          const labelY = Math.min(H - labelFontSize - 10, y + r * 0.72);
          ctx.fillStyle =
            flash > 0.15
              ? 'rgba(255, 255, 255, 0.96)'
              : 'rgba(255, 255, 255, 0.55)';
          ctx.font = `800 ${labelFontSize}px "Noto Sans JP", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(laneDef.label, apronCenterX, labelY);
        }

        // 5. ノーツ＆「両手！」橋渡しライン描画（遠い順＝奥から手前へ）
        const visibleGroups = groupVisibleNotes(
          runtimeNotesRef.current,
          currentBeat,
        ).sort((a, b) => b.beat - a.beat);

        for (const group of visibleGroups) {
          const z = (group.beat - currentBeat) / LOOKAHEAD_BEATS;
          const alpha =
            z < 0
              ? Math.max(0, 1 + z / (PAST_BEATS / LOOKAHEAD_BEATS))
              : z > 0.85
                ? Math.max(0, (1 - z) / 0.15)
                : 1;
          if (alpha <= 0.02) continue;

          ctx.save();
          ctx.globalAlpha = alpha;

          // 5a. 両手同時打ちの橋渡しライン
          if (group.isBothHands) {
            const leftPos = getLaneCenterX(group.minLane, z, W, H);
            const rightPos = getLaneCenterX(group.maxLane, z, W, H);
            const barH = Math.max(5, leftPos.laneW * 0.12);

            const bridgeGrad = ctx.createLinearGradient(
              leftPos.x,
              leftPos.y,
              rightPos.x,
              rightPos.y,
            );
            bridgeGrad.addColorStop(0, '#72efdd');
            bridgeGrad.addColorStop(0.5, '#ffd166');
            bridgeGrad.addColorStop(1, '#ff758f');

            ctx.strokeStyle = 'rgba(255, 244, 179, 0.9)';
            ctx.lineWidth = barH + 4;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(leftPos.x, leftPos.y);
            ctx.lineTo(rightPos.x, rightPos.y);
            ctx.stroke();

            ctx.strokeStyle = bridgeGrad;
            ctx.lineWidth = barH;
            ctx.beginPath();
            ctx.moveTo(leftPos.x, leftPos.y);
            ctx.lineTo(rightPos.x, rightPos.y);
            ctx.stroke();

            // 橋渡し中央に「両手！」バッジ
            const midX = (leftPos.x + rightPos.x) / 2;
            const midY = leftPos.y - Math.max(18, leftPos.laneW * 0.34);
            const pillW = Math.max(46, leftPos.laneW * 0.66);
            const pillH = Math.max(18, leftPos.laneW * 0.24);
            drawRoundedPill(ctx, midX, midY, pillW, pillH, pillH / 2);
            ctx.fillStyle = '#ffd166';
            ctx.fill();
            ctx.strokeStyle = '#4a1c00';
            ctx.lineWidth = 1.5;
            ctx.stroke();

            ctx.fillStyle = '#2d0c00';
            ctx.font = `900 ${Math.max(10, Math.round(pillH * 0.62))}px "Noto Sans JP", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('両手！', midX, midY + 0.5);
          }

          // 5b. 各レーンのノーツ本体
          for (const note of group.notes) {
            const laneDef = LANE_DEFINITIONS[note.lane];
            const { x, y, laneW } = getLaneCenterX(note.lane, z, W, H);
            const radius = Math.min(laneW * 0.34, H * 0.115);
            const isMissed = note.status === 'missed';

            ctx.save();
            ctx.translate(x, y);
            if (isMissed) {
              ctx.globalAlpha *= 0.4;
            }

            if (laneDef.position === '面') {
              // 面打ち（ドン/ド）：力強い太鼓の丸型ノーツ（手前パース楕円）
              ctx.save();
              ctx.scale(1, 0.72);
              ctx.beginPath();
              ctx.arc(0, 0, radius, 0, Math.PI * 2);
              const grad = ctx.createRadialGradient(
                0,
                -radius * 0.25,
                radius * 0.1,
                0,
                0,
                radius,
              );
              grad.addColorStop(0, '#fff7ed');
              grad.addColorStop(0.28, laneDef.glowColor);
              grad.addColorStop(1, laneDef.color);
              ctx.fillStyle = grad;
              ctx.fill();

              ctx.lineWidth = Math.max(2, radius * 0.14);
              ctx.strokeStyle = note.isBothHands ? '#ffd166' : '#ffffff';
              ctx.stroke();
              ctx.restore();
            } else {
              // フチ打ち（カ/カッ）：エッジ感のある八角/ダイヤリムノーツ
              ctx.save();
              ctx.scale(1, 0.76);
              const r = radius * 0.94;
              ctx.beginPath();
              ctx.moveTo(0, -r);
              ctx.lineTo(r * 0.95, 0);
              ctx.lineTo(0, r);
              ctx.lineTo(-r * 0.95, 0);
              ctx.closePath();
              ctx.fillStyle = laneDef.color;
              ctx.fill();
              ctx.lineWidth = Math.max(2, radius * 0.14);
              ctx.strokeStyle = note.isBothHands ? '#ffd166' : '#ffffff';
              ctx.stroke();
              ctx.restore();
            }

            // ノーツ内の口唱歌（「ドン」「カ」等）
            const labelSize = Math.max(10, Math.round(radius * 0.72));
            ctx.fillStyle = '#140c1c';
            ctx.font = `900 ${labelSize}px "Noto Sans JP", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = Math.max(2, labelSize * 0.18);
            ctx.strokeText(note.label, 0, 1);
            ctx.fillStyle = '#180c18';
            ctx.fillText(note.label, 0, 1);

            // 片手ノーツには「左」「右」バッジを上部に添えて直感ナビ
            if (!note.isBothHands && radius >= 11) {
              const badgeR = Math.max(8, radius * 0.44);
              const by = -radius * 0.72 - badgeR * 0.3;
              ctx.beginPath();
              ctx.arc(0, by, badgeR, 0, Math.PI * 2);
              ctx.fillStyle = laneDef.hand === 'L' ? '#1d4ed8' : '#b91c1c';
              ctx.fill();
              ctx.lineWidth = 1.5;
              ctx.strokeStyle = '#ffffff';
              ctx.stroke();

              ctx.fillStyle = '#ffffff';
              ctx.font = `800 ${Math.max(8, Math.round(badgeR * 1.15))}px "Noto Sans JP", sans-serif`;
              ctx.fillText(laneDef.handLabel, 0, by + 0.5);
            }

            ctx.restore();
          }

          ctx.restore();
        }

        // 6. 衝撃波リング更新・描画
        const nextRings: RingWave[] = [];
        for (const ring of ringsRef.current) {
          ring.life += dt;
          if (ring.life >= ring.maxLife) continue;
          nextRings.push(ring);

          const p = ring.life / ring.maxLife;
          const r =
            ring.startRadius + (ring.endRadius - ring.startRadius) * (1 - (1 - p) ** 2);
          ctx.save();
          ctx.translate(ring.x, ring.y);
          ctx.scale(1, 0.58);
          ctx.globalAlpha = 1 - p;
          ctx.strokeStyle = ring.color;
          ctx.lineWidth = 4 * (1 - p) + 1;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        ringsRef.current = nextRings;

        // 7. 花火パーティクル更新・描画
        const nextParticles: FireworkParticle[] = [];
        for (const pt of particlesRef.current) {
          pt.life += dt;
          if (pt.life >= pt.maxLife) continue;
          nextParticles.push(pt);

          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.vy += 320 * dt; // 軽い重力で花火らしい放物線
          pt.vx *= 0.96;

          const p = pt.life / pt.maxLife;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p * p);
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.radius * (1 - p * 0.5), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        particlesRef.current = nextParticles;

        // 8. 判定テキスト（PERFECT! / GOOD / MISS）
        const nextPopups: FloatingJudgment[] = [];
        for (const pop of popupsRef.current) {
          pop.life += dt;
          if (pop.life >= pop.maxLife) continue;
          nextPopups.push(pop);

          const p = pop.life / pop.maxLife;
          const yOffset = -p * 34;
          const popScale = p < 0.18 ? 0.8 + (p / 0.18) * 0.32 : 1.12 - p * 0.12;
          ctx.save();
          ctx.translate(pop.x, pop.y + yOffset);
          ctx.scale(popScale, popScale);
          ctx.globalAlpha = p > 0.65 ? Math.max(0, (1 - p) / 0.35) : 1;
          ctx.font = '900 20px "Noto Sans JP", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 4;
          ctx.strokeStyle = 'rgba(10, 6, 20, 0.9)';
          ctx.strokeText(pop.text, 0, 0);
          ctx.fillStyle = pop.color;
          ctx.fillText(pop.text, 0, 0);

          if (pop.subText) {
            ctx.font = '800 13px "Noto Sans JP", sans-serif';
            ctx.strokeText(pop.subText, 0, -22);
            ctx.fillStyle = '#fff3b0';
            ctx.fillText(pop.subText, 0, -22);
          }
          ctx.restore();
        }
        popupsRef.current = nextPopups;

        // 9. カウントイン表示（半透明で先読みノーツを隠さない）& 所作キュー（cues）上端余白表示
        const countRem = countInRemainingRef.current;
        if (isPlayingRef.current && countRem > 0) {
          const countNum = Math.ceil(countRem);
          ctx.save();
          ctx.globalAlpha = 0.42;
          ctx.fillStyle = '#ffe182';
          ctx.strokeStyle = 'rgba(14, 8, 28, 0.85)';
          ctx.lineWidth = 4;
          ctx.font = `900 ${Math.round(H * 0.17)}px "Noto Sans JP", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeText(String(countNum), centerX, H * 0.36);
          ctx.fillText(String(countNum), centerX, H * 0.36);
          ctx.restore();
        }
        if (isPlayingRef.current && activeCue?.label) {
          ctx.save();
          const cueY = Math.max(18, horizonY * 0.52);
          ctx.font = '900 14px "Noto Sans JP", sans-serif';
          const textW = ctx.measureText(activeCue.label).width;
          const pillW = textW + 18;
          const pillH = 22;
          drawRoundedPill(ctx, centerX, cueY, pillW, pillH, pillH / 2);
          ctx.fillStyle = 'rgba(16, 10, 32, 0.72)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffd166';
          ctx.fillText(activeCue.label, centerX, cueY + 0.5);
          ctx.restore();
        }

        rafId = requestAnimationFrame(render);
      };

      rafId = requestAnimationFrame(render);
      return () => {
        cancelAnimationFrame(rafId);
        observer.disconnect();
        orientationTimers.forEach((id) => window.clearTimeout(id));
        window.removeEventListener('resize', handleOrientationOrResize);
        window.removeEventListener('orientationchange', handleOrientationOrResize);
        window.visualViewport?.removeEventListener('resize', updateSize);
      };
    }, [runtimeNotesRef, songBeatRef, countInRemainingRef]);

    return (
      <div className="stage-wrapper">
        <canvas ref={canvasRef} className="stage-canvas" />
      </div>
    );
  },
);

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
